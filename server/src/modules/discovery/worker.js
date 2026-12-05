import { setTimeout as sleep } from 'node:timers/promises';

// PostgreSQL-backed discovery worker.
//
// The database is the queue: runs are claimed with FOR UPDATE SKIP LOCKED, so
// two workers never take the same run and a crash leaves a reclaimable lease
// rather than a lost task. No Redis is required for this phase.

const ACTIVE_STATUSES = new Set(['QUEUED', 'RUNNING']);

export function createDiscoveryWorker({
  repository,
  runService,
  logger,
  pollIntervalMs = 2000,
  leaseDurationMs = 60_000,
  maxAttempts = 3,
  workerId = `worker-${process.pid}`,
  now = () => new Date(),
}) {
  let stopped = false;
  let loopPromise = null;
  let currentRunId = null;

  // Exponential backoff with a cap, so a poison run does not hammer the queue.
  function backoffFor(attempts) {
    return Math.min(2 ** Math.max(0, attempts - 1) * 5000, 5 * 60 * 1000);
  }

  async function processOnce() {
    const run = await repository.claimNextRun({ workerId, leaseMs: leaseDurationMs, now: now() });
    if (!run) return { claimed: false };

    currentRunId = run.id;
    logger?.info({ runId: run.id, attempt: run.attempts }, 'Discovery run claimed');

    // Keep the lease alive while a long run works.
    const heartbeat = setInterval(() => {
      repository.renewLease({ id: run.id, workerId, leaseMs: leaseDurationMs, now: now() })
        .catch(() => {});
    }, Math.max(5000, Math.floor(leaseDurationMs / 3)));
    heartbeat.unref?.();

    try {
      const result = await runService.executeRun(run);
      logger?.info({ runId: run.id, status: result.status }, 'Discovery run finished');
      return { claimed: true, runId: run.id, status: result.status };
    } catch (error) {
      const attempts = run.attempts ?? 1;

      if (attempts < maxAttempts) {
        // Retry later; the row becomes claimable again once nextAttemptAt passes.
        await repository.updateRun(run.id, {
          status: 'QUEUED',
          leaseOwner: null,
          leaseExpiresAt: null,
          nextAttemptAt: new Date(now().getTime() + backoffFor(attempts)),
          lastErrorCode: String(error?.code ?? 'RUN_FAILED').slice(0, 60),
          errorsCount: { increment: 1 },
        }).catch(() => {});
        logger?.warn({ runId: run.id, attempt: attempts, errorCode: error?.code }, 'Discovery run will retry');
        return { claimed: true, runId: run.id, status: 'REQUEUED' };
      } else {
        await repository.updateRun(run.id, {
          status: 'FAILED',
          completedAt: now(),
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: String(error?.code ?? 'RUN_FAILED').slice(0, 60),
          errorsCount: { increment: 1 },
        }).catch(() => {});
        logger?.error({ runId: run.id, attempts }, 'Discovery run failed permanently');
      }

      return { claimed: true, runId: run.id, status: 'FAILED' };
    } finally {
      clearInterval(heartbeat);
      currentRunId = null;
    }
  }

  return {
    get workerId() { return workerId; },
    get currentRunId() { return currentRunId; },

    // Processes whatever is claimable. Returns when the queue is empty; used by
    // tests and by `--once` invocations.
    async drain({ max = 100 } = {}) {
      let processed = 0;
      while (!stopped && processed < max) {
        const result = await processOnce();
        if (!result.claimed) break;
        processed += 1;
        // A run that was requeued must wait for its backoff rather than be
        // reclaimed immediately, so draining stops here. The next poll (or the
        // next drain after the backoff window) picks it up.
        if (result.status === 'REQUEUED') break;
      }
      return processed;
    },

    async start() {
      if (loopPromise) return loopPromise;
      logger?.info({ workerId, pollIntervalMs, leaseDurationMs }, 'Discovery worker started');

      loopPromise = (async () => {
        while (!stopped) {
          const result = await processOnce();
          if (!result.claimed) {
            await sleep(pollIntervalMs);
          }
        }
        logger?.info({ workerId }, 'Discovery worker stopped');
      })();

      return loopPromise;
    },

    // Cooperative stop: finish the current run, then exit.
    async stop() {
      stopped = true;
      if (loopPromise) await loopPromise;
    },

    isRunning: () => !stopped,
    isActiveStatus: (status) => ACTIVE_STATUSES.has(status),
  };
}
