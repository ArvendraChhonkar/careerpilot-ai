import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { upsertProfileSchema } from './profiles.validation.js';

export function createProfilesRouter({ controller, authenticate }) {
  const router = Router();
  router.use(authenticate);

  // Identity always comes from the bearer token; there is no :id to abuse.
  router.get('/', asyncHandler(controller.get));
  router.put('/', validate(upsertProfileSchema), asyncHandler(controller.save));
  router.get('/completion', asyncHandler(controller.completion));

  return router;
}
