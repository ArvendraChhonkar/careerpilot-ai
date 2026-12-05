import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigurationError, parseConfig } from '../../src/config/env.js';

const secret = 'test-only-secret-that-is-at-least-32-characters-long';

const validEnv = {
  NODE_ENV: 'test',
  PORT: '4321',
  DATABASE_URL: 'postgresql://app:password@localhost:5432/careerpilot',
  CORS_ORIGINS: 'http://localhost:5173, https://app.example.test',
  LOG_LEVEL: 'debug',
  TRUST_PROXY: 'true',
  ACCESS_TOKEN_SECRET: secret,
  ACCESS_TOKEN_ISSUER: 'test-issuer',
  ACCESS_TOKEN_AUDIENCE: 'test-audience',
  ACCESS_TOKEN_TTL_SECONDS: '900',
  REFRESH_TOKEN_TTL_DAYS: '30',
};

test('parses a complete environment into typed configuration', () => {
  const config = parseConfig(validEnv);

  assert.deepEqual(config, {
    nodeEnv: 'test',
    port: 4321,
    databaseUrl: validEnv.DATABASE_URL,
    corsOrigins: ['http://localhost:5173', 'https://app.example.test'],
    logLevel: 'debug',
    trustProxy: true,
    accessToken: {
      secret,
      issuer: 'test-issuer',
      audience: 'test-audience',
      ttlSeconds: 900,
    },
    refreshTokenTtlDays: 30,
    storageRoot: './storage',
    githubToken: undefined,
    ai: {
      ollama: {
        baseUrl: 'http://127.0.0.1:11434',
        chatModel: 'qwen25-coder-3b:latest',
        embedModel: 'nomic-embed-text:v1.5',
        timeoutMs: 120000,
        keepAlive: '5m',
        embedBatchSize: 8,
        concurrency: 1,
      },
      cloudEnabled: false,
      geminiApiKey: undefined,
      geminiModel: 'gemini-2.5-flash',
      geminiTimeoutMs: 60000,
      defaultProvider: 'local',
      fallbackEnabled: false,
      embeddingDimensions: 768,
    },
    rag: {
      chunkSize: 1500,
      chunkOverlap: 200,
      topK: 5,
      minSimilarity: 0,
      maxContextChars: 12000,
    },
    discovery: {
      enabled: true,
      maxConcurrency: 2,
      requestTimeoutMs: 15000,
      maxRedirects: 3,
      maxResponseBytes: 5242880,
      maxRetries: 3,
      workerPollIntervalMs: 2000,
      leaseDurationMs: 60000,
      defaultFundingWindowDays: 90,
      userAgent: 'CareerPilotBot/1.0 (+https://github.com/ArvendraChhonkar/careerpilot-ai)',
      fundingFeeds: [],
    },
    matching: {
      enabled: true,
      maxJobsPerRun: 50,
      maxExplanations: 5,
      leaseDurationMs: 60000,
      pollIntervalMs: 2000,
    },
    resumes: {
      maxProjects: 5,
      compilerExecutable: 'tectonic',
      compilerTimeoutMs: 300000,
      maxConcurrentCompilations: 1,
      maxOutputBytes: 10485760,
    },
  });
});

test('parses resume and compiler settings', () => {
  const config = parseConfig({
    ...validEnv,
    RESUME_MAX_PROJECTS: '3',
    LATEX_COMPILER: '/home/user/.local/bin/tectonic',
    LATEX_COMPILER_TIMEOUT_MS: '45000',
    LATEX_MAX_CONCURRENT_COMPILATIONS: '2',
  });
  assert.equal(config.resumes.maxProjects, 3);
  assert.equal(config.resumes.compilerExecutable, '/home/user/.local/bin/tectonic');
  assert.equal(config.resumes.compilerTimeoutMs, 45000);
  assert.equal(config.resumes.maxConcurrentCompilations, 2);

  assert.throws(
    () => parseConfig({ ...validEnv, LATEX_MAX_CONCURRENT_COMPILATIONS: '99' }),
    (error) => error instanceof ConfigurationError && /LATEX_MAX_CONCURRENT_COMPILATIONS/.test(error.message),
  );
});

test('parses matching settings', () => {
  const config = parseConfig({
    ...validEnv,
    MATCHING_ENABLED: 'false',
    MATCHING_MAX_JOBS_PER_RUN: '25',
    MATCHING_MAX_EXPLANATIONS: '0',
  });
  assert.equal(config.matching.enabled, false);
  assert.equal(config.matching.maxJobsPerRun, 25);
  assert.equal(config.matching.maxExplanations, 0);

  assert.throws(
    () => parseConfig({ ...validEnv, MATCHING_MAX_JOBS_PER_RUN: '9999' }),
    (error) => error instanceof ConfigurationError && /MATCHING_MAX_JOBS_PER_RUN/.test(error.message),
  );
});

test('parses discovery settings and funding feeds', () => {
  const config = parseConfig({
    ...validEnv,
    DISCOVERY_ENABLED: 'false',
    DISCOVERY_MAX_CONCURRENCY: '4',
    DISCOVERY_MAX_RESPONSE_BYTES: '1048576',
    DISCOVERY_USER_AGENT: 'TestBot/1.0',
    FUNDING_FEED_URLS: 'techcrunch=https://techcrunch.com/feed/,other=https://example.com/rss',
  });

  assert.equal(config.discovery.enabled, false);
  assert.equal(config.discovery.maxConcurrency, 4);
  assert.equal(config.discovery.maxResponseBytes, 1048576);
  assert.equal(config.discovery.userAgent, 'TestBot/1.0');
  assert.deepEqual(config.discovery.fundingFeeds, [
    { name: 'techcrunch', url: 'https://techcrunch.com/feed/' },
    { name: 'other', url: 'https://example.com/rss' },
  ]);
});

test('invalid feed entries are ignored rather than failing startup', () => {
  const config = parseConfig({ ...validEnv, FUNDING_FEED_URLS: 'bad=not-a-url,file=file:///etc/passwd,ok=https://ok.test/feed' });
  assert.deepEqual(config.discovery.fundingFeeds, [{ name: 'ok', url: 'https://ok.test/feed' }]);
});

test('rejects out-of-range discovery settings', () => {
  assert.throws(
    () => parseConfig({ ...validEnv, DISCOVERY_MAX_CONCURRENCY: '99' }),
    (error) => error instanceof ConfigurationError && /DISCOVERY_MAX_CONCURRENCY/.test(error.message),
  );
});

test('parses AI and RAG overrides', () => {
  const config = parseConfig({
    ...validEnv,
    OLLAMA_BASE_URL: 'http://192.168.1.10:11434',
    OLLAMA_CHAT_MODEL: 'fluently-qwen3-4b:latest',
    OLLAMA_TIMEOUT_MS: '180000',
    AI_CLOUD_ENABLED: 'true',
    GEMINI_API_KEY: 'test-key-not-real',
    EMBEDDING_DIMENSIONS: '1024',
    RAG_TOP_K: '10',
    RAG_MIN_SIMILARITY: '0.35',
    AI_LOCAL_CONCURRENCY: '2',
  });

  assert.equal(config.ai.ollama.baseUrl, 'http://192.168.1.10:11434');
  assert.equal(config.ai.ollama.chatModel, 'fluently-qwen3-4b:latest');
  assert.equal(config.ai.ollama.timeoutMs, 180000);
  assert.equal(config.ai.cloudEnabled, true);
  assert.equal(config.ai.embeddingDimensions, 1024);
  assert.equal(config.ai.ollama.concurrency, 2);
  assert.equal(config.rag.topK, 10);
  assert.equal(config.rag.minSimilarity, 0.35);
});

test('rejects invalid AI configuration without echoing secrets', () => {
  assert.throws(
    () => parseConfig({ ...validEnv, OLLAMA_BASE_URL: 'not-a-url' }),
    (error) => error instanceof ConfigurationError && /OLLAMA_BASE_URL/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, RAG_MIN_SIMILARITY: '1.5' }),
    (error) => error instanceof ConfigurationError && /RAG_MIN_SIMILARITY/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, AI_DEFAULT_PROVIDER: 'magic' }),
    (error) => error instanceof ConfigurationError && /AI_DEFAULT_PROVIDER/.test(error.message),
  );
});

test('the API starts without any cloud AI configuration', () => {
  const config = parseConfig({ ...validEnv });
  assert.equal(config.ai.cloudEnabled, false);
  assert.equal(config.ai.geminiApiKey, undefined);
});

test('parses optional storage and GitHub settings', () => {
  const config = parseConfig({
    ...validEnv,
    STORAGE_ROOT: '/var/lib/careerpilot/documents',
    GITHUB_TOKEN: 'ghp_example_only_not_a_real_token',
  });

  assert.equal(config.storageRoot, '/var/lib/careerpilot/documents');
  assert.equal(config.githubToken, 'ghp_example_only_not_a_real_token');
});

test('applies safe defaults for optional values', () => {
  const config = parseConfig({ DATABASE_URL: validEnv.DATABASE_URL, ACCESS_TOKEN_SECRET: secret });

  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.port, 3000);
  assert.equal(typeof config.port, 'number');
  assert.deepEqual(config.corsOrigins, []);
  assert.equal(config.logLevel, 'info');
  assert.equal(config.trustProxy, false);
  assert.equal(config.accessToken.issuer, 'careerpilot-api');
  assert.equal(config.accessToken.audience, 'careerpilot-client');
  assert.equal(config.accessToken.ttlSeconds, 900);
  assert.equal(config.refreshTokenTtlDays, 30);
});

test('rejects missing or invalid required settings with a safe configuration error', () => {
  assert.throws(
    () => parseConfig({ ACCESS_TOKEN_SECRET: secret }),
    (error) => error instanceof ConfigurationError && /DATABASE_URL/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, DATABASE_URL: 'mysql://localhost/app' }),
    (error) => error instanceof ConfigurationError && /PostgreSQL/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, PORT: '70000' }),
    (error) => error instanceof ConfigurationError && /PORT/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, NODE_ENV: 'staging' }),
    (error) => error instanceof ConfigurationError && /NODE_ENV/.test(error.message),
  );
});

test('requires an access-token secret of sufficient length', () => {
  const { ACCESS_TOKEN_SECRET: _omitted, ...withoutSecret } = validEnv;
  assert.throws(
    () => parseConfig(withoutSecret),
    (error) => error instanceof ConfigurationError && /ACCESS_TOKEN_SECRET/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, ACCESS_TOKEN_SECRET: 'too-short' }),
    (error) => error instanceof ConfigurationError && /ACCESS_TOKEN_SECRET/.test(error.message),
  );
});

test('bounds token lifetimes to sensible ranges', () => {
  for (const value of ['0', '59', '3601']) {
    assert.throws(
      () => parseConfig({ ...validEnv, ACCESS_TOKEN_TTL_SECONDS: value }),
      (error) => error instanceof ConfigurationError && /ACCESS_TOKEN_TTL_SECONDS/.test(error.message),
    );
  }
  for (const value of ['0', '91']) {
    assert.throws(
      () => parseConfig({ ...validEnv, REFRESH_TOKEN_TTL_DAYS: value }),
      (error) => error instanceof ConfigurationError && /REFRESH_TOKEN_TTL_DAYS/.test(error.message),
    );
  }
});

test('configuration errors never echo secret values', () => {
  const databaseUrl = 'postgresql://app:super-secret@localhost:5432/careerpilot';
  assert.throws(
    () => parseConfig({ ...validEnv, DATABASE_URL: databaseUrl, PORT: 'not-a-port' }),
    (error) => !error.message.includes('super-secret'),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, ACCESS_TOKEN_SECRET: 'short-xyz-secret' }),
    (error) => !error.message.includes('short-xyz-secret'),
  );
});

test('rejects CORS entries that are not bare origins', () => {
  for (const value of ['not-a-url', 'http://localhost:5173/', 'http://localhost:5173/app']) {
    assert.throws(
      () => parseConfig({ ...validEnv, CORS_ORIGINS: value }),
      (error) => error instanceof ConfigurationError && /CORS_ORIGINS/.test(error.message),
    );
  }
});

test('empty CORS configuration disables cross-origin access', () => {
  assert.deepEqual(parseConfig({ ...validEnv, CORS_ORIGINS: '' }).corsOrigins, []);
});
