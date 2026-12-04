import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, verifyPassword, simulatePasswordVerification } from '../../src/modules/auth/password.js';

test('passwords are hashed with Argon2id and are not stored in plaintext', async () => {
  const password = 'a-long-password-12';
  const hash = await hashPassword(password);

  assert.ok(hash.startsWith('$argon2id$'), 'hash identifies the argon2id variant');
  assert.notEqual(hash, password);
  assert.ok(!hash.includes(password));
});

test('the same password produces a different hash each time (salted)', async () => {
  const password = 'a-long-password-12';
  const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)]);
  assert.notEqual(first, second);
});

test('correct password verifies and incorrect password does not', async () => {
  const hash = await hashPassword('a-long-password-12');

  assert.equal(await verifyPassword(hash, 'a-long-password-12'), true);
  assert.equal(await verifyPassword(hash, 'a-long-password-13'), false);
  assert.equal(await verifyPassword(hash, ''), false);
});

test('a malformed stored hash reads as a failed verification, not a crash', async () => {
  assert.equal(await verifyPassword('not-a-real-hash', 'a-long-password-12'), false);
});

test('timing equalizer completes without throwing', async () => {
  await assert.doesNotReject(() => simulatePasswordVerification('a-long-password-12'));
});
