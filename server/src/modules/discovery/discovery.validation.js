import { z } from 'zod';

const pagination = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional();

export const startupQuerySchema = z.object({
  ...pagination,
  search: z.string().trim().min(1).max(120).optional(),
  industry: z.string().trim().min(1).max(80).optional(),
  location: z.string().trim().min(1).max(80).optional(),
  fundingStage: z.string().trim().min(1).max(60).optional(),
  // Funding announcement window.
  fundedSince: isoDate,
  fundedUntil: isoDate,
  verificationStatus: z.enum(['PENDING', 'VERIFIED', 'NEEDS_REVIEW', 'REJECTED']).optional(),
}).strip();

export const jobQuerySchema = z.object({
  ...pagination,
  search: z.string().trim().min(1).max(120).optional(),
  company: z.string().trim().min(1).max(120).optional(),
  location: z.string().trim().min(1).max(120).optional(),
  country: z.string().trim().min(1).max(80).optional(),
  employmentType: z.enum(['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'RESEARCH', 'TEMPORARY', 'UNKNOWN']).optional(),
  workMode: z.enum(['REMOTE', 'HYBRID', 'ONSITE', 'UNKNOWN']).optional(),
  status: z.enum(['OPEN', 'STALE', 'CLOSED', 'UNKNOWN']).optional(),
  atsProvider: z.enum(['GREENHOUSE', 'LEVER', 'ASHBY', 'GENERIC', 'MANUAL']).optional(),
  publishedSince: isoDate,
  // Defaults to OPEN so a stale listing is never presented as current.
  includeNonOpen: z.coerce.boolean().default(false),
  startupId: z.string().uuid().optional(),
}).strip();

export const fundingQuerySchema = z.object({
  ...pagination,
  startupId: z.string().uuid().optional(),
  roundType: z.string().trim().min(1).max(60).optional(),
  minAmount: z.coerce.number().min(0).optional(),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()).optional(),
  fundedSince: isoDate,
  fundedUntil: isoDate,
  verificationStatus: z.enum(['PENDING', 'VERIFIED', 'NEEDS_REVIEW', 'REJECTED']).optional(),
}).strip();

export const savedJobBodySchema = z.object({
  status: z.enum(['INTERESTED', 'IGNORED']).optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
}).strip();

export const savedJobQuerySchema = z.object({
  ...pagination,
  status: z.enum(['INTERESTED', 'IGNORED']).optional(),
}).strip();

export const savedJobUpdateSchema = z.object({
  status: z.enum(['INTERESTED', 'IGNORED']).optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
}).strip();

// Manual startup entry, admin-only. No field defaults to a guessed value.
export const manualStartupSchema = z.object({
  name: z.string().trim().min(1).max(200),
  website: z.string().trim().url().max(500).refine((value) => /^https?:\/\//i.test(value), 'must use http or https').optional(),
  description: z.string().trim().max(4000).optional(),
  industry: z.string().trim().max(120).optional(),
  headquarters: z.string().trim().max(200).optional(),
  country: z.string().trim().max(80).optional(),
  careersUrl: z.string().trim().url().max(500).refine((value) => /^https?:\/\//i.test(value), 'must use http or https').optional(),
}).strip();

// Discovery run filters and listing.
export const discoveryFiltersSchema = z.object({
  fundingWindowDays: z.coerce.number().int().min(1).max(365).default(90),
  locations: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  domains: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  includeInternships: z.boolean().default(true),
  sources: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  syncJobs: z.boolean().default(true),
  maxStartups: z.coerce.number().int().min(1).max(200).default(25),
}).strip();

export const runListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}).strip();

// Converts YYYY-MM-DD to an inclusive UTC range. Explicit bounds avoid the
// timezone drift that comes from passing bare dates to a timestamp column.
export function toDateRange({ since, until }) {
  const range = {};
  if (since) range.gte = new Date(`${since}T00:00:00.000Z`);
  if (until) range.lte = new Date(`${until}T23:59:59.999Z`);
  return Object.keys(range).length > 0 ? range : undefined;
}
