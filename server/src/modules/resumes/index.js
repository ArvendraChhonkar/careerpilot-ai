import rateLimit from 'express-rate-limit';
import { createResumeRepository } from './resumes.repository.js';
import { createResumeService } from './resumes.service.js';
import { createResumeContextService } from './intelligence/resume-context.service.js';
import { createResumeContentService } from './intelligence/resume-content.service.js';
import { buildModelContext } from './intelligence/model-context.js';
import { createTemplateManager } from './template-manager.js';
import { createTectonicCompiler, createCompilationLimiter } from './compilation/tectonic-compiler.js';
import { createResumeWorker } from './worker/resume-worker.js';
import { createResumeRouters } from './resumes.routes.js';

// Composes the resume subsystem. The AI services, profile aggregator and
// requirement service are injected from the earlier phases so this module owns
// no second copy of any of them.
export function createResumeModule({
  prisma,
  config,
  logger,
  storage,
  aiService,
  settingsService,
  profileAggregator,
  requirementService,
  // Injectable so tests can exercise an unavailable or failing compiler, and so
  // a different TeX backend can be added without touching this module.
  compiler: injectedCompiler,
}) {
  const repository = createResumeRepository({ prisma, storage });

  const templateManager = createTemplateManager({ repository, storage, logger });

  const contextService = createResumeContextService({ prisma, profileAggregator, requirementService });

  const contentService = createResumeContentService({
    aiService,
    settingsService,
    logger,
    buildModelContext,
  });

  const compiler = injectedCompiler ?? createTectonicCompiler({
    executable: config.resumes?.compilerExecutable ?? 'tectonic',
    timeoutMs: config.resumes?.compilerTimeoutMs ?? 60_000,
    maxOutputBytes: config.resumes?.maxOutputBytes ?? 10 * 1024 * 1024,
    // One compilation at a time: each spawns a TeX process.
    limiter: createCompilationLimiter(config.resumes?.maxConcurrentCompilations ?? 1),
    logger,
  });

  const resumeService = createResumeService({
    repository,
    contextService,
    contentService,
    compiler,
    storage,
    templates: templateManager,
    logger,
  });

  const compileLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many compilation requests. Try again later.' },
    }),
  });

  return Object.freeze({
    repository,
    resumeService,
    templateManager,
    compiler,
    contextService,
    // Built-in templates are seeded once at startup so the API always has one.
    ensureBuiltIns: () => templateManager.ensureBuiltIns(),

    createRouters: (authenticate) => createResumeRouters({
      authenticate,
      resumeService,
      templateManager,
      repository,
      compiler,
      limiter: compileLimiter,
    }),

    createWorker: ({ pollIntervalMs, leaseDurationMs, maxAttempts } = {}) => createResumeWorker({
      repository,
      resumeService,
      logger,
      pollIntervalMs: pollIntervalMs ?? config.resumes?.pollIntervalMs ?? 2000,
      leaseDurationMs: leaseDurationMs ?? config.resumes?.leaseDurationMs ?? 120_000,
      maxAttempts: maxAttempts ?? config.resumes?.maxAttempts ?? 2,
    }),
  });
}
