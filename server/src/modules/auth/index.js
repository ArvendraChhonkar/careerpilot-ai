import { createAccessTokenService } from './access-tokens.js';
import { createAuthService } from './auth.service.js';
import { createAuthController } from './auth.controller.js';
import { createAuthRouter } from './auth.routes.js';
import { createAuthRateLimiters } from './auth.rate-limit.js';
import { createUsersRouter } from '../users/users.routes.js';

// Composes the auth module from a Prisma client. Tests pass a fake client that
// mimics the touched methods and their own access-token service or rate limits.
export function createAuthModule({ prisma, config, accessTokens, rateLimiters }) {
  const tokens = accessTokens ?? createAccessTokenService(config.accessToken);

  const authService = createAuthService({
    prisma,
    accessTokens: tokens,
    refreshTtlDays: config.refreshTokenTtlDays,
  });
  const controller = createAuthController({ authService, config });

  return Object.freeze({
    accessTokens: tokens,
    findUserById: (id) => prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, displayName: true, role: true, createdAt: true, lastLoginAt: true },
    }),
    authRouter: (deps) => createAuthRouter({ ...deps, controller }),
    usersRouter: (deps) => createUsersRouter(deps),
    rateLimiters: rateLimiters ?? createAuthRateLimiters(),
  });
}
