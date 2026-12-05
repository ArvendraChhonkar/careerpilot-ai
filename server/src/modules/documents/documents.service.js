import { HttpError } from '../../utils/http-errors.js';
import { resolveUploadPolicy, safeOriginalName, MAX_UPLOAD_BYTES } from './upload-policy.js';
import { extractDocumentText } from './extraction.js';

export function createDocumentsService({ repository, storage, extractor = extractDocumentText, logger }) {
  return Object.freeze({
    async list(userId, where) {
      return repository.list(userId, where);
    },

    async get(userId, id) {
      const document = await repository.findById(userId, id);
      if (!document) throw new HttpError(404, 'NOT_FOUND', 'Document not found.');
      return document;
    },

    // Upload writes the blob first, then the row. If the row insert fails the
    // blob is removed so storage never accumulates orphans.
    async upload(userId, { file, kind }) {
      if (!file) throw new HttpError(400, 'VALIDATION_ERROR', 'A document file is required.');

      const { policy, error } = resolveUploadPolicy({
        originalName: file.originalname,
        mimeType: file.mimetype,
        buffer: file.buffer,
      });
      if (error) throw new HttpError(400, 'INVALID_DOCUMENT', error);

      const { storageKey } = await storage.upload(file.buffer, { extension: policy.extension });

      let created;
      try {
        created = await repository.create(userId, {
          kind,
          originalName: safeOriginalName(file.originalname),
          storageKey,
          mimeType: policy.mimeTypes[0],
          sizeBytes: file.buffer.length,
          status: 'PROCESSING',
        });
      } catch (insertError) {
        await storage.delete(storageKey).catch(() => {});
        throw insertError;
      }

      // Extraction runs inline: a 10 MB document is bounded, and Phase 3 has no
      // workers. A failure is recorded on the document, never thrown at the user.
      const result = await extractor({
        originalName: created.originalName,
        mimeType: created.mimeType,
        buffer: file.buffer,
      });
      logger?.info({ documentId: created.id, status: result.status }, 'Document extraction finished');

      return repository.markExtraction(created.id, {
        status: result.status,
        extractedText: result.text,
        extractionError: result.error,
      });
    },

    async getDownload(userId, id) {
      const document = await repository.findForAccess(userId, id);
      if (!document) throw new HttpError(404, 'NOT_FOUND', 'Document not found.');
      const buffer = await storage.download(document.storageKey);
      return { document, buffer };
    },

    async remove(userId, id) {
      const removed = await repository.remove(userId, id);
      if (!removed) throw new HttpError(404, 'NOT_FOUND', 'Document not found.');
      // The database row is authoritative; a storage failure must not resurrect
      // the document, so the error is logged and the delete still succeeds.
      await storage.delete(removed.storageKey).catch((error) => {
        logger?.warn({ documentId: id, errorName: error?.name }, 'Stored document file could not be deleted');
      });
    },

    maxUploadBytes: MAX_UPLOAD_BYTES,
  });
}
