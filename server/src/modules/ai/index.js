import { ProviderRegistry } from './ai-provider.registry.js';
import { createProviderSelector } from './ai-provider-selector.js';
import { createAIService } from './ai.service.js';
import { createAISettingsRepository, createAISettingsService } from './ai-settings.service.js';
import { createAIController } from './ai.controller.js';
import { createAIRouter, createKnowledgeRouter } from './ai.routes.js';
import { createAIRateLimiters } from './ai.rate-limit.js';
import { createOllamaHttp } from '../../providers/ai/ollama/ollama-http.js';
import { OllamaGenerationProvider } from '../../providers/ai/ollama/ollama-generation.js';
import { OllamaEmbeddingProvider } from '../../providers/ai/ollama/ollama-embedding.js';
import { GeminiGenerationProvider } from '../../providers/ai/gemini/gemini-generation.js';
import { createConcurrencyLimiter } from '../../providers/ai/embedding-utils.js';
import { AIError, AI_ERROR_CODES } from '../../providers/ai/ai-errors.js';
import { createSourceAdapters } from '../rag/sources/index.js';
import { createIndexingService } from '../rag/indexing/indexing.service.js';
import { createRetrievalService } from '../rag/retrieval/retrieval.service.js';
import { createVectorRepository } from '../rag/retrieval/vector.repository.js';
import { createRagService } from '../rag/rag.service.js';

// Builds the whole AI + RAG subsystem. Everything is injectable so tests can
// supply fake providers and a fake prisma without touching a real model.
export function createAIModule({
  prisma,
  config,
  logger,
  registry,
  rateLimiters,
  fetchImpl,
  geminiClient,
}) {
  const providers = registry ?? new ProviderRegistry();

  if (!registry) {
    // Ollama is always registered: if the daemon is down, its calls fail with a
    // clear provider error and every other endpoint keeps working.
    const ollamaHttp = createOllamaHttp({
      baseUrl: config.ai.ollama.baseUrl,
      timeoutMs: config.ai.ollama.timeoutMs,
      fetchImpl,
    });
    providers.registerGeneration(new OllamaGenerationProvider({
      http: ollamaHttp,
      model: config.ai.ollama.chatModel,
      keepAlive: config.ai.ollama.keepAlive,
      timeoutMs: config.ai.ollama.timeoutMs,
    }));
    providers.registerEmbedding(new OllamaEmbeddingProvider({
      http: ollamaHttp,
      model: config.ai.ollama.embedModel,
      dimensions: config.ai.embeddingDimensions,
      batchSize: config.ai.ollama.embedBatchSize,
      concurrency: 1,
    }));

    // Gemini is registered only when the operator enabled it and supplied a key.
    if (config.ai.cloudEnabled && config.ai.geminiApiKey) {
      try {
        providers.registerGeneration(new GeminiGenerationProvider({
          apiKey: config.ai.geminiApiKey,
          model: config.ai.geminiModel,
          timeoutMs: config.ai.geminiTimeoutMs,
          client: geminiClient,
        }));
      } catch (error) {
        logger?.warn({ errorName: error?.name }, 'Cloud AI provider could not be initialised');
      }
    }
  }

  const selector = createProviderSelector({ registry: providers, config });
  const aiService = createAIService({
    registry: providers,
    selector,
    logger,
    generationLimiter: createConcurrencyLimiter(config.ai.ollama.concurrency),
  });

  const settingsRepository = createAISettingsRepository({ prisma });
  const settingsService = createAISettingsService({ repository: settingsRepository, config });

  // A missing embedding provider must fail indexing loudly rather than produce
  // an empty index that looks successful.
  const registered = providers.getEmbedding('ollama');
  const embeddingProvider = registered ?? {
    name: 'none',
    modelName: 'none',
    getDimensions: () => config.ai.embeddingDimensions,
    embedDocuments: async () => {
      throw new AIError({
        code: AI_ERROR_CODES.EMBEDDING_UNAVAILABLE,
        provider: 'none',
        message: 'No embedding provider is configured on this server.',
        statusCode: 503,
      });
    },
    embedQuery: async () => {
      throw new AIError({
        code: AI_ERROR_CODES.EMBEDDING_UNAVAILABLE,
        provider: 'none',
        message: 'No embedding provider is configured on this server.',
        statusCode: 503,
      });
    },
  };

  const vectorRepository = createVectorRepository({ prisma });
  const indexingService = createIndexingService({
    prisma,
    sourceAdapters: createSourceAdapters({ prisma }),
    vectorRepository,
    embeddingProvider,
    logger,
    chunkSize: config.rag.chunkSize,
    chunkOverlap: config.rag.chunkOverlap,
  });
  const retrievalService = createRetrievalService({
    vectorRepository,
    embeddingProvider,
    config,
  });
  const ragService = createRagService({
    retrievalService,
    aiService,
    settingsService,
    indexingService,
    logger,
    maxContextChars: config.rag.maxContextChars,
  });

  const controller = createAIController({ settingsService, aiService, ragService });
  const limiters = rateLimiters ?? createAIRateLimiters();

  return Object.freeze({
    registry: providers,
    aiService,
    ragService,
    settingsService,
    indexingService,
    // Exposed so the matching engine can reuse Phase 4 retrieval directly.
    retrievalService,
    router: (deps) => createAIRouter({ controller, ...deps }),
    knowledgeRouter: (deps) => createKnowledgeRouter({
      controller,
      indexLimiter: limiters.index,
      askLimiter: limiters.ask,
      ...deps,
    }),
    limiters,
  });
}
