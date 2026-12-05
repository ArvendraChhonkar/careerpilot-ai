import { Router } from 'express';
import multer from 'multer';
import { asyncHandler } from '../../utils/async-handler.js';
import { createDocumentsRepository } from './documents.repository.js';
import { createDocumentsService } from './documents.service.js';
import { createDocumentsController, documentUploadErrorHandler } from './documents.controller.js';
import { MAX_UPLOAD_BYTES } from './upload-policy.js';

export function createDocumentsModule({ prisma, storage, logger }) {
  const repository = createDocumentsRepository({ prisma });
  const service = createDocumentsService({ repository, storage, logger });
  const controller = createDocumentsController({ service });

  // Memory storage: the buffer is validated and written through the storage
  // provider, so nothing is ever written to disk before the checks pass.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  const router = (deps) => {
    const instance = Router();
    instance.use(deps.authenticate);
    instance.get('/', asyncHandler(controller.list));
    instance.post(
      '/',
      deps.uploadLimiter ?? ((_req, _res, next) => next()),
      upload.single('file'),
      documentUploadErrorHandler,
      asyncHandler(controller.upload),
    );
    instance.get('/:id', asyncHandler(controller.get));
    instance.get('/:id/download', asyncHandler(controller.download));
    instance.delete('/:id', asyncHandler(controller.remove));
    return instance;
  };

  return Object.freeze({ repository, service, router });
}
