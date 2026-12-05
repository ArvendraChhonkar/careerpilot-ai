import { HttpError } from '../../utils/http-errors.js';
import { feedbackSchema } from './matching.validation.js';

// Response shaping. The score is always emitted with its band, confidence and
// the freshness of the job it was computed against, so a client can never show
// a stale listing as a confirmed open role.
export function toMatchResponse(match) {
  const job = match.job ?? null;
  return {
    id: match.id,
    matchScore: match.matchScore,
    matchBand: match.matchBand,
    matchConfidence: match.matchConfidence,
    eligibilityStatus: match.eligibilityStatus,
    algorithmVersion: match.algorithmVersion,
    retrievalMode: match.retrievalMode,
    feedback: match.feedback ?? null,
    feedbackAt: match.feedbackAt ?? null,
    createdAt: match.createdAt,
    scoreBreakdown: match.scoreBreakdown,
    matchedSkills: match.matchedSkills,
    notEvidencedSkills: match.notEvidencedSkills,
    relevantProjects: match.relevantProjects,
    relevantExperience: match.relevantExperience,
    educationEvidence: match.educationEvidence,
    preferenceAlignment: match.preferenceAlignment,
    explanation: match.explanation,
    citations: match.citations,
    job: job ? {
      id: job.id,
      title: job.title,
      location: job.location,
      employmentType: job.employmentType,
      workMode: job.workMode,
      status: job.status,
      publishedAt: job.publishedAt,
      lastVerifiedAt: job.lastVerifiedAt,
      applicationUrl: job.applicationUrl,
      sourceUrl: job.sourceUrl,
      atsProvider: job.atsProvider,
      startup: job.startup ? { id: job.startup.id, name: job.startup.name, website: job.startup.website, industry: job.startup.industry } : null,
    } : null,
  };
}

function toRunResponse(run) {
  return {
    id: run.id,
    status: run.status,
    filters: run.filters,
    options: run.options,
    totalJobs: run.totalJobs,
    processedJobs: run.processedJobs,
    matchedJobs: run.matchedJobs,
    failedJobs: run.failedJobs,
    algorithmVersion: run.algorithmVersion,
    lastErrorCode: run.lastErrorCode,
    cancelRequestedAt: run.cancelRequestedAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

export function createMatchingController({ runService }) {
  return Object.freeze({
    createRun: async (req, res) => {
      const { run, reused } = await runService.queueRun(req.user.id, req.body);
      // 202 for a new run; 200 when an active run already exists.
      res.status(reused ? 200 : 202).json({ success: true, data: { runId: run.id, status: run.status, reused } });
    },

    listRuns: async (req, res) => {
      const { items, pagination } = await runService.listRuns(req.user.id, req.validatedQuery);
      res.status(200).json({ success: true, items: items.map(toRunResponse), pagination });
    },

    getRun: async (req, res) => {
      const run = await runService.getRun(req.user.id, req.params.id);
      if (!run) throw new HttpError(404, 'NOT_FOUND', 'Matching run not found.');
      res.status(200).json({ success: true, data: toRunResponse(run) });
    },

    cancelRun: async (req, res) => {
      const run = await runService.cancelRun(req.user.id, req.params.id);
      if (!run) throw new HttpError(404, 'NOT_FOUND', 'Matching run not found.');
      res.status(200).json({ success: true, data: toRunResponse(run) });
    },

    listMatches: async (req, res) => {
      const { items, pagination } = await runService.listMatches(req.user.id, req.validatedQuery);
      res.status(200).json({ success: true, items: items.map(toMatchResponse), pagination });
    },

    getMatch: async (req, res) => {
      const match = await runService.getMatch(req.user.id, req.params.id);
      if (!match) throw new HttpError(404, 'NOT_FOUND', 'Match not found.');
      res.status(200).json({ success: true, data: toMatchResponse(match) });
    },

    setFeedback: async (req, res) => {
      const parsed = feedbackSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }
      const updated = await runService.setFeedback(req.user.id, req.params.id, parsed.data.feedback);
      if (!updated) throw new HttpError(404, 'NOT_FOUND', 'Match not found.');
      // The score is returned unchanged: feedback is a signal, not a re-score.
      res.status(200).json({ success: true, data: { id: updated.id, feedback: updated.feedback, feedbackAt: updated.feedbackAt, matchScore: updated.matchScore } });
    },
  });
}
