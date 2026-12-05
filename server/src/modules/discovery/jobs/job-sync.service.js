import { detectATS, getATSProvider } from '../ats/index.js';
import { safeFetch, SafeFetchError } from '../fetch/safe-fetch.js';

// Job synchronisation and status tracking.
//
// The rules that matter, and why:
//  - A fetch that fails, times out, is rate limited or returns a partial page
//    NEVER touches existing job status. Absence of evidence is not closure.
//  - Only a complete, successful board fetch may increment consecutiveMissing.
//  - A missing job becomes STALE first and only CLOSED after repeated complete
//    syncs, so one odd response cannot hide a live job.
//  - Everything is explicit: a job is OPEN only because it was just seen.

export const STALE_AFTER_MISSES = 2;
export const CLOSED_AFTER_MISSES = 4;

function isCompletenessSignal(payload, provider) {
  // A provider that reports a total tells us whether the page was complete.
  if (provider === 'GREENHOUSE' && payload?.meta?.total !== undefined && Array.isArray(payload?.jobs)) {
    return payload.jobs.length >= Number(payload.meta.total);
  }
  if (provider === 'ASHBY' && Array.isArray(payload?.jobs)) return true;
  if (provider === 'LEVER' && Array.isArray(payload)) {
    // Lever returns a bare array; an empty array is a valid, complete answer.
    return true;
  }
  return false;
}

export function createJobSyncService({
  repository,
  fetchImpl,
  logger,
  userAgent,
  timeoutMs,
  maxResponseBytes,
  maxRedirects,
  lookup,
  now = () => new Date(),
}) {
  async function fetchJson(url) {
    const response = await safeFetch(url, {
      fetchImpl,
      lookup,
      timeoutMs,
      maxResponseBytes,
      maxRedirects,
      userAgent,
      // The ATS APIs are JSON only; anything else is a proxy error page.
      acceptedContentTypes: ['application/json'],
    });
    try {
      return JSON.parse(response.text);
    } catch {
      throw new SafeFetchError('INVALID_JSON', 'The provider returned malformed JSON');
    }
  }

  return Object.freeze({
    // Syncs one startup's board. Returns a summary that records whether status
    // changes are permitted for this run.
    async syncStartup(startup, { region = 'global' } = {}) {
      const detected = startup.atsBoardToken && startup.atsProvider
        ? { name: startup.atsProvider, boardToken: startup.atsBoardToken }
        : detectATS(startup.careersUrl ?? startup.website ?? '');

      if (!detected) {
        return { skipped: true, reason: 'NO_ATS' };
      }

      const provider = getATSProvider(detected.name);
      if (!provider) return { skipped: true, reason: 'UNSUPPORTED_ATS' };

      let payload;
      try {
        payload = await fetchJson(provider.jobsEndpoint(detected.boardToken, region));
      } catch (error) {
        // No writes at all on failure. The caller records the error count.
        logger?.warn({ startupId: startup.id, provider: provider.name, errorCode: error?.code }, 'ATS fetch failed');
        return { skipped: false, failed: true, errorCode: error?.code ?? 'UNKNOWN', created: 0, updated: 0 };
      }

      const complete = isCompletenessSignal(payload, provider.name);
      const jobs = provider.normalizeBoard(payload, {
        boardToken: detected.boardToken,
        sourceUrl: startup.careersUrl ?? `https://boards.greenhouse.io/${detected.boardToken}`,
      });

      const seenAt = now();
      let created = 0;
      let updated = 0;
      const seenKeys = new Set();

      for (const job of jobs) {
        if (!job.isListed) continue;
        seenKeys.add(`${job.atsProvider}:${job.externalId}`);
        const result = await repository.upsertJob({
          startupId: startup.id,
          job,
          seenAt,
          verifiedAt: seenAt,
        });
        if (result.created) created += 1; else updated += 1;
      }

      // Only a complete sync may treat missing jobs as removed.
      let markedMissing = 0;
      if (complete) {
        const existing = await repository.listJobIdsForStartup(startup.id);
        const missing = existing
          .filter((row) => row.status !== 'CLOSED' && !seenKeys.has(`${row.atsProvider}:${row.externalId}`))
          .map((row) => row.id);
        if (missing.length > 0) {
          await repository.incrementMissing(missing);
          markedMissing = missing.length;
        }
      }

      return {
        skipped: false,
        failed: false,
        complete,
        created,
        updated,
        markedMissing,
        seen: seenKeys.size,
      };
    },

    // Applies the missing-count thresholds after a complete sync. A job that has
    // missed enough syncs becomes STALE, then CLOSED; nothing is closed on a
    // single miss, and a job seen again is OPEN again.
    async applyStatusThresholds(startupId) {
      const jobs = await repository.listJobIdsForStartup(startupId);
      const counts = { stale: 0, closed: 0 };

      for (const job of jobs) {
        const next = nextStatusForMisses({
          currentStatus: job.status,
          consecutiveMissingCount: job.consecutiveMissingCount ?? 0,
        });
        if (next === job.status) continue;

        // closedAt records when closure was inferred, not a provider claim.
        await repository.setJobStatus(job.id, { status: next, closedAt: next === 'CLOSED' ? now() : null });
        if (next === 'STALE') counts.stale += 1;
        if (next === 'CLOSED') counts.closed += 1;
      }

      return counts;
    },
  });
}

// Pure decision function, kept separate so it is trivially testable.
export function nextStatusForMisses({ currentStatus, consecutiveMissingCount }) {
  if (currentStatus === 'CLOSED') return 'CLOSED';
  if (consecutiveMissingCount >= CLOSED_AFTER_MISSES) return 'CLOSED';
  if (consecutiveMissingCount >= STALE_AFTER_MISSES) return 'STALE';
  return currentStatus;
}
