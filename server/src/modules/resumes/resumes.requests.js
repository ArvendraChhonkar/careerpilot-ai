import { z } from 'zod';

const uuid = z.string().uuid();

export const generateSchema = z.object({
  jobId: uuid,
  jobMatchId: uuid.optional(),
  templateId: uuid,
  options: z.object({
    maxProjects: z.coerce.number().int().min(1).max(10).default(3),
    preferredPageCount: z.coerce.number().int().min(1).max(3).default(1),
    includePublications: z.boolean().default(true),
    includeAchievements: z.boolean().default(true),
    includeCertifications: z.boolean().default(true),
    useAi: z.boolean().default(true),
    // Manual control over project selection.
    pinnedProjectIds: z.array(uuid).max(10).default([]),
    excludedProjectIds: z.array(uuid).max(20).default([]),
  }).strip().default({}),
}).strip();

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}).strip();

export const templateCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  // A raw .tex source, for a template that needs no assets.
  source: z.string().min(20).max(200_000),
}).strip();

export const templateUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
}).strip();

export const templateDuplicateSchema = z.object({
  name: z.string().trim().min(1).max(120),
}).strip();

// Multipart import carries the optional main file name as a text field.
export const templateImportSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  mainFile: z.string().trim().max(120).optional(),
}).strip();
