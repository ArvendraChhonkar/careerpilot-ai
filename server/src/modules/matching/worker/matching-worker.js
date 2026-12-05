import { setTimeout as sleep } from 'node:timers/promises';

// Worker for matching runs. Deliberately the same shape as the discovery worker
// so there is one leasing model in the codebase, not two.
//
// Concurrency is 1 by default: matching calls the local model for explanations,
// and a 4 GB GPU cannot host two generations at once.
export function createMatchingWorker({
  repository,
  runService,
  logger,
  pollIntervalMs = 2000,
  leaseDurationMs = 60_000,
  maxAttempts = 3,
  workerId = `matching-worker-${process.pid}`,
  now = () => new Date(),
}) {
  let stopped = false;
  let loopPromise = null;

  function backoffFor(attempts) {
    return Math.min(2 ** Math.max(0, attempts - 1) * 5000, 5 * 60 * 1000);
  }

  async function processOnce() {
    const run = await repository.claimNextRun({ workerId, leaseMs: leaseDurationMs, now: now() });
    if (!run) return { claimed: false };

    logger?.info({ runId: run.id, attempt: run.attempts }, 'Matching run claimed');

    const heartbeat = setInterval(() => {
      repository.renewLease({ id: run.id, workerId, leaseMs: leaseDurationMs, now: now() }).catch(() => {});
    }, Math.max(5000, Math.floor(leaseDurationMs / 3)));
    heartbeat.unref?.();

    try {
      const result = await runService.executeRun(run);
      logger?.info({ runId: run.id, status: result.status }, 'Matching run finished');
      return { claimed: true, runId: run.id, status: result.status };
    } catch (error) {
      const attempts = run.attempts ?? 1;
      if (attempts < maxAttempts) {
        await repository.updateRun(run.id, {
          status: 'QUEUED',
          leaseOwner: null,
          leaseExpiresAt: null,
          nextAttemptAt: new Date(now().getTime() + backoffFor(attempts)),
          lastErrorCode: String(error?.code ?? 'RUN_FAILED').slice(0, 60),
        }).catch(() => {});
        logger?.warn({ runId: run.id, attempt: attempts, errorCode: error?.code }, 'Matching run will retry');
        return { claimed: true, runId: run.id, status: 'REQUEUED' };
      }

      await repository.updateRun(run.id, {
        status: 'FAILED',
        completedAt: now(),
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: String(error?.code ?? 'RUN_FAILED').slice(0, 60),
      }).catch(() => {});
      logger?.error({ runId: run.id, attempts }, 'Matching run failed permanently');
      return { claimed: true, runId: run.id, status: 'FAILED' };
    } finally {
      clearInterval(heartbeat);
    }
  }

  return {
    get workerId() { return workerId; },

    async drain({ max = 100 } = {}) {
      let processed = 0;
      while (!stopped && processed < max) {
        const result = await processOnce();
        if (!result.claimed) break;
        processed += 1;
        // A requeued run must wait out its backoff rather than be reclaimed now.
        if (result.status === 'REQUEUED') break;
      }
      return processed;
    },

    async start() {
      if (loopPromise) return loopPromise;
      logger?.info({ workerId, pollIntervalMs, leaseDurationMs }, 'Matching worker started');
      loopPromise = (async () => {
        while (!stopped) {
          const result = await processOnce();
          if (!result.claimed) await sleep(pollIntervalMs);
        }
        logger?.info({ workerId }, 'Matching worker stopped');
      })();
      return loopPromise;
    },

    async stop() {
      stopped = true;
      if (loopPromise) await loopPromise;
    },

    isRunning: () => !stopped,
  };
}
