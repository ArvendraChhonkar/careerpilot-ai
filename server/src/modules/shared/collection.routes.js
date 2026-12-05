import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';

// Standard CRUD routes for an owned collection. Authentication is applied to
// the whole router so a newly added route cannot accidentally be public.
export function createCollectionRouter({ controller, authenticate, createSchema, updateSchema, basePath = '/' }) {
  const router = Router();
  router.use(authenticate);

  router.get(basePath, asyncHandler(controller.list));
  router.post(basePath, validate(createSchema), asyncHandler(controller.create));

  // `/:id` comes after any literal paths a module adds separately.
  router.get('/:id', asyncHandler(controller.get));
  router.patch('/:id', validate(updateSchema), asyncHandler(controller.update));
  router.delete('/:id', asyncHandler(controller.remove));

  return router;
}
