import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { createCollectionController } from '../shared/collection.controller.js';
import { createPublicationsRepository } from './publications.repository.js';
import { createPublicationSchema, updatePublicationSchema } from './publications.validation.js';

export function createPublicationsModule({ prisma }) {
  const repository = createPublicationsRepository({ prisma });
  const controller = createCollectionController({ repository });

  const router = (deps) => {
    const instance = Router();
    instance.use(deps.authenticate);
    instance.get('/', asyncHandler(controller.list));
    instance.post('/', validate(createPublicationSchema), asyncHandler(controller.create));
    instance.get('/:id', asyncHandler(controller.get));
    instance.patch('/:id', validate(updatePublicationSchema), asyncHandler(controller.update));
    instance.delete('/:id', asyncHandler(controller.remove));
    return instance;
  };

  return Object.freeze({ repository, router });
}
