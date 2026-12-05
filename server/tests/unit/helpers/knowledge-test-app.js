import { randomUUID } from 'node:crypto';
import { createApp } from '../../../src/app.js';
import { createAuthModule } from '../../../src/modules/auth/index.js';
import { createKnowledgeBaseModule } from '../../../src/modules/knowledge-base.js';
import { createAuthRateLimiters } from '../../../src/modules/auth/auth.rate-limit.js';
import { createLogger } from '../../../src/utils/logger.js';
import { buildTestConfig, TEST_SECRET } from './test-app.js';
import { createFakeKnowledgePrisma } from './fake-knowledge-prisma.js';
import { createMemoryStorage } from './memory-storage.js';
import { mintAccessToken } from './tokens.js';

const logger = createLogger({ level: 'silent' });

// Seeds a user row so the authenticate middleware's lookup succeeds, then mints
// a bearer token for it.
export async function seedUser(prisma, { displayName = 'Test User', email } = {}) {
  const id = randomUUID();
  await prisma.user.create({ data: { id, displayName, email: email ?? `${id}@example.test`, passwordHash: 'not-used' } });
  return { id, displayName, email };
}

export function bearerFor(user, configValue = {}) {
  return `Bearer ${mintAccessToken({ userId: user.id, secret: configValue.secret ?? TEST_SECRET })}`;
}

// Full app with auth + knowledge base over the in-memory Prisma fake and an
// in-memory storage provider. A stub GitHub client is passed so no test can make
// a real network call by accident.
export function buildKnowledgeTestApp({
  config = buildTestConfig(),
  prisma = createFakeKnowledgePrisma(),
  storage = createMemoryStorage(),
  githubClient,
} = {}) {
  const auth = createAuthModule({ prisma, config });
  const app = createApp({
    config,
    logger,
    checkDatabase: async () => {},
    auth: Object.freeze({
      ...auth,
      rateLimiters: createAuthRateLimiters(),
      knowledgeBase: createKnowledgeBaseModule({
        prisma,
        storage,
        githubClient: githubClient ?? createStubGitHubClient(),
        logger,
        limiters: {},
      }),
    }),
  });
  return { app, prisma, storage, config };
}

// Default GitHub stub: no network. Individual tests override methods.
export function createStubGitHubClient(overrides = {}) {
  return {
    listPublicRepositories: async () => [],
    getLanguages: async () => [],
    getReadme: async () => null,
    ...overrides,
  };
}
