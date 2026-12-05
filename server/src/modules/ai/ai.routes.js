import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';

// All AI and knowledge routes are authentication-guarded at the router level.
// Generation and retrieval are expensive, so each mutating or model-calling
// route has its own limiter.
export function createAIRouter({ controller, authenticate, rateLimiter }) {
  const router = Router();
  router.use(authenticate);

  const limit = rateLimiter ?? ((_req, _res, next) => next());

  router.get('/settings', asyncHandler(controller.getSettings));
  router.patch('/settings', asyncHandler(controller.updateSettings));
  router.get('/providers/status', asyncHandler(controller.providerStatus));

  return router;
}

export function createKnowledgeRouter({ controller, authenticate, indexLimiter, askLimiter }) {
  const router = Router();
  router.use(authenticate);

  router.post('/index', indexLimiter ?? ((_req, _res, next) => next()), asyncHandler(controller.index));
  router.get('/status', asyncHandler(controller.indexStatus));
  router.post('/search', askLimiter ?? ((_req, _res, next) => next()), asyncHandler(controller.search));
  router.post('/ask', askLimiter ?? ((_req, _res, next) => next()), asyncHandler(controller.ask));

  return router;
}
