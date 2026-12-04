import { randomBytes, createHash, randomUUID } from 'node:crypto';

// 32 bytes = 256 bits of entropy, encoded as 43 base64url characters.
const REFRESH_TOKEN_BYTES = 32;

export function generateRefreshToken() {
  return randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

export function hashRefreshToken(rawToken) {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateFamilyId() {
  return randomUUID();
}

export function refreshTokenExpiry({ ttlDays, now = new Date() }) {
  return new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
}
