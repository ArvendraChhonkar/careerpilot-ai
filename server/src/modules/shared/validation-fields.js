import { z } from 'zod';

// Shared field pieces so every knowledge-base module validates dates and URLs
// the same way.

// Dates are accepted as ISO date (YYYY-MM-DD) or full timestamps and stored as
// `@db.Date`. A future date is only meaningful for planned end dates, so the
// bound is enforced per-schema rather than globally.
export const dateField = z.coerce.date({ message: 'must be a valid date' });

export const optionalDateField = dateField.nullable().optional();

// Zod's URL parser accepts any scheme, including `javascript:` and `data:`,
// which would be dangerous if rendered as a link. Only http(s) is allowed.
export const urlField = z
  .string()
  .trim()
  .max(500, 'URL must be at most 500 characters')
  .pipe(z.url('must be a valid URL'))
  .refine((value) => /^https?:\/\//i.test(value), { message: 'must use http or https' });

export const optionalUrlField = urlField.nullable().optional();

export const optionalText = (max) => z.string().trim().max(max).nullable().optional();

export const requiredText = (max) => z.string().trim().min(1).max(max);

// Accepts an array of trimmed, non-empty strings; de-duplicates while keeping
// the caller's order so the user's own ordering survives a round trip.
export const stringList = (maxItemLength, maxItems = 50) => z
  .array(z.string().trim().min(1).max(maxItemLength))
  .max(maxItems)
  .transform((values) => [...new Set(values)])
  .optional();

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
