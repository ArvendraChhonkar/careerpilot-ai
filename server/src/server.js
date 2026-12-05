import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { parseConfig } from './config/env.js';
import { createAuthModule } from './modules/auth/index.js';
import { createKnowledgeBaseModule } from './modules/knowledge-base.js';
import { createAIModule } from './modules/ai/index.js';
import { createDiscoveryModule } from './modules/discovery/index.js';
import { createMatchingModule } from './modules/matching/index.js';
import { createResumeModule } from './modules/resumes/index.js';
import { createKnowledgeRateLimiters } from './modules/shared/rate-limiters.js';
import { createGitHubClient } from './modules/github/github-client.js';
import { LocalStorageProvider } from './providers/storage/local-storage.js';
import { createLogger } from './utils/logger.js';
import { safeErrorDiagnostic } from './utils/error-diagnostics.js';

export function createServerLifecycle({ app, prisma, port, logger }) {
  let httpServer;
  let shutdownPromise;

  return {
    async start() {
      await prisma.$connect();
      httpServer = await new Promise((resolve, reject) => {
        const server = app.listen(port, () => resolve(server));
        server.once('error', reject);
      });
      logger.info({ port }, 'API server listening');
      return httpServer;
    },
    shutdown(signal = 'shutdown') {
      if (shutdownPromise) return shutdownPromise;
      shutdownPromise = (async () => {
        logger.info({ signal }, 'Shutting down API');
        try {
          if (httpServer?.listening) {
            await new Promise((resolve, reject) => {
              httpServer.close((error) => (error ? reject(error) : resolve()));
            });
          }
        } finally {
          await prisma.$disconnect();
        }
      })();
      return shutdownPromise;
    },
  };
}

export async function main() {
  const config = parseConfig();
  const logger = createLogger({ level: config.logLevel });
  const prisma = new PrismaClient({ log: config.nodeEnv === 'development' ? ['warn', 'error'] : ['error'] });
  const storage = new LocalStorageProvider({ rootDirectory: config.storageRoot });
  const githubClient = createGitHubClient({ token: config.githubToken });

  const ai = createAIModule({ prisma, config, logger });
  const matching = createMatchingModule({
    prisma,
    config,
    logger,
    aiService: ai.aiService,
    settingsService: ai.settingsService,
    retrievalService: ai.retrievalService,
  });
  const resumes = createResumeModule({
    prisma,
    config,
    logger,
    storage,
    aiService: ai.aiService,
    settingsService: ai.settingsService,
    profileAggregator: matching.profileAggregator,
    requirementService: matching.requirementService,
  });

  const app = createApp({
    config,
    logger,
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
    auth: {
      ...createAuthModule({ prisma, config }),
      knowledgeBase: createKnowledgeBaseModule({
        prisma,
        storage,
        githubClient,
        rateLimiters: createKnowledgeRateLimiters(),
        logger,
      }),
      ai,
      discovery: createDiscoveryModule({ prisma, config, logger }),
      matching,
      resumes,
    },
  });
  const lifecycle = createServerLifecycle({ app, prisma, port: config.port, logger });

  try {
    await lifecycle.start();
    // Built-in templates are seeded once; failure here must not stop the API.
    await resumes.ensureBuiltIns().catch((error) => {
      logger.warn({ errorName: error?.name }, 'Built-in resume templates could not be seeded');
    });
  } catch (error) {
    logger.fatal(safeErrorDiagnostic(error), 'API startup failed');
    await prisma.$disconnect();
    process.exitCode = 1;
    return;
  }

  let shutdownStarted = false;
  const handleSignal = (signal) => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    lifecycle.shutdown(signal)
      .then(() => { process.exitCode = 0; })
      .catch((error) => {
        logger.error(safeErrorDiagnostic(error), 'Graceful shutdown failed');
        process.exitCode = 1;
      });
  };

  process.once('SIGINT', () => handleSignal('SIGINT'));
  process.once('SIGTERM', () => handleSignal('SIGTERM'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const logger = createLogger();
    logger.fatal(safeErrorDiagnostic(error), 'API configuration or startup failed');
    process.exitCode = 1;
  });
}
