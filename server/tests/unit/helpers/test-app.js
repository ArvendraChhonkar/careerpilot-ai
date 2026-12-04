import { createApp } from '../../../src/app.js';
import { createAuthModule } from '../../../src/modules/auth/index.js';
import { createAuthRateLimiters } from '../../../src/modules/auth/auth.rate-limit.js';
import { createLogger } from '../../../src/utils/logger.js';
import { createFakePrisma } from './fake-prisma.js';

const logger = createLogger({ level: 'silent' });

export const TEST_SECRET = 'test-only-secret-that-is-at-least-32-characters-long';
export const ALLOWED_ORIGIN = 'http://localhost:5173';

export function buildTestConfig(overrides = {}) {
  return {
    nodeEnv: 'test',
    port: 0,
    databaseUrl: 'postgresql://fake:fake@localhost:5432/fake',
    corsOrigins: [ALLOWED_ORIGIN],
    logLevel: 'silent',
    trustProxy: false,
    accessToken: {
      secret: TEST_SECRET,
      issuer: 'careerpilot-api',
      audience: 'careerpilot-client',
      ttlSeconds: 900,
    },
    refreshTokenTtlDays: 30,
    ...overrides,
  };
}

// Per-test limiters with fresh counters, so rate-limit tests do not exhaust
// the budget of unrelated tests and nothing has to sleep.
// `allowMissingOrigin` is passed through untouched when omitted, letting the
// middleware apply its environment-based default.
export function buildTestApp({ config = buildTestConfig(), prisma = createFakePrisma(), allowMissingOrigin } = {}) {
  const auth = createAuthModule({ prisma, config });
  const app = createApp({
    config,
    logger,
    checkDatabase: async () => {},
    auth: Object.freeze({
      ...auth,
      allowMissingOrigin,
      rateLimiters: createAuthRateLimiters(),
    }),
  });
  return { app, prisma, config };
}
