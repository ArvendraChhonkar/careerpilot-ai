import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAccessTokenService } from '../../src/modules/auth/access-tokens.js';

const secret = 'test-only-secret-that-is-at-least-32-characters-long';
const baseOptions = { secret, issuer: 'test-issuer', audience: 'test-audience', ttlSeconds: 900 };

function decodePayload(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

test('issues an HS256 token with the required claims', async () => {
  const service = createAccessTokenService(baseOptions);
  const token = await service.issue({ userId: 'user-1' });

  const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
  assert.equal(header.alg, 'HS256');

  const payload = decodePayload(token);
  assert.equal(payload.sub, 'user-1');
  assert.equal(payload.iss, 'test-issuer');
  assert.equal(payload.aud, 'test-audience');
  assert.equal(typeof payload.jti, 'string');
  assert.ok(payload.jti.length > 0);
  assert.equal(payload.exp - payload.iat, 900);
  // No secrets or personal data beyond the identifier.
  assert.deepEqual(Object.keys(payload).sort(), ['aud', 'exp', 'iat', 'iss', 'jti', 'sub']);
});

test('verifies a token it issued', async () => {
  const service = createAccessTokenService(baseOptions);
  const token = await service.issue({ userId: 'user-1' });
  const payload = await service.verify(token);
  assert.equal(payload.sub, 'user-1');
});

test('rejects a token signed with a different secret', async () => {
  const issuer = createAccessTokenService(baseOptions);
  const other = createAccessTokenService({ ...baseOptions, secret: 'another-secret-that-is-also-32-characters-long' });
  const token = await issuer.issue({ userId: 'user-1' });

  await assert.rejects(() => other.verify(token));
});

test('rejects wrong issuer and wrong audience', async () => {
  const issuer = createAccessTokenService(baseOptions);
  const token = await issuer.issue({ userId: 'user-1' });

  const wrongIssuer = createAccessTokenService({ ...baseOptions, issuer: 'someone-else' });
  const wrongAudience = createAccessTokenService({ ...baseOptions, audience: 'other-client' });

  await assert.rejects(() => wrongIssuer.verify(token));
  await assert.rejects(() => wrongAudience.verify(token));
});

test('rejects malformed tokens', async () => {
  const service = createAccessTokenService(baseOptions);
  for (const token of ['', 'not-a-jwt', 'a.b.c', 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.']) {
    await assert.rejects(() => service.verify(token), `expected rejection for ${JSON.stringify(token)}`);
  }
});

test('rejects an expired token', async () => {
  const service = createAccessTokenService(baseOptions);
  const expired = await service.issue({ userId: 'user-1', now: Date.now() - 2 * 60 * 60 * 1000 });
  await assert.rejects(() => service.verify(expired));
});

test('refuses to initialise with a short secret', () => {
  assert.throws(() => createAccessTokenService({ ...baseOptions, secret: 'short' }), /at least 32/);
});
