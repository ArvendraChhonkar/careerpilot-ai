import { Router } from 'express';
import multer from 'multer';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { HttpError } from '../../utils/http-errors.js';
import {
  generateSchema,
  listQuerySchema,
  templateCreateSchema,
  templateDuplicateSchema,
  templateImportSchema,
  templateUpdateSchema,
} from './resumes.requests.js';
import { createResumeController } from './resumes.controller.js';

// Upload limits for template import. The ZIP is parsed in memory, so the cap is
// the real defence against a large archive.
const MAX_TEMPLATE_BYTES = 2 * 1024 * 1024;

export function createResumeRouters({ authenticate, resumeService, templateManager, repository, compiler, limiter }) {
  const controller = createResumeController({ resumeService, templateManager, repository, compiler });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_TEMPLATE_BYTES, files: 1 } });

  // Multipart bodies bypass the JSON validator, so metadata is checked here.
  function validateMultipart(schema) {
    return (req, _res, next) => {
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return next(new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        }));
      }
      req.body = parsed.data;
      return next();
    };
  }

  function uploadErrors(error, _req, _res, next) {
    if (error?.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The template file is too large.'));
    }
    if (error?.code === 'LIMIT_UNEXPECTED_FILE') {
      return next(new HttpError(400, 'VALIDATION_ERROR', 'Upload one file in the "file" field.'));
    }
    return next(error);
  }

  const templates = Router();
  templates.use(authenticate);
  templates.get('/', asyncHandler(controller.listTemplates));
  templates.get('/:id', asyncHandler(controller.getTemplate));
  templates.post('/', validate(templateCreateSchema), asyncHandler(controller.createTemplate));
  templates.post('/import', upload.single('file'), uploadErrors, validateMultipart(templateImportSchema), asyncHandler(controller.importTemplate));
  templates.post('/:id/duplicate', validate(templateDuplicateSchema), asyncHandler(controller.duplicateTemplate));
  templates.patch('/:id', validate(templateUpdateSchema), asyncHandler(controller.updateTemplate));
  templates.delete('/:id', asyncHandler(controller.deleteTemplate));

  const resumes = Router();
  resumes.use(authenticate);
  // Literal paths first so they are not captured by '/:id' style routes.
  resumes.get('/compiler-status', asyncHandler(controller.compilerStatus));
  resumes.post('/generate', validate(generateSchema), asyncHandler(controller.generate));
  resumes.get('/generations', validate(listQuerySchema, 'query'), asyncHandler(controller.listGenerations));
  resumes.get('/generations/:id', asyncHandler(controller.getGeneration));
  resumes.get('/generations/:id/content', asyncHandler(controller.getContent));
  resumes.patch('/generations/:id/content', asyncHandler(controller.updateContent));
  resumes.post('/generations/:id/approve', asyncHandler(controller.approve));
  resumes.post('/generations/:id/regenerate', asyncHandler(controller.regenerate));
  resumes.post('/generations/:id/cancel', asyncHandler(controller.cancelGeneration));
  // Compilation is the expensive, security-sensitive action.
  resumes.post('/generations/:id/compile', limiter ?? ((_req, _res, next) => next()), asyncHandler(controller.compile));
  resumes.get('/:id/versions', asyncHandler(controller.listVersions));
  resumes.get('/versions/:id', asyncHandler(controller.getVersion));
  resumes.get('/versions/:id/download', asyncHandler(controller.downloadPdf));
  resumes.get('/versions/:id/latex', asyncHandler(controller.downloadLatex));

  return { templates, resumes };
}
