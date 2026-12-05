import rateLimit from 'express-rate-limit';
import { createDiscoveryRepository } from './discovery.repository.js';
import { createDiscoveryQueryRepository } from './discovery-query.repository.js';
import { createFundingService } from './funding/funding.service.js';
import { createJobSyncService } from './jobs/job-sync.service.js';
import { createDiscoveryRunService } from './discovery-run.service.js';
import { createDiscoveryController } from './discovery.controller.js';
import {
  createDiscoveryRouter,
  createFundingRouter,
  createJobsRouter,
  createStartupsRouter,
} from './discovery.routes.js';
import {
  startupQuerySchema,
  jobQuerySchema,
  fundingQuerySchema,
  savedJobQuerySchema,
} from './discovery.validation.js';

function buildRunLimiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message } });
    },
  });
}

// Composes the discovery subsystem. Everything that performs I/O is injectable
// so tests run without network access or a database.
export function createDiscoveryModule({ prisma, config, logger, fetchImpl, lookup }) {
  const repository = createDiscoveryRepository({ prisma });
  const queryRepository = createDiscoveryQueryRepository({ prisma });

  const shared = {
    fetchImpl,
    lookup,
    userAgent: config.discovery.userAgent,
    logger,
  };

  const fundingService = createFundingService({
    ...shared,
    repository,
    timeoutMs: config.discovery.requestTimeoutMs,
    maxResponseBytes: config.discovery.maxResponseBytes,
    maxRedirects: config.discovery.maxRedirects,
  });

  const jobSync = createJobSyncService({
    ...shared,
    repository,
    timeoutMs: config.discovery.requestTimeoutMs,
    maxResponseBytes: config.discovery.maxResponseBytes,
    maxRedirects: config.discovery.maxRedirects,
  });

  const runService = createDiscoveryRunService({
    repository,
    fundingService,
    jobSync,
    config,
    logger,
  });

  const controller = createDiscoveryController({ runService, queryRepository, repository, config });
  // One limiter instance, shared by the router: a new one per request would
  // never accumulate counts.
  const runLimiter = buildRunLimiter({ windowMs: 10 * 60 * 1000, limit: 10, message: 'Too many discovery runs. Try again later.' });

  return Object.freeze({
    repository,
    queryRepository,
    fundingService,
    jobSync,
    runService,
    controller,
    runLimiter,
    routers: (deps) => ({
      discovery: createDiscoveryRouter({ controller, runLimiter, ...deps }),
      startups: createStartupsRouter({ controller, startupQuerySchema, jobQuerySchema, ...deps }),
      jobs: createJobsRouter({ controller, jobQuerySchema, savedJobQuerySchema, ...deps }),
      funding: createFundingRouter({ controller, fundingQuerySchema, ...deps }),
    }),
  });
}
