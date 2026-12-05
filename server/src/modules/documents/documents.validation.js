import { z } from 'zod';

export const documentKinds = ['RESUME', 'PROJECT_DOCUMENTATION', 'CERTIFICATE', 'RESEARCH', 'OTHER'];

// Multipart forms carry strings, so `kind` is validated separately from the
// file itself (which is checked by the upload policy).
export const documentMetadataSchema = z.object({
  kind: z.enum(documentKinds).default('OTHER'),
  title: z.string().trim().max(200).optional(),
}).strip();

export const documentListQuerySchema = z.object({
  kind: z.enum(documentKinds).optional(),
}).strip();
