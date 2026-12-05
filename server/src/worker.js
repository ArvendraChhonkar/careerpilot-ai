import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { parseConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { safeErrorDiagnostic } from './utils/error-diagnostics.js';
import { createDiscoveryModule } from './modules/discovery/index.js';
import { createDiscoveryWorker } from './modules/discovery/worker.js';
import { setTimeout as sleep } from 'node:timers/promises';

// Standalone discovery worker. Runs in its own process so a long crawl never
// blocks the API, and can be stopped independently of it.
//
//   npm run worker
//   npm run worker -- --once     # drain the queue, then exit
export async function main(argv = process.argv.slice(2)) {
  const config = parseConfig();
  const logger = createLogger({ level: config.logLevel });
  const once = argv.includes('--once');

  if (!config.discovery.enabled) {
    logger.warn('Discovery is disabled (DISCOVERY_ENABLED=false); worker exiting.');
    return;
  }

  const prisma = new PrismaClient({ log: config.nodeEnv === 'development' ? ['warn', 'error'] : ['error'] });
  const discovery = createDiscoveryModule({ prisma, config, logger });

  const worker = createDiscoveryWorker({
    repository: discovery.repository,
    runService: discovery.runService,
    logger,
    pollIntervalMs: config.discovery.workerPollIntervalMs,
    leaseDurationMs: config.discovery.leaseDurationMs,
    maxAttempts: config.discovery.maxRetries,
  });

  let shuttingDown = false;
  const stop = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Worker shutting down');
    try {
      // Finishes the current run, then stops polling.
      await worker.stop();
    } finally {
      await prisma.$disconnect();
    }
  };

  process.once('SIGINT', () => { stop('SIGINT').then(() => { process.exitCode = 0; }); });
  process.once('SIGTERM', () => { stop('SIGTERM').then(() => { process.exitCode = 0; }); });

  try {
    await prisma.$connect();
    if (once) {
      const processed = await worker.drain({ max: 50 });
      logger.info({ processed }, 'Worker drained the queue');
    } else {
      await worker.start();
    }
  } catch (error) {
    logger.fatal(safeErrorDiagnostic(error), 'Worker failed');
    process.exitCode = 1;
  } finally {
    if (once) await prisma.$disconnect();
  }
}

// Keep the process alive between polls; the loop yields with a timer.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async (error) => {
    const logger = createLogger();
    logger.fatal(safeErrorDiagnostic(error), 'Worker could not start');
    // Give the log a tick to flush before exiting.
    await sleep(10);
    process.exitCode = 1;
  });
}
