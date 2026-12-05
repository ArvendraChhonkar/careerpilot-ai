import { setTimeout as sleep } from 'node:timers/promises';

// Resume worker. Same lease design as the discovery and matching workers: one
// leasing model in the codebase, not three.
//
// Only generation runs here. PDF compilation is a short, user-initiated action
// performed on the API request, so it does not occupy the queue.
export function createResumeWorker({
  repository,
  resumeService,
  logger,
  pollIntervalMs = 2000,
  leaseDurationMs = 120_000,
  maxAttempts = 2,
  workerId = `resume-worker-${process.pid}`,
  now = () => new Date(),
}) {
  let stopped = false;
  let loopPromise = null;

  async function processOnce() {
    const generation = await repository.claimNextGeneration({ workerId, leaseMs: leaseDurationMs, now: now() });
    if (!generation) return { claimed: false };

    logger?.info({ generationId: generation.id, attempt: generation.attempts }, 'Resume generation claimed');

    const heartbeat = setInterval(() => {
      repository.renewLease({ id: generation.id, workerId, leaseMs: leaseDurationMs, now: now() }).catch(() => {});
    }, Math.max(5000, Math.floor(leaseDurationMs / 3)));
    heartbeat.unref?.();

    try {
      const result = await resumeService.executeGeneration(generation);
      return { claimed: true, generationId: generation.id, status: result.status };
    } catch (error) {
      // The service has already recorded FAILED with a safe code; a retry only
      // happens for transient provider trouble, never for a validation failure.
      const retryable = typeof error?.statusCode === 'number' && error.statusCode >= 500
        && (generation.attempts ?? 1) < maxAttempts;
      if (retryable) {
        await repository.updateGeneration(generation.id, {
          status: 'DRAFT',
          nextAttemptAt: new Date(now().getTime() + 30_000),
          lastErrorCode: String(error?.code ?? 'GENERATION_FAILED').slice(0, 60),
        }).catch(() => {});
        logger?.warn({ generationId: generation.id, errorCode: error?.code }, 'Resume generation will retry');
        return { claimed: true, generationId: generation.id, status: 'REQUEUED' };
      }
      return { claimed: true, generationId: generation.id, status: 'FAILED' };
    } finally {
      clearInterval(heartbeat);
    }
  }

  return {
    get workerId() { return workerId; },

    async drain({ max = 50 } = {}) {
      let processed = 0;
      while (!stopped && processed < max) {
        const result = await processOnce();
        if (!result.claimed) break;
        processed += 1;
        if (result.status === 'REQUEUED') break;
      }
      return processed;
    },

    async start() {
      if (loopPromise) return loopPromise;
      logger?.info({ workerId, pollIntervalMs }, 'Resume worker started');
      loopPromise = (async () => {
        while (!stopped) {
          const result = await processOnce();
          if (!result.claimed) await sleep(pollIntervalMs);
        }
        logger?.info({ workerId }, 'Resume worker stopped');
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
