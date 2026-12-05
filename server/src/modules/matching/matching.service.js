import { ALGORITHM_VERSION } from './scoring/scoring.config.js';
import { createEligibilityEvaluator } from './scoring/eligibility.service.js';
import { scoreJob } from './scoring/scoring.service.js';
import { jobFingerprint, profileFingerprint } from './profile/profile-aggregator.js';
import {
  createRunSchema,
  matchQuerySchema,
  runListQuerySchema,
} from './matching.validation.js';
import { HttpError } from '../../utils/http-errors.js';

// Orchestrates a matching run:
//   candidates → requirement profiles (cached) → deterministic score →
//   eligibility → optional retrieval → optional explanations → persist.
//
// The numerical result never depends on AI: every step before explanations is
// deterministic, and explanation failure leaves the stored match intact.
export function createMatchingRunService({
  repository,
  profileAggregator,
  requirementService,
  retrievalService,
  explanationService,
  logger,
  now = () => new Date(),
  concurrency = 1,
}) {
  const eligibility = createEligibilityEvaluator();

  return Object.freeze({
    async queueRun(userId, body) {
      const parsed = createRunSchema.safeParse(body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }

      // One active run per user prevents a queue of identical work.
      const active = await repository.findActiveRun(userId);
      if (active) return { run: active, reused: true };

      const run = await repository.createRun({
        userId,
        filters: parsed.data.filters,
        options: parsed.data.options,
        algorithmVersion: ALGORITHM_VERSION,
      });
      logger?.info({ runId: run.id }, 'Matching run queued');
      return { run, reused: false };
    },

    async listRuns(userId, query) {
      const { page, pageSize } = runListQuerySchema.parse(query ?? {});
      const { items, total } = await repository.listRuns(userId, { skip: (page - 1) * pageSize, take: pageSize });
      return {
        items,
        pagination: {
          page, pageSize, total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
          hasNextPage: page * pageSize < total,
        },
      };
    },

    getRun: (userId, id) => repository.findRun(userId, id),
    cancelRun: (userId, id) => repository.requestCancel(userId, id),

    // Executes one claimed run. Progress is persisted so the API can poll.
    async executeRun(run) {
      const startedAt = now();
      const options = run.options ?? {};
      const filters = run.filters ?? {};

      // The profile is loaded once per run, not per job.
      const profile = await profileAggregator.getMatchingProfile(run.userId);
      const fingerprints = {
        profile: profileFingerprint(profile),
        job: null,
      };

      const jobs = await repository.findCandidateJobs({
        filters,
        limit: options.maxJobs ?? 50,
      });

      if (jobs.length === 0) {
        await repository.updateRun(run.id, {
          status: 'COMPLETED', completedAt: now(), totalJobs: 0, processedJobs: 0, matchedJobs: 0,
        });
        return { status: 'COMPLETED', totalJobs: 0, matched: 0 };
      }

      await repository.updateRun(run.id, { totalJobs: jobs.length });

      let processed = 0;
      let matched = 0;
      let failed = 0;
      const results = [];

      for (const job of jobs) {
        if (await repository.isCancelRequested(run.id)) {
          await repository.updateRun(run.id, {
            status: 'CANCELLED', completedAt: now(), processedJobs: processed, matchedJobs: matched, failedJobs: failed,
          });
          return { status: 'CANCELLED', totalJobs: jobs.length, matched };
        }

        try {
          const { requirements, confidence } = await requirementService.getOrExtract(job);

          const domainTokens = (requirements.domainRequirements ?? []).map((domain) => domain.toLowerCase());

          const scored = scoreJob({
            job,
            requirements,
            profile,
            domainTokens,
            extractionConfidenceValue: confidence,
          });

          const eligibilityResult = eligibility.evaluate({ job, requirements, profile });

          const result = {
            ...scored,
            eligibilityStatus: eligibilityResult.status,
            eligibilityChecks: eligibilityResult.checks,
            algorithmVersion: ALGORITHM_VERSION,
          };

          // Keep every scored job in memory; explanations and retrieval only
          // apply to the shortlist after sorting.
          results.push({ job, requirements, result });
          processed += 1;
        } catch (error) {
          failed += 1;
          logger?.warn({ jobId: job.id, errorCode: error?.code ?? 'MATCH_FAILED' }, 'Job matching failed');
        }

        // Checking cancellation every job keeps latency responsive on a slow run.
        if (processed % 10 === 0) {
          await repository.updateRun(run.id, { processedJobs: processed, failedJobs: failed });
        }
      }

      // Rank by score; ties broken by publication date so ordering is stable.
      results.sort((a, b) => {
        const diff = (b.result.matchScore ?? -1) - (a.result.matchScore ?? -1);
        if (diff !== 0) return diff;
        return new Date(b.job.publishedAt ?? 0) - new Date(a.job.publishedAt ?? 0);
      });

      const minScore = options.minMatchScore ?? 0;
      const shortlist = results.filter((entry) => (entry.result.matchScore ?? 0) >= minScore);
      const explanationLimit = options.generateExplanations === false ? 0 : (options.maxExplanations ?? 5);

      for (const [index, entry] of shortlist.entries()) {
        const { job, requirements, result } = entry;

        // Retrieval runs for the whole shortlist (cheap, and useful metadata);
        // explanations only for the top N (expensive).
        let retrieval = { retrievalMode: 'NONE', items: [] };
        if (options.useRag !== false) {
          try {
            retrieval = await retrievalService.retrieve({
              userId: run.userId,
              requirements,
              profile,
              job,
              useRag: options.useRag,
            });
          } catch (error) {
            logger?.warn({ jobId: job.id, errorCode: error?.code }, 'Retrieval failed for match');
          }
        }

        let explanation = null;
        let citations = [];
        if (index < explanationLimit) {
          const explainedResult = {
            ...result,
            dataSufficient: result.dataSufficient,
            job,
          };
          const explained = await explanationService.explain({
            userId: run.userId,
            match: explainedResult,
            job,
            evidenceItems: retrieval.items ?? [],
            useAi: true,
            // Real record names, so the explanation cannot cite a project the
            // user does not have.
            profile,
          });
          explanation = explained;
          citations = explained.citations ?? [];
        }

        await repository.saveMatch({
          runId: run.id,
          userId: run.userId,
          jobId: job.id,
          result,
          fingerprints: { ...fingerprints, job: jobFingerprint(job) },
          retrievalMode: retrieval.retrievalMode ?? 'NONE',
          explanation,
          citations,
        });
        matched += 1;
      }

      const status = failed > 0 && matched === 0 ? 'FAILED' : (failed > 0 ? 'PARTIAL' : 'COMPLETED');
      await repository.updateRun(run.id, {
        status,
        completedAt: now(),
        processedJobs: processed,
        matchedJobs: matched,
        failedJobs: failed,
      });

      logger?.info({ runId: run.id, total: jobs.length, matched, failed }, 'Matching run finished');
      return { status, totalJobs: jobs.length, matched, failed };
    },

    // Read side.
    async listMatches(userId, query) {
      const parsed = matchQuerySchema.safeParse(query ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }
      const { items, total } = await repository.listMatches(userId, parsed.data);
      return {
        items,
        pagination: {
          page: parsed.data.page,
          pageSize: parsed.data.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / parsed.data.pageSize)),
          hasNextPage: parsed.data.page * parsed.data.pageSize < total,
        },
      };
    },

    getMatch: (userId, id) => repository.findMatch(userId, id),
    setFeedback: (userId, id, feedback) => repository.setFeedback(userId, id, feedback),
  });
}
