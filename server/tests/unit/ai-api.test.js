import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createAuthModule } from '../../src/modules/auth/index.js';
import { createAIModule } from '../../src/modules/ai/index.js';
import { ProviderRegistry } from '../../src/modules/ai/ai-provider.registry.js';
import { createLogger } from '../../src/utils/logger.js';
import { createFakeKnowledgePrisma } from './helpers/fake-knowledge-prisma.js';
import { buildTestConfig } from './helpers/test-app.js';
import { seedUser, bearerFor } from './helpers/knowledge-test-app.js';
import { FakeGenerationProvider, FakeEmbeddingProvider } from './helpers/fake-ai-providers.js';

// The fake prisma from Phase 3 needs the Phase 4 delegates; a small wrapper adds
// them without touching the existing helper.
function withPhase4Delegates(prisma) {
  const settings = new Map();
  const states = new Map();

  prisma.aIUserSettings = {
    async findUnique({ where }) {
      return settings.get(where.userId) ?? null;
    },
    async upsert({ where, create, update }) {
      const existing = settings.get(where.userId);
      const row = existing
        ? { ...existing, ...update, updatedAt: new Date() }
        : { id: `settings-${where.userId}`, createdAt: new Date(), updatedAt: new Date(), ...create };
      settings.set(where.userId, row);
      return row;
    },
  };

  prisma.knowledgeIndexState = {
    async findUnique({ where }) { return states.get(where.userId) ?? null; },
    async upsert({ where, create, update }) {
      const existing = states.get(where.userId);
      const row = existing ? { ...existing, ...update } : { id: `state-${where.userId}`, ...create };
      states.set(where.userId, row);
      return row;
    },
  };

  // Vector queries are exercised in the integration suite; here they return no
  // rows so the routes can be tested without pgvector.
  prisma.$queryRaw = async () => [];
  prisma._settings = settings;
  return prisma;
}

function buildAppWithAI({ configOverrides = {}, providerOverrides = {} } = {}) {
  const config = buildTestConfig(configOverrides);
  const prisma = withPhase4Delegates(createFakeKnowledgePrisma());
  const logger = createLogger({ level: 'silent' });

  const registry = new ProviderRegistry();
  const generation = new FakeGenerationProvider({
    name: 'ollama',
    structured: { answer: 'Grounded answer [S1].', citations: ['S1'], insufficientContext: false },
    ...providerOverrides.generation,
  });
  registry.registerGeneration(generation);
  registry.registerEmbedding(new FakeEmbeddingProvider({ name: 'ollama', dimensions: 4, ...providerOverrides.embedding }));

  const ai = createAIModule({
    prisma,
    config,
    logger,
    registry,
    rateLimiters: {},
  });

  const app = createApp({
    config,
    logger,
    checkDatabase: async () => {},
    auth: Object.freeze({
      ...createAuthModule({ prisma, config }),
      ai: Object.freeze({ ...ai, limiters: {} }),
    }),
  });

  return { app, prisma, config, generation, ai };
}

// The test config predates Phase 4; fill in the new sections.
function phase4Config(overrides = {}) {
  return {
    ...buildTestConfig(),
    ai: {
      ollama: { baseUrl: 'http://127.0.0.1:11434', chatModel: 'm', embedModel: 'e', timeoutMs: 5000, keepAlive: '1m', embedBatchSize: 4, concurrency: 1 },
      cloudEnabled: false,
      geminiApiKey: undefined,
      geminiModel: 'gemini-test',
      geminiTimeoutMs: 5000,
      defaultProvider: 'local',
      fallbackEnabled: false,
      embeddingDimensions: 4,
    },
    rag: { chunkSize: 500, chunkOverlap: 50, topK: 5, minSimilarity: 0, maxContextChars: 2000 },
    ...overrides,
  };
}

test('AI and knowledge routes require authentication', async () => {
  const { app } = buildAppWithAI({ configOverrides: phase4Config() });
  const routes = [
    ['get', '/api/ai/settings'],
    ['patch', '/api/ai/settings'],
    ['get', '/api/ai/providers/status'],
    ['post', '/api/knowledge/index'],
    ['get', '/api/knowledge/status'],
    ['post', '/api/knowledge/search'],
    ['post', '/api/knowledge/ask'],
  ];

  for (const [method, path] of routes) {
    const response = await request(app)[method](path);
    assert.equal(response.status, 401, `${method.toUpperCase()} ${path} must be protected`);
  }
});

test('settings default to local-only with cloud disabled', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config() });
  const user = await seedUser(prisma);

  const response = await request(app).get('/api/ai/settings').set('Authorization', bearerFor(user));

  assert.equal(response.status, 200);
  assert.deepEqual(
    {
      preferredProvider: response.body.data.preferredProvider,
      allowCloudProcessing: response.body.data.allowCloudProcessing,
      allowCloudFallback: response.body.data.allowCloudFallback,
    },
    { preferredProvider: 'LOCAL', allowCloudProcessing: false, allowCloudFallback: false },
  );
  assert.equal(prisma._settings.size, 0, 'reading settings does not create a row');
});

test('a user can opt in to cloud processing explicitly', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config() });
  const user = await seedUser(prisma);

  const updated = await request(app).patch('/api/ai/settings').set('Authorization', bearerFor(user))
    .send({ allowCloudProcessing: true, preferredProvider: 'AUTO' });

  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.allowCloudProcessing, true);
  assert.equal(updated.body.data.preferredProvider, 'AUTO');

  const reread = await request(app).get('/api/ai/settings').set('Authorization', bearerFor(user));
  assert.equal(reread.body.data.allowCloudProcessing, true);
});

test('enabling cloud fallback implies processing consent', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config() });
  const user = await seedUser(prisma);

  const updated = await request(app).patch('/api/ai/settings').set('Authorization', bearerFor(user))
    .send({ allowCloudFallback: true });

  assert.equal(updated.body.data.allowCloudFallback, true);
  assert.equal(updated.body.data.allowCloudProcessing, true, 'fallback without consent would be contradictory');
});

test('settings reject invalid values and unknown fields', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config() });
  const user = await seedUser(prisma);

  const badMode = await request(app).patch('/api/ai/settings').set('Authorization', bearerFor(user))
    .send({ preferredProvider: 'GALAXY' });
  assert.equal(badMode.status, 400);
  assert.equal(badMode.body.error.code, 'VALIDATION_ERROR');

  const badType = await request(app).patch('/api/ai/settings').set('Authorization', bearerFor(user))
    .send({ allowCloudProcessing: 'yes' });
  assert.equal(badType.status, 400);
});

test('one user cannot change another user\'s settings', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config() });
  const alice = await seedUser(prisma, { email: 'alice-settings@example.test' });
  const bob = await seedUser(prisma, { email: 'bob-settings@example.test' });

  await request(app).patch('/api/ai/settings').set('Authorization', bearerFor(alice))
    .send({ allowCloudProcessing: true, userId: bob.id }).expect(200);

  // Bob's settings are untouched: the userId in the body is ignored.
  const bobSettings = await request(app).get('/api/ai/settings').set('Authorization', bearerFor(bob));
  assert.equal(bobSettings.body.data.allowCloudProcessing, false);
  assert.equal(prisma._settings.get(alice.id).allowCloudProcessing, true);
});

test('provider status reports capabilities and never exposes keys', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config({ ai: { ...phase4Config().ai, geminiApiKey: 'super-secret-key' } }) });
  const user = await seedUser(prisma);

  const response = await request(app).get('/api/ai/providers/status').set('Authorization', bearerFor(user));

  assert.equal(response.status, 200);
  const serialised = JSON.stringify(response.body);
  assert.doesNotMatch(serialised, /super-secret-key/);
  assert.ok(Array.isArray(response.body.data.providers));
  const embedding = response.body.data.providers.find((p) => p.capability === 'embedding');
  assert.equal(embedding.dimensions, 4);
});

test('search rejects an empty or oversized query', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config() });
  const user = await seedUser(prisma);
  const auth = bearerFor(user);

  assert.equal((await request(app).post('/api/knowledge/search').set('Authorization', auth).send({ query: '' })).status, 400);
  assert.equal((await request(app).post('/api/knowledge/search').set('Authorization', auth).send({ query: 'x'.repeat(2000) })).status, 400);
});

test('ask validates the question and returns an honest answer for an empty index', async () => {
  const { app, prisma, generation } = buildAppWithAI({ configOverrides: phase4Config() });
  const user = await seedUser(prisma);
  const auth = bearerFor(user);

  assert.equal((await request(app).post('/api/knowledge/ask').set('Authorization', auth).send({ question: 'hi' })).status, 400);

  const response = await request(app).post('/api/knowledge/ask').set('Authorization', auth)
    .send({ question: 'Which of my projects are relevant to medical AI?' });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.insufficientContext, true);
  assert.deepEqual(response.body.data.citations, []);
  assert.equal(generation.calls.length, 0, 'no model call when there is nothing indexed');
});

test('indexing without an embedding provider fails with a clear service error', async () => {
  const config = phase4Config();
  const prisma = withPhase4Delegates(createFakeKnowledgePrisma());
  const logger = createLogger({ level: 'silent' });
  const registry = new ProviderRegistry();
  registry.registerGeneration(new FakeGenerationProvider({ name: 'ollama' }));
  // Deliberately no embedding provider registered.
  const ai = createAIModule({ prisma, config, logger, registry, rateLimiters: {} });
  const app = createApp({
    config,
    logger,
    checkDatabase: async () => {},
    auth: Object.freeze({ ...createAuthModule({ prisma, config }), ai: Object.freeze({ ...ai, limiters: {} }) }),
  });
  const user = await seedUser(prisma);

  const response = await request(app).post('/api/knowledge/index').set('Authorization', bearerFor(user));

  assert.equal(response.status, 503);
  assert.match(response.body.error.code, /AI_/);
  // Unrelated endpoints keep working.
  assert.equal((await request(app).get('/api/health')).status, 200);
});

test('the index status endpoint reports IDLE before the first run', async () => {
  const { app, prisma } = buildAppWithAI({ configOverrides: phase4Config() });
  const user = await seedUser(prisma);

  const response = await request(app).get('/api/knowledge/status').set('Authorization', bearerFor(user));
  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, 'IDLE');
  assert.equal(response.body.data.chunkCount, 0);
});
