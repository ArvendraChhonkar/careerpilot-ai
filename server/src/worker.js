import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { parseConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { safeErrorDiagnostic } from './utils/error-diagnostics.js';
import { createDiscoveryModule } from './modules/discovery/index.js';
import { createDiscoveryWorker } from './modules/discovery/worker.js';
import { createAIModule } from './modules/ai/index.js';
import { createMatchingModule } from './modules/matching/index.js';
import { createResumeModule } from './modules/resumes/index.js';
import { LocalStorageProvider } from './providers/storage/local-storage.js';
import { setTimeout as sleep } from 'node:timers/promises';

// Standalone discovery worker. Runs in its own process so a long crawl never
// blocks the API, and can be stopped independently of it.
//
//   npm run worker                     # both discovery and matching
//   npm run worker -- --only=matching  # matching only
//   npm run worker -- --only=discovery # discovery only
//   npm run worker -- --once           # drain the queue, then exit
export async function main(argv = process.argv.slice(2)) {
  const config = parseConfig();
  const logger = createLogger({ level: config.logLevel });
  const once = argv.includes('--once');
  const onlyArg = argv.find((arg) => arg.startsWith('--only='));
  const only = onlyArg ? onlyArg.split('=')[1] : 'all';
  const runDiscovery = only === 'all' || only === 'discovery';
  const runMatching = only === 'all' || only === 'matching';
  const runResumes = only === 'all' || only === 'resumes';

  const prisma = new PrismaClient({ log: config.nodeEnv === 'development' ? ['warn', 'error'] : ['error'] });

  const workers = [];

  if (runDiscovery && config.discovery.enabled) {
    const discovery = createDiscoveryModule({ prisma, config, logger });
    workers.push(createDiscoveryWorker({
      repository: discovery.repository,
      runService: discovery.runService,
      logger,
      pollIntervalMs: config.discovery.workerPollIntervalMs,
      leaseDurationMs: config.discovery.leaseDurationMs,
      maxAttempts: config.discovery.maxRetries,
    }));
  }

  if (runMatching && config.matching?.enabled) {
    // Matching reuses the AI gateway for explanations; the engine itself is
    // deterministic and works with no provider available.
    const ai = createAIModule({ prisma, config, logger });
    const matching = createMatchingModule({
      prisma,
      config,
      logger,
      aiService: ai.aiService,
      settingsService: ai.settingsService,
      retrievalService: ai.retrievalService,
    });
    workers.push(matching.createWorker({
      pollIntervalMs: config.matching.pollIntervalMs,
      leaseDurationMs: config.matching.leaseDurationMs,
    }));
  }

  if (runResumes) {
    // Resume generation reuses the AI gateway; the service itself needs the
    // storage provider for template files.
    const ai = createAIModule({ prisma, config, logger });
    const matching = createMatchingModule({
      prisma, config, logger,
      aiService: ai.aiService,
      settingsService: ai.settingsService,
      retrievalService: ai.retrievalService,
    });
    const resumes = createResumeModule({
      prisma,
      config,
      logger,
      storage: new LocalStorageProvider({ rootDirectory: config.storageRoot }),
      aiService: ai.aiService,
      settingsService: ai.settingsService,
      profileAggregator: matching.profileAggregator,
      requirementService: matching.requirementService,
    });
    workers.push(resumes.createWorker());
  }

  if (workers.length === 0) {
    logger.warn('No worker is enabled for the requested mode; exiting.');
    return;
  }

  let shuttingDown = false;
  const stop = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal, workers: workers.length }, 'Worker shutting down');
    try {
      // Each worker finishes its current run, then stops polling.
      await Promise.all(workers.map((worker) => worker.stop()));
    } finally {
      await prisma.$disconnect();
    }
  };

  process.once('SIGINT', () => { stop('SIGINT').then(() => { process.exitCode = 0; }); });
  process.once('SIGTERM', () => { stop('SIGTERM').then(() => { process.exitCode = 0; }); });

  try {
    await prisma.$connect();
    if (once) {
      // Drain sequentially: two workers racing for the same GPU is pointless.
      let processed = 0;
      for (const worker of workers) processed += await worker.drain({ max: 50 });
      logger.info({ processed }, 'Worker drained the queue');
    } else {
      await Promise.all(workers.map((worker) => worker.start()));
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
