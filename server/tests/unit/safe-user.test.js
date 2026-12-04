import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toSafeUser } from '../../src/utils/safe-user.js';

const createdAt = new Date('2026-01-01T00:00:00.000Z');
const lastLoginAt = new Date('2026-02-01T12:30:00.000Z');

test('returns only public account fields', () => {
  const user = {
    id: 'a3e4d5c6-0000-4000-8000-000000000001',
    email: 'alex@example.com',
    displayName: 'Alex Example',
    role: 'USER',
    createdAt,
    lastLoginAt,
    passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA',
    refreshTokens: [{ tokenHash: 'secret-digest' }],
    internalNotes: 'server only',
  };

  const safe = toSafeUser(user);

  assert.deepEqual(safe, {
    id: user.id,
    displayName: 'Alex Example',
    email: 'alex@example.com',
    role: 'USER',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastLoginAt: '2026-02-01T12:30:00.000Z',
  });
  assert.equal('passwordHash' in safe, false);
  assert.equal('refreshTokens' in safe, false);
  assert.equal('internalNotes' in safe, false);
  assert.doesNotMatch(JSON.stringify(safe), /argon2|tokenHash/);
});

test('serialises a null last login without inventing a value', () => {
  const safe = toSafeUser({ id: 'x', email: 'a@b.test', displayName: 'A', role: 'USER', createdAt, lastLoginAt: null });
  assert.equal(safe.lastLoginAt, null);
});

test('returns null for a missing user', () => {
  assert.equal(toSafeUser(null), null);
});
