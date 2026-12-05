import rateLimit from 'express-rate-limit';
import { createMatchingRepository } from './matching.repository.js';
import { createProfileAggregator } from './profile/profile-aggregator.js';
import { createRequirementRepository, createRequirementService } from './requirements/requirement.repository.js';
import { createMatchingRetrievalService } from './retrieval/matching-retrieval.service.js';
import { createExplanationService } from './explanation/explanation.service.js';
import { createMatchingRunService } from './matching.service.js';
import { createMatchingController } from './matching.controller.js';
import { createMatchingRouter } from './matching.routes.js';
import { createMatchingWorker } from './worker/matching-worker.js';

// Composes the matching subsystem. AI services and the Phase 4 retrieval service
// are injected, so the whole engine runs (and is tested) with no model at all.
export function createMatchingModule({
  prisma,
  config,
  logger,
  aiService,
  settingsService,
  retrievalService,
  explainWithAi = true,
}) {
  const repository = createMatchingRepository({ prisma });
  const profileAggregator = createProfileAggregator({ prisma });
  const requirementRepository = createRequirementRepository({ prisma });
  const requirementService = createRequirementService({ repository: requirementRepository, logger });

  const matchingRetrieval = createMatchingRetrievalService({ retrievalService, logger });

  const explanationService = createExplanationService({
    // Passing null disables AI explanations entirely; the deterministic text stands.
    aiService: explainWithAi ? aiService : null,
    settingsService: explainWithAi ? settingsService : null,
    logger,
  });

  const runService = createMatchingRunService({
    repository,
    profileAggregator,
    requirementService,
    retrievalService: matchingRetrieval,
    explanationService,
    logger,
  });

  const controller = createMatchingController({ runService });

  const runLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many matching runs. Try again later.' },
    }),
  });

  return Object.freeze({
    repository,
    runService,
    profileAggregator,
    requirementService,
    explanationService,
    router: (deps) => createMatchingRouter({ controller, runLimiter, ...deps }),
    createWorker: ({ pollIntervalMs, leaseDurationMs, maxAttempts } = {}) => createMatchingWorker({
      repository,
      runService,
      logger,
      pollIntervalMs: pollIntervalMs ?? config.matching?.pollIntervalMs ?? 2000,
      leaseDurationMs: leaseDurationMs ?? config.matching?.leaseDurationMs ?? 60_000,
      maxAttempts: maxAttempts ?? config.matching?.maxAttempts ?? 3,
    }),
  });
}
