// Shared vocabulary for every ATS adapter. Each adapter maps its own payload
// into this shape, so nothing downstream knows which provider produced a job.
import { z } from 'zod';

export const employmentTypes = ['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'RESEARCH', 'TEMPORARY', 'UNKNOWN'];
export const jobWorkModes = ['REMOTE', 'HYBRID', 'ONSITE', 'UNKNOWN'];

// Raw text is kept for storage and search; the HTML is stored separately so a
// client can render a sanitized description without re-parsing.
export const normalizedJobSchema = z.object({
  externalId: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(300),
  department: z.string().trim().max(200).nullable().default(null),
  location: z.string().trim().max(300).nullable().default(null),
  country: z.string().trim().max(80).nullable().default(null),
  employmentType: z.enum(employmentTypes).default('UNKNOWN'),
  workMode: z.enum(jobWorkModes).default('UNKNOWN'),
  description: z.string().max(200_000).nullable().default(null),
  descriptionHtml: z.string().max(400_000).nullable().default(null),
  requirements: z.array(z.string().max(500)).max(100).default([]),
  responsibilities: z.array(z.string().max(500)).max(100).default([]),
  applicationUrl: z.string().max(1000).nullable().default(null),
  sourceUrl: z.string().max(1000),
  publishedAt: z.coerce.date().nullable().default(null),
  atsProvider: z.enum(['GREENHOUSE', 'LEVER', 'ASHBY', 'GENERIC']),
  // Whether the provider itself said the posting is public; anything else is
  // excluded rather than guessed at.
  isListed: z.boolean().default(true),
});

// Classifies a title when the provider gives no explicit type. Conservative:
// an unclear title stays UNKNOWN rather than being assumed full-time.
export function inferEmploymentType(title, explicit) {
  const text = String(title ?? '').toLowerCase();
  if (/\bintern(ship)?\b|\bco-?op\b|\btrainee\b/.test(text)) return 'INTERNSHIP';
  if (/\bresearch\b|\bscientist\b|\bpostdoc(toral)?\b/.test(text)) return 'RESEARCH';
  if (/\bpart[- ]time\b/.test(text)) return 'PART_TIME';
  if (/\bcontract\b|\bcontractor\b|\bfreelance\b/.test(text)) return 'CONTRACT';
  if (/\btemporary\b|\bseasonal\b/.test(text)) return 'TEMPORARY';
  if (explicit) {
    const value = String(explicit).toLowerCase();
    if (/intern/.test(value)) return 'INTERNSHIP';
    if (/part/.test(value)) return 'PART_TIME';
    if (/contract|freelance/.test(value)) return 'CONTRACT';
    if (/temp/.test(value)) return 'TEMPORARY';
    if (/research/.test(value)) return 'RESEARCH';
    if (/full/.test(value)) return 'FULL_TIME';
  }
  return 'UNKNOWN';
}

// Derives the work mode from location/workplace text when the provider does not
// state it. "Hybrid" is checked before "remote" because postings often say both.
export function inferWorkMode(text, explicit) {
  const value = String(explicit ?? '').toLowerCase();
  if (value) {
    if (/hybrid/.test(value)) return 'HYBRID';
    if (/remote/.test(value)) return 'REMOTE';
    if (/on[- ]?site|in[- ]office|office/.test(value)) return 'ONSITE';
  }
  const location = String(text ?? '').toLowerCase();
  if (/hybrid/.test(location)) return 'HYBRID';
  if (/remote|anywhere|distributed|work from home/.test(location)) return 'REMOTE';
  if (location.trim()) return 'ONSITE';
  return 'UNKNOWN';
}

// Best-effort country from a location string. Only used for filtering, so an
// unknown value stays null rather than being forced.
export function inferCountry(location) {
  const text = String(location ?? '');
  const map = [
    [/india|bengaluru|bangalore|mumbai|delhi|gurgaon|gurugram|noida|hyderabad|pune|chennai|kolkata|ahmedabad|jaipur/i, 'India'],
    [/united states|usa|u\.s\.|new york|san francisco|seattle|boston|austin|chicago|los angeles|denver/i, 'United States'],
    [/united kingdom|uk|london|manchester|edinburgh/i, 'United Kingdom'],
    [/canada|toronto|vancouver|montreal/i, 'Canada'],
    [/germany|berlin|munich|hamburg/i, 'Germany'],
    [/singapore/i, 'Singapore'],
    [/australia|sydney|melbourne/i, 'Australia'],
  ];
  for (const [pattern, country] of map) if (pattern.test(text)) return country;
  return null;
}

// Converts provider HTML into plain text without executing or trusting it.
export function stripHtml(html) {
  return String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    // Trim spaces around line breaks so block tags do not leave indentation.
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Removes active content from stored HTML. It is stored for display, so the
// most dangerous constructs are stripped at write time as well as on read.
export function sanitizeHtml(html) {
  return String(html ?? '')
    .replace(/<(script|style|iframe|object|embed|form|link|meta)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|form|link|meta)[^>]*\/?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '');
}

// Parses a provider date, tolerating epoch milliseconds, ISO strings and nulls.
export function parseProviderDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
