import { discoveryFiltersSchema, runListQuerySchema } from './discovery.validation.js';
import { HttpError } from '../../utils/http-errors.js';

export function createDiscoveryRunService({ repository, fundingService, jobSync, config, logger, now = () => new Date() }) {
  // Configuration is the source of truth for feeds; rows exist only for health.
  async function ensureSources() {
    for (const source of config.discovery.fundingFeeds) {
      await repository.upsertSource({ name: source.name, sourceType: 'RSS', url: source.url, enabled: true });
    }
  }

  return Object.freeze({
    // Queues a run and returns immediately; the worker does the network work.
    async queueRun(userId, rawFilters) {
      // Filters arrive from the API but are validated here too, so the worker
      // can trust stored JSON and a bad request yields a 400, not a 500.
      const parsed = discoveryFiltersSchema.safeParse(rawFilters ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }
      const filters = parsed.data;

      // One active run per user: prevents a queue filled with identical work.
      const active = await repository.listRuns(userId, { skip: 0, take: 20 });
      const alreadyActive = active.items.find((run) => run.status === 'QUEUED' || run.status === 'RUNNING');
      if (alreadyActive) {
        return { run: alreadyActive, reused: true };
      }

      await ensureSources();
      const run = await repository.createRun({ userId, filters });
      logger?.info({ runId: run.id }, 'Discovery run queued');
      return { run, reused: false };
    },

    async listRuns(userId, query) {
      const { page, pageSize } = runListQuerySchema.parse(query ?? {});
      const { items, total } = await repository.listRuns(userId, { skip: (page - 1) * pageSize, take: pageSize });
      return {
        items,
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
          hasNextPage: page * pageSize < total,
        },
      };
    },

    async getRun(userId, id) {
      return repository.findRun(userId, id);
    },

    async cancelRun(userId, id) {
      return repository.requestCancel(userId, id);
    },

    // Executes one claimed run. Progress is written after each phase so the
    // client can poll, and cancellation is checked between units of work.
    async executeRun(run) {
      const started = now();
      const filters = { ...discoveryFiltersSchema.parse(run.filters ?? {}) };
      const stats = {
        sourcesProcessed: 0,
        startupsDiscovered: 0,
        fundingEventsDiscovered: 0,
        jobsDiscovered: 0,
        jobsUpdated: 0,
        errorsCount: 0,
      };

      const sources = await repository.listSources();
      const allowed = filters.sources?.length
        ? sources.filter((source) => filters.sources.includes(source.name))
        : sources.filter((source) => source.enabled);
      if (allowed.length === 0) {
        await repository.updateRun(run.id, { status: 'PARTIAL', completedAt: started, lastErrorCode: 'NO_SOURCES' });
        return { ...stats, status: 'PARTIAL' };
      }

      // Phase 1 — funding ingestion.
      for (const source of allowed) {
        if (await repository.isCancelRequested(run.id)) {
          await repository.updateRun(run.id, { status: 'CANCELLED', completedAt: now() });
          return { ...stats, status: 'CANCELLED' };
        }

        const feedSource = config.discovery.fundingFeeds.find((entry) => entry.name === source.name);
        if (!feedSource) continue;

        try {
          const result = await fundingService.ingestFeed({ ...source, url: feedSource.url });
          stats.sourcesProcessed += 1;
          stats.startupsDiscovered += result.events ?? 0;
          stats.fundingEventsDiscovered += result.events ?? 0;
          if (!result.ok) stats.errorsCount += 1;
        } catch (error) {
          stats.errorsCount += 1;
          logger?.warn({ source: source.name, errorCode: error?.code }, 'Discovery source failed');
        }

        await repository.updateRun(run.id, { ...stats, lastErrorCode: null });
      }

      // Phase 2 — job board sync for startups that have a detectable ATS.
      if (filters.syncJobs) {
        const startups = await repository.listStartupsForSync({
          limit: filters.maxStartups,
          domains: filters.domains,
          locations: filters.locations,
        });

        for (const startup of startups) {
          if (await repository.isCancelRequested(run.id)) {
            await repository.updateRun(run.id, { status: 'CANCELLED', completedAt: now(), ...stats });
            return { ...stats, status: 'CANCELLED' };
          }

          const syncedAt = now();
          try {
            const result = await jobSync.syncStartup(startup);
            if (result.skipped) continue;
            if (result.failed) { stats.errorsCount += 1; continue; }

            stats.jobsDiscovered += result.created;
            stats.jobsUpdated += result.updated;

            const thresholds = await jobSync.applyStatusThresholds(startup.id);
            await repository.updateStartup(startup.id, { lastEnrichedAt: syncedAt });

            if (thresholds.stale || thresholds.closed) {
              logger?.info({ startupId: startup.id, ...thresholds }, 'Job status thresholds applied');
            }
          } catch (error) {
            stats.errorsCount += 1;
            logger?.warn({ startupId: startup.id, errorCode: error?.code }, 'Job sync failed');
          }
        }
      }

      // Partial when anything failed: the run did useful work but is incomplete.
      const status = stats.errorsCount > 0 ? 'PARTIAL' : 'COMPLETED';
      await repository.updateRun(run.id, { status, completedAt: now(), ...stats });
      return { ...stats, status };
    },
  });
}
