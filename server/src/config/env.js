import 'dotenv/config';
import { z } from 'zod';

const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((value) => value === 'true' || value === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().regex(/^\d+$/).default('3000').transform(Number).pipe(z.number().int().min(1).max(65535)),
  DATABASE_URL: z.string().url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://'), {
    message: 'must be a PostgreSQL connection URL',
  }),
  CORS_ORIGINS: z.string().default('').transform((value, context) => {
    const origins = value.split(',').map((origin) => origin.trim()).filter(Boolean);
    for (const origin of origins) {
      let parsed;
      try {
        parsed = new URL(origin);
      } catch {
        context.addIssue({ code: 'custom', message: `contains an invalid origin: ${origin}` });
        return z.NEVER;
      }
      if (parsed.origin !== origin) {
        context.addIssue({ code: 'custom', message: `origin must not include a path or trailing slash: ${origin}` });
        return z.NEVER;
      }
    }
    return origins;
  }),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: booleanFromEnv,
  ACCESS_TOKEN_SECRET: z.string().min(32, 'must be at least 32 characters; generate one with `openssl rand -base64 48`'),
  ACCESS_TOKEN_ISSUER: z.string().min(1).default('careerpilot-api'),
  ACCESS_TOKEN_AUDIENCE: z.string().min(1).default('careerpilot-client'),
  ACCESS_TOKEN_TTL_SECONDS: z.string().regex(/^\d+$/).default('900').transform(Number)
    .pipe(z.number().int().min(60).max(3600)),
  REFRESH_TOKEN_TTL_DAYS: z.string().regex(/^\d+$/).default('30').transform(Number)
    .pipe(z.number().int().min(1).max(90)),
  // Where uploaded documents live. Relative paths resolve from the server's
  // working directory; the directory is created on first upload.
  STORAGE_ROOT: z.string().min(1).default('./storage'),
  // Optional: raises GitHub's anonymous rate limit. Never required.
  GITHUB_TOKEN: z.string().min(1).optional(),

  // --- AI gateway ---
  // None of these are required: the API starts without any AI provider and
  // returns a clear 503 from AI endpoints instead.
  OLLAMA_BASE_URL: z.string().url().default('http://127.0.0.1:11434'),
  OLLAMA_CHAT_MODEL: z.string().min(1).default('qwen25-coder-3b:latest'),
  OLLAMA_EMBED_MODEL: z.string().min(1).default('nomic-embed-text:v1.5'),
  OLLAMA_TIMEOUT_MS: z.string().regex(/^\d+$/).default('120000').transform(Number)
    .pipe(z.number().int().min(1000).max(600000)),
  OLLAMA_KEEP_ALIVE: z.string().min(1).default('5m'),
  OLLAMA_EMBED_BATCH_SIZE: z.string().regex(/^\d+$/).default('8').transform(Number)
    .pipe(z.number().int().min(1).max(64)),
  // Default 1: on a 4 GB GPU a second concurrent generation only adds latency.
  AI_LOCAL_CONCURRENCY: z.string().regex(/^\d+$/).default('1').transform(Number)
    .pipe(z.number().int().min(1).max(4)),

  AI_CLOUD_ENABLED: booleanFromEnv,
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_TIMEOUT_MS: z.string().regex(/^\d+$/).default('60000').transform(Number)
    .pipe(z.number().int().min(1000).max(600000)),

  AI_DEFAULT_PROVIDER: z.enum(['local', 'cloud', 'auto']).default('local'),
  AI_FALLBACK_ENABLED: booleanFromEnv,

  // --- Retrieval ---
  // Embedding size must match the installed embedding model. nomic-embed-text
  // produces 768; a mismatch is rejected on the first embedding call.
  EMBEDDING_DIMENSIONS: z.string().regex(/^\d+$/).default('768').transform(Number)
    .pipe(z.number().int().min(64).max(4096)),
  RAG_CHUNK_SIZE: z.string().regex(/^\d+$/).default('1500').transform(Number)
    .pipe(z.number().int().min(100).max(8000)),
  RAG_CHUNK_OVERLAP: z.string().regex(/^\d+$/).default('200').transform(Number)
    .pipe(z.number().int().min(0).max(2000)),
  RAG_TOP_K: z.string().regex(/^\d+$/).default('5').transform(Number)
    .pipe(z.number().int().min(1).max(20)),
  RAG_MIN_SIMILARITY: z.string().default('0').transform(Number)
    .pipe(z.number().min(0).max(1)),
  RAG_MAX_CONTEXT_CHARS: z.string().regex(/^\d+$/).default('12000').transform(Number)
    .pipe(z.number().int().min(1000).max(100000)),
});

export class ConfigurationError extends Error {
  constructor(issues) {
    super(`Invalid environment configuration: ${issues.join('; ')}`);
    this.name = 'ConfigurationError';
  }
}

export function parseConfig(source = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map(({ path, message }) => `${path.join('.') || 'environment'} ${message}`);
    throw new ConfigurationError(issues);
  }

  return Object.freeze({
    nodeEnv: result.data.NODE_ENV,
    port: result.data.PORT,
    databaseUrl: result.data.DATABASE_URL,
    corsOrigins: result.data.CORS_ORIGINS,
    logLevel: result.data.LOG_LEVEL,
    trustProxy: result.data.TRUST_PROXY,
    accessToken: Object.freeze({
      secret: result.data.ACCESS_TOKEN_SECRET,
      issuer: result.data.ACCESS_TOKEN_ISSUER,
      audience: result.data.ACCESS_TOKEN_AUDIENCE,
      ttlSeconds: result.data.ACCESS_TOKEN_TTL_SECONDS,
    }),
    refreshTokenTtlDays: result.data.REFRESH_TOKEN_TTL_DAYS,
    storageRoot: result.data.STORAGE_ROOT,
    githubToken: result.data.GITHUB_TOKEN,
    ai: Object.freeze({
      ollama: Object.freeze({
        baseUrl: result.data.OLLAMA_BASE_URL,
        chatModel: result.data.OLLAMA_CHAT_MODEL,
        embedModel: result.data.OLLAMA_EMBED_MODEL,
        timeoutMs: result.data.OLLAMA_TIMEOUT_MS,
        keepAlive: result.data.OLLAMA_KEEP_ALIVE,
        embedBatchSize: result.data.OLLAMA_EMBED_BATCH_SIZE,
        concurrency: result.data.AI_LOCAL_CONCURRENCY,
      }),
      cloudEnabled: result.data.AI_CLOUD_ENABLED,
      geminiApiKey: result.data.GEMINI_API_KEY,
      geminiModel: result.data.GEMINI_MODEL,
      geminiTimeoutMs: result.data.GEMINI_TIMEOUT_MS,
      defaultProvider: result.data.AI_DEFAULT_PROVIDER,
      fallbackEnabled: result.data.AI_FALLBACK_ENABLED,
      embeddingDimensions: result.data.EMBEDDING_DIMENSIONS,
    }),
    rag: Object.freeze({
      chunkSize: result.data.RAG_CHUNK_SIZE,
      chunkOverlap: result.data.RAG_CHUNK_OVERLAP,
      topK: result.data.RAG_TOP_K,
      minSimilarity: result.data.RAG_MIN_SIMILARITY,
      maxContextChars: result.data.RAG_MAX_CONTEXT_CHARS,
    }),
  });
}
