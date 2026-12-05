import { documentMetadataSchema, documentListQuerySchema } from './documents.validation.js';
import { HttpError } from '../../utils/http-errors.js';

// Content-Disposition needs a safely-encoded filename; quotes and newlines in a
// user-supplied name must never reach the header.
function contentDisposition(filename) {
  const fallback = filename.replace(/[^\w.\-]/g, '_') || 'document';
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function createDocumentsController({ service }) {
  return Object.freeze({
    list: async (req, res) => {
      const query = documentListQuerySchema.parse(req.query);
      const data = await service.list(req.user.id, query.kind ? { kind: query.kind } : {});
      res.status(200).json({ success: true, data });
    },

    get: async (req, res) => {
      res.status(200).json({ success: true, data: await service.get(req.user.id, req.params.id) });
    },

    upload: async (req, res) => {
      // Multipart bodies bypass the JSON validator, so the metadata is checked
      // here and turned into the project's standard validation envelope.
      const parsed = documentMetadataSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }
      const document = await service.upload(req.user.id, { file: req.file, kind: parsed.data.kind });
      res.status(201).json({ success: true, data: document });
    },

    download: async (req, res) => {
      const { document, buffer } = await service.getDownload(req.user.id, req.params.id);
      res.setHeader('Content-Type', document.mimeType);
      res.setHeader('Content-Length', buffer.length);
      res.setHeader('Content-Disposition', contentDisposition(document.originalName));
      // Authenticated content must not be cached by shared proxies.
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).end(buffer);
    },

    remove: async (req, res) => {
      await service.remove(req.user.id, req.params.id);
      res.status(204).end();
    },
  });
}

// Translate multer's own error types into the project's envelope instead of a 500.
export function documentUploadErrorHandler(error, _req, _res, next) {
  if (error?.code === 'LIMIT_FILE_SIZE') {
    return next(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The uploaded file is too large.'));
  }
  if (error?.code === 'LIMIT_UNEXPECTED_FILE') {
    return next(new HttpError(400, 'INVALID_DOCUMENT', 'Upload one file in the "file" field.'));
  }
  return next(error);
}
