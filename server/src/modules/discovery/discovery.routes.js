import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { HttpError } from '../../utils/http-errors.js';
import {
  discoveryFiltersSchema as runQuerySchema,
  manualStartupSchema,
  savedJobBodySchema,
  savedJobUpdateSchema,
} from './discovery.validation.js';

// Admin-only guard for source management. The role is read from the database
// user attached by `authenticate`, never from the request.
export function requireAdmin(req, _res, next) {
  if (req.user?.role !== 'ADMIN') {
    return next(new HttpError(403, 'FORBIDDEN', 'This action requires an administrator account.'));
  }
  return next();
}

export function createDiscoveryRouter({ controller, authenticate, runLimiter, adminOnly = requireAdmin }) {
  const router = Router();
  router.use(authenticate);

  // Runs perform network I/O, so they are rate-limited per IP.
  router.post('/runs', runLimiter ?? ((_req, _res, next) => next()), asyncHandler(controller.createRun));
  router.get('/runs', validate(runQuerySchema, 'query'), asyncHandler(controller.listRuns));
  router.get('/runs/:id', asyncHandler(controller.getRun));
  router.post('/runs/:id/cancel', asyncHandler(controller.cancelRun));

  router.get('/sources', asyncHandler(controller.listSources));
  router.get('/source-status', asyncHandler(controller.sourceStatus));

  // Manual startup entry is an administrative action.
  router.post('/startups', adminOnly, validate(manualStartupSchema), asyncHandler(controller.createStartup));

  return router;
}

export function createStartupsRouter({ controller, authenticate, startupQuerySchema, jobQuerySchema }) {
  const router = Router();
  router.use(authenticate);
  router.get('/', validate(startupQuerySchema, 'query'), asyncHandler(controller.listStartups));
  router.get('/:id', asyncHandler(controller.getStartup));
  router.get('/:id/funding', asyncHandler(controller.startupFunding));
  router.get('/:id/jobs', validate(jobQuerySchema, 'query'), asyncHandler(controller.startupJobs));
  return router;
}

export function createJobsRouter({ controller, authenticate, jobQuerySchema, savedJobQuerySchema }) {
  const router = Router();
  router.use(authenticate);

  // Literal routes must precede '/:id'.
  router.get('/saved', validate(savedJobQuerySchema, 'query'), asyncHandler(controller.listSavedJobs));
  router.get('/', validate(jobQuerySchema, 'query'), asyncHandler(controller.listJobs));
  router.get('/:id', asyncHandler(controller.getJob));

  router.post('/:id/save', validate(savedJobBodySchema), asyncHandler(controller.saveJob));
  router.patch('/:id/save', validate(savedJobUpdateSchema), asyncHandler(controller.updateSavedJob));
  router.delete('/:id/save', asyncHandler(controller.unsaveJob));

  return router;
}

export function createFundingRouter({ controller, authenticate, fundingQuerySchema }) {
  const router = Router();
  router.use(authenticate);
  router.get('/', validate(fundingQuerySchema, 'query'), asyncHandler(controller.listFunding));
  router.get('/:id', asyncHandler(controller.getFunding));
  return router;
}
