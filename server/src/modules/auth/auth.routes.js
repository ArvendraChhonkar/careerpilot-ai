import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { registerSchema, loginSchema } from './auth.validation.js';

export function createAuthRouter({ controller, rateLimiters, requireAllowedOrigin }) {
  const router = Router();

  router.post('/register', rateLimiters.register, validate(registerSchema), asyncHandler(controller.register));
  router.post('/login', rateLimiters.login, validate(loginSchema), asyncHandler(controller.login));

  // Cookie-bearing routes: Origin must match the allowlist before any work.
  router.post('/refresh', requireAllowedOrigin, rateLimiters.refresh, asyncHandler(controller.refresh));
  router.post('/logout', requireAllowedOrigin, asyncHandler(controller.logout));

  return router;
}
