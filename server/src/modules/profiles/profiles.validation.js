import { z } from 'zod';
import { optionalText, optionalUrlField } from '../shared/validation-fields.js';

// PUT replaces the profile's editable fields. Every field is optional so a
// client can send only what it has, but nothing server-owned is accepted.
export const upsertProfileSchema = z.object({
  headline: optionalText(160),
  bio: optionalText(4000),
  phone: optionalText(40),
  location: optionalText(120),
  portfolioUrl: optionalUrlField,
  githubUrl: optionalUrlField,
  linkedinUrl: optionalUrlField,
  websiteUrl: optionalUrlField,
}).strip();
