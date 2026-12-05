import { z } from 'zod';
import { optionalText } from '../shared/validation-fields.js';

export const githubUsernameQuerySchema = z.object({
  username: z.string().trim().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, 'Enter a valid GitHub username'),
}).strip();

// Accepts either a username or a public repository URL such as
// https://github.com/owner/repo, plus the user's own confirmed claims.
export const importRepositorySchema = z.object({
  repository: z.string().trim().min(1).max(300),
  userRole: optionalText(160),
  contributions: optionalText(4000),
  createProject: z.boolean().optional(),
}).strip();

// Only these user-supplied fields are ever treated as evidence of the user's
// own contribution; everything else is imported, factual repo metadata.
export const confirmRepositorySchema = z.object({
  userRole: optionalText(160),
  contributions: optionalText(4000),
}).strip();

export function parseRepositoryReference(input) {
  const value = String(input ?? '').trim();
  const urlMatch = value.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i);
  if (urlMatch) return { owner: urlMatch[1], name: urlMatch[2] };

  const shortMatch = value.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  if (shortMatch) return { owner: shortMatch[1], name: shortMatch[2] };

  return null;
}
