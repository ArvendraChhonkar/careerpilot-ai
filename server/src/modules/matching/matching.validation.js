import { z } from 'zod';
import { ALGORITHM_VERSION } from './scoring/scoring.config.js';

// Request validation for matching runs and result queries.
export const matchingFiltersSchema = z.object({
  locations: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  employmentTypes: z.array(z.enum(['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'RESEARCH', 'TEMPORARY', 'UNKNOWN'])).max(10).optional(),
  domains: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  // Stale jobs are excluded unless the user explicitly opts in.
  includeStale: z.boolean().default(false),
  startupId: z.string().uuid().optional(),
}).strip();

export const matchingOptionsSchema = z.object({
  minMatchScore: z.coerce.number().int().min(0).max(100).default(0),
  maxJobs: z.coerce.number().int().min(1).max(200).default(50),
  generateExplanations: z.boolean().default(true),
  useRag: z.boolean().default(true),
  // Explanations are the expensive part; cap how many are generated.
  maxExplanations: z.coerce.number().int().min(0).max(20).default(5),
}).strip();

export const createRunSchema = z.object({
  filters: matchingFiltersSchema.default({}),
  options: matchingOptionsSchema.default({}),
}).strip();

export const runListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}).strip();

export const matchQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  band: z.enum(['EXCELLENT', 'STRONG', 'MODERATE', 'WEAK', 'UNSUITABLE']).optional(),
  eligibility: z.enum(['ELIGIBLE', 'POTENTIAL_ISSUE', 'NOT_ELIGIBLE', 'UNKNOWN']).optional(),
  feedback: z.enum(['INTERESTED', 'DISMISSED', 'VIEWED']).optional(),
  employmentType: z.enum(['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'RESEARCH', 'TEMPORARY', 'UNKNOWN']).optional(),
  location: z.string().trim().min(1).max(120).optional(),
  startupId: z.string().uuid().optional(),
  sort: z.enum(['score', 'publishedAt']).default('score'),
  runId: z.string().uuid().optional(),
}).strip();

export const feedbackSchema = z.object({
  feedback: z.enum(['INTERESTED', 'DISMISSED', 'VIEWED']),
}).strip();

export const algorithmVersion = ALGORITHM_VERSION;
