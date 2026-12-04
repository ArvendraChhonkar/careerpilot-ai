import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import {
  generateRefreshToken,
  hashRefreshToken,
  generateFamilyId,
  refreshTokenExpiry,
} from '../../src/modules/auth/refresh-tokens.js';

const BASE64URL = /^[A-Za-z0-9_-]+$/;

test('generates a base64url token with at least 256 bits of entropy', () => {
  const token = generateRefreshToken();
  assert.match(token, BASE64URL);
  // 32 random bytes -> exactly 43 base64url characters.
  assert.equal(Buffer.from(token, 'base64url').length, 32);
});

test('generated tokens are unique', () => {
  const tokens = new Set(Array.from({ length: 500 }, () => generateRefreshToken()));
  assert.equal(tokens.size, 500);
});

test('hashing is deterministic SHA-256 hex and reveals no token material', () => {
  const token = generateRefreshToken();
  const hash = hashRefreshToken(token);

  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, createHash('sha256').update(token, 'utf8').digest('hex'));
  assert.equal(hash, hashRefreshToken(token));
  assert.ok(!hash.includes(token));
  assert.notEqual(hash, hashRefreshToken(generateRefreshToken()));
});

test('family identifiers are UUIDs and unique', () => {
  const ids = Array.from({ length: 100 }, () => generateFamilyId());
  assert.equal(new Set(ids).size, 100);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test('expiry is exactly the configured number of days ahead of the reference time', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  const expiry = refreshTokenExpiry({ ttlDays: 30, now });

  assert.equal(expiry.toISOString(), '2026-01-31T00:00:00.000Z');
  assert.equal(expiry.getTime() - now.getTime(), 30 * 24 * 60 * 60 * 1000);
});
