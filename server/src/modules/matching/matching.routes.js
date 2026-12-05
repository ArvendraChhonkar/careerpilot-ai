import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { matchQuerySchema, runListQuerySchema } from './matching.validation.js';

// All matching routes are authenticated at the router level. Runs are expensive
// (they read many jobs and may generate explanations), so creating one is
// rate-limited.
export function createMatchingRouter({ controller, authenticate, runLimiter }) {
  const router = Router();
  router.use(authenticate);

  const limit = runLimiter ?? ((_req, _res, next) => next());

  router.post('/runs', limit, asyncHandler(controller.createRun));
  router.get('/runs', validate(runListQuerySchema, 'query'), asyncHandler(controller.listRuns));
  router.get('/runs/:id', asyncHandler(controller.getRun));
  router.post('/runs/:id/cancel', asyncHandler(controller.cancelRun));

  router.get('/matches', validate(matchQuerySchema, 'query'), asyncHandler(controller.listMatches));
  router.get('/matches/:id', asyncHandler(controller.getMatch));
  router.patch('/matches/:id/feedback', asyncHandler(controller.setFeedback));

  return router;
}
