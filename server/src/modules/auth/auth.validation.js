import { z } from 'zod';

// Recipients of this schema see an unknown server-managed field (role, id,
// passwordHash, ...) removed rather than an error, and the service never reads
// it. Object-level validation therefore cannot escalate privileges.
const password = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password must be at most 128 characters');

// Never trimmed or lowercased: passwords are opaque bytes to the server.
// Trim/lowercase happen before the format check so surrounding whitespace in a
// pasted address does not produce a confusing validation failure.
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email must be at most 254 characters')
  .pipe(z.email('A valid email address is required'));

export const registerSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required').max(80, 'Display name must be at most 80 characters'),
  email,
  password,
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(128),
});

export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}
