import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { buildTestApp, buildTestConfig, ALLOWED_ORIGIN } from './helpers/test-app.js';

const VALID_USER = {
  displayName: 'Alex Example',
  email: 'alex@example.com',
  password: 'a-long-password-12',
};

function cookieFrom(response) {
  const setCookie = response.headers['set-cookie'] ?? [];
  const raw = setCookie.find((value) => value.startsWith('careerpilot_refresh='));
  return raw ? raw.split(';')[0] : undefined;
}

function parseSetCookie(response) {
  const raw = (response.headers['set-cookie'] ?? []).find((value) => value.startsWith('careerpilot_refresh='));
  if (!raw) return null;
  const [pair, ...attributes] = raw.split(';').map((part) => part.trim());
  const attrs = Object.fromEntries(attributes.map((attr) => {
    const [name, value = true] = attr.split('=');
    return [name.toLowerCase(), value];
  }));
  return { value: pair.slice(pair.indexOf('=') + 1), attrs, raw };
}

test('registers a user and always assigns the USER role', async () => {
  const { app, prisma } = buildTestApp();

  const response = await request(app).post('/api/auth/register').send({
    ...VALID_USER,
    email: '  Alex@Example.COM  ',
    // Attempted privilege escalation via the payload:
    role: 'ADMIN',
    id: 'forged-id',
    passwordHash: 'forged-hash',
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.user.email, 'alex@example.com', 'email is normalised');
  assert.equal(response.body.data.user.displayName, 'Alex Example', 'display name is trimmed');
  assert.equal(response.body.data.user.role, 'USER', 'role is server-assigned');
  assert.equal(response.body.data.user.id !== 'forged-id', true);
  assert.equal(response.body.data.expiresIn, 900);
  assert.equal(typeof response.body.data.accessToken, 'string');

  const stored = [...prisma._users.values()][0];
  assert.equal(stored.role, 'USER');
  assert.notEqual(stored.passwordHash, 'forged-hash');
  assert.match(stored.passwordHash, /^\$argon2id\$/);
  assert.equal('password' in stored, false);

  assert.doesNotMatch(JSON.stringify(response.body), /argon2|forged-hash|forged-id/);
});

test('registration response never includes the password hash', async () => {
  const { app } = buildTestApp();
  const response = await request(app).post('/api/auth/register').send(VALID_USER);
  assert.equal(response.status, 201);
  assert.equal('passwordHash' in response.body.data.user, false);
});

test('duplicate registration returns a controlled conflict', async () => {
  const { app } = buildTestApp();
  await request(app).post('/api/auth/register').send(VALID_USER).expect(201);

  const duplicate = await request(app).post('/api/auth/register').send({ ...VALID_USER, email: 'ALEX@example.com' });

  assert.equal(duplicate.status, 409);
  assert.deepEqual(duplicate.body, {
    success: false,
    error: { code: 'EMAIL_ALREADY_REGISTERED', message: 'An account with that email already exists.' },
  });
  assert.doesNotMatch(JSON.stringify(duplicate.body), /prisma|P2002|constraint/i);
});

test('registration rejects invalid input with a safe 400 response', async () => {
  const { app } = buildTestApp();

  const cases = [
    { field: 'email', body: { ...VALID_USER, email: 'not-an-email' } },
    { field: 'password', body: { ...VALID_USER, password: 'short' } },
    { field: 'password', body: { ...VALID_USER, password: 'x'.repeat(129) } },
    { field: 'displayName', body: { ...VALID_USER, displayName: '   ' } },
    { field: 'displayName', body: { ...VALID_USER, displayName: 'x'.repeat(81) } },
  ];

  for (const { field, body } of cases) {
    const response = await request(app).post('/api/auth/register').send(body);
    assert.equal(response.status, 400, `expected 400 for ${field}`);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.ok(response.body.error.details.some((detail) => detail.path === field), `expected ${field} to be reported`);
  }
});

test('register and login set a hardened refresh cookie', async () => {
  const { app } = buildTestApp();

  for (const flow of ['register', 'login']) {
    if (flow === 'login') await request(app).post('/api/auth/register').send(VALID_USER);
    const response = await request(app)
      .post(flow === 'register' ? '/api/auth/register' : '/api/auth/login')
      .send(VALID_USER);

    const cookie = parseSetCookie(response);
    assert.ok(cookie, `${flow} must set the refresh cookie`);
    assert.equal(cookie.attrs.httponly, true, `${flow}: HttpOnly`);
    assert.equal(cookie.attrs.path, '/api/auth', `${flow}: path scoped to auth`);
    assert.equal(cookie.attrs.samesite, 'Lax', `${flow}: SameSite=Lax`);
    assert.ok(cookie.attrs.expires, `${flow}: has an expiry`);
    assert.equal(response.body.data.refreshToken, undefined, `${flow}: raw token never in JSON`);
  }
});

test('production cookies are marked Secure', async () => {
  const { app } = buildTestApp({ config: buildTestConfig({ nodeEnv: 'production' }) });
  const response = await request(app).post('/api/auth/register').send(VALID_USER).set('Origin', ALLOWED_ORIGIN);

  const cookie = parseSetCookie(response);
  assert.equal(cookie.attrs.secure, true);
});

test('login succeeds and updates lastLoginAt', async () => {
  const { app } = buildTestApp();
  await request(app).post('/api/auth/register').send(VALID_USER).expect(201);

  const response = await request(app).post('/api/auth/login').send({ email: 'ALEX@example.com', password: VALID_USER.password });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.email, 'alex@example.com');
  assert.equal(typeof response.body.data.accessToken, 'string');
  assert.notEqual(response.body.data.user.lastLoginAt, null);
  assert.ok(parseSetCookie(response));
});

test('login returns the same generic error for unknown email and wrong password', async () => {
  const { app } = buildTestApp();
  await request(app).post('/api/auth/register').send(VALID_USER).expect(201);

  const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: VALID_USER.password });
  const wrong = await request(app).post('/api/auth/login').send({ email: VALID_USER.email, password: 'the-wrong-password' });

  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(unknown.body, wrong.body, 'responses must be indistinguishable');
  assert.deepEqual(unknown.body, {
    success: false,
    error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
  });
});

test('/api/users/me rejects missing, malformed and invalid tokens', async () => {
  const { app } = buildTestApp();

  const none = await request(app).get('/api/users/me');
  const malformed = await request(app).get('/api/users/me').set('Authorization', 'Bearer not-a-jwt');
  const wrongScheme = await request(app).get('/api/users/me').set('Authorization', 'Token abc.def.ghi');
  const tampered = await request(app)
    .get('/api/users/me')
    .set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.invalid-signature');

  for (const response of [none, malformed, wrongScheme, tampered]) {
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, {
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'A valid access token is required.' },
    });
  }
});

test('/api/users/me rejects an expired access token', async () => {
  const { app } = buildTestApp();
  const register = await request(app).post('/api/auth/register').send(VALID_USER);

  // A token minted outside the service with a past expiry still fails verification.
  const { createAccessTokenService } = await import('../../src/modules/auth/access-tokens.js');
  const { TEST_SECRET } = await import('./helpers/test-app.js');
  const service = createAccessTokenService({
    secret: TEST_SECRET,
    issuer: 'careerpilot-api',
    audience: 'careerpilot-client',
    ttlSeconds: 900,
  });
  const expired = await service.issue({ userId: register.body.data.user.id, now: Date.now() - 3_600_000 });

  const response = await request(app).get('/api/users/me').set('Authorization', `Bearer ${expired}`);
  assert.equal(response.status, 401);
});

test('/api/users/me returns only the authenticated account', async () => {
  const { app } = buildTestApp();

  const alice = await request(app).post('/api/auth/register').send({ ...VALID_USER, email: 'alice@example.com', displayName: 'Alice' });
  const bob = await request(app).post('/api/auth/register').send({ ...VALID_USER, email: 'bob@example.com', displayName: 'Bob' });

  const aliceMe = await request(app).get('/api/users/me').set('Authorization', `Bearer ${alice.body.data.accessToken}`);
  const bobMe = await request(app).get('/api/users/me').set('Authorization', `Bearer ${bob.body.data.accessToken}`);

  assert.equal(aliceMe.status, 200);
  assert.equal(bobMe.status, 200);
  assert.equal(aliceMe.body.data.email, 'alice@example.com');
  assert.equal(bobMe.body.data.email, 'bob@example.com');
  assert.notEqual(aliceMe.body.data.id, bobMe.body.data.id);
  assert.deepEqual(Object.keys(aliceMe.body.data).sort(), ['createdAt', 'displayName', 'email', 'id', 'lastLoginAt', 'role']);
});

test('/api/users/me ignores an attacker-supplied user id in the query string', async () => {
  const { app } = buildTestApp();
  const alice = await request(app).post('/api/auth/register').send({ ...VALID_USER, email: 'alice@example.com' });
  const bob = await request(app).post('/api/auth/register').send({ ...VALID_USER, email: 'bob@example.com' });

  const response = await request(app)
    .get(`/api/users/me?userId=${bob.body.data.user.id}&id=${bob.body.data.user.id}`)
    .set('Authorization', `Bearer ${alice.body.data.accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.email, 'alice@example.com', 'identity comes from the token only');
});

test('refresh rotates the cookie and invalidates the previous token', async () => {
  const { app, prisma } = buildTestApp();
  const register = await request(app).post('/api/auth/register').send(VALID_USER);
  const firstCookie = cookieFrom(register);

  const refreshed = await request(app)
    .post('/api/auth/refresh')
    .set('Cookie', firstCookie)
    .set('Origin', ALLOWED_ORIGIN);

  assert.equal(refreshed.status, 200);
  assert.equal(typeof refreshed.body.data.accessToken, 'string');
  assert.equal(refreshed.body.data.refreshToken, undefined);

  const secondCookie = cookieFrom(refreshed);
  assert.ok(secondCookie && secondCookie !== firstCookie, 'a new refresh cookie is issued');

  const rows = prisma._refreshTokenRows();
  assert.equal(rows.length, 2, 'successor row created');
  assert.equal(rows.filter((row) => row.consumedAt).length, 1, 'original consumed');
  assert.equal(new Set(rows.map((row) => row.familyId)).size, 1, 'same family');
});

test('refreshing with the old cookie again revokes the whole family', async () => {
  const { app, prisma } = buildTestApp();
  const register = await request(app).post('/api/auth/register').send(VALID_USER);
  const firstCookie = cookieFrom(register);
  const refreshed = await request(app).post('/api/auth/refresh').set('Cookie', firstCookie).set('Origin', ALLOWED_ORIGIN);
  const secondCookie = cookieFrom(refreshed);

  // Replay the consumed token.
  const replay = await request(app).post('/api/auth/refresh').set('Cookie', firstCookie).set('Origin', ALLOWED_ORIGIN);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error.code, 'INVALID_REFRESH_TOKEN');
  assert.match(replay.headers['set-cookie'][0], /careerpilot_refresh=;/);

  const rows = prisma._refreshTokenRows();
  assert.equal(rows.every((row) => row.revokedAt), true, 'every token in the family is revoked');

  // The legitimate successor no longer works either; the user must log in.
  const afterRevocation = await request(app).post('/api/auth/refresh').set('Cookie', secondCookie).set('Origin', ALLOWED_ORIGIN);
  assert.equal(afterRevocation.status, 401);
});

test('refresh rejects a missing cookie', async () => {
  const { app } = buildTestApp();
  const response = await request(app).post('/api/auth/refresh').set('Origin', ALLOWED_ORIGIN);

  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'INVALID_REFRESH_TOKEN');
});

test('refresh rejects unknown, expired and revoked tokens', async () => {
  const { app, prisma } = buildTestApp();
  const register = await request(app).post('/api/auth/register').send(VALID_USER);
  const cookie = cookieFrom(register);

  const unknown = await request(app).post('/api/auth/refresh').set('Cookie', 'careerpilot_refresh=not-a-real-token').set('Origin', ALLOWED_ORIGIN);
  assert.equal(unknown.status, 401);

  // Expire the family, then present its (still unconsumed) token.
  for (const row of prisma._refreshTokens.values()) row.expiresAt = new Date(Date.now() - 1000);
  const expired = await request(app).post('/api/auth/refresh').set('Cookie', cookie).set('Origin', ALLOWED_ORIGIN);
  assert.equal(expired.status, 401);

  const fresh = await request(app).post('/api/auth/login').send(VALID_USER);
  const freshCookie = cookieFrom(fresh);
  for (const row of prisma._refreshTokens.values()) row.revokedAt = new Date();
  const revoked = await request(app).post('/api/auth/refresh').set('Cookie', freshCookie).set('Origin', ALLOWED_ORIGIN);
  assert.equal(revoked.status, 401);
});

test('logout revokes the family and clears the cookie', async () => {
  const { app, prisma } = buildTestApp();
  const register = await request(app).post('/api/auth/register').send(VALID_USER);
  const cookie = cookieFrom(register);

  const response = await request(app).post('/api/auth/logout').set('Cookie', cookie).set('Origin', ALLOWED_ORIGIN);

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { success: true, data: { status: 'logged_out' } });
  assert.match(response.headers['set-cookie'][0], /^careerpilot_refresh=;/);
  assert.match(response.headers['set-cookie'][0], /Path=\/api\/auth/);
  assert.equal(prisma._refreshTokenRows().every((row) => row.revokedAt), true);

  // The revoked cookie cannot be used to refresh.
  const refresh = await request(app).post('/api/auth/refresh').set('Cookie', cookie).set('Origin', ALLOWED_ORIGIN);
  assert.equal(refresh.status, 401);
});

test('logout is idempotent with a missing or invalid cookie', async () => {
  const { app } = buildTestApp();

  const missing = await request(app).post('/api/auth/logout').set('Origin', ALLOWED_ORIGIN);
  const invalid = await request(app).post('/api/auth/logout').set('Cookie', 'careerpilot_refresh=garbage').set('Origin', ALLOWED_ORIGIN);

  for (const response of [missing, invalid]) {
    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.match(response.headers['set-cookie'][0], /^careerpilot_refresh=;/);
  }
});

test('cookie routes reject an unapproved Origin before doing any work', async () => {
  const { app, prisma } = buildTestApp();
  const register = await request(app).post('/api/auth/register').send(VALID_USER);
  const cookie = cookieFrom(register);

  for (const path of ['/api/auth/refresh', '/api/auth/logout']) {
    const response = await request(app).post(path).set('Cookie', cookie).set('Origin', 'https://evil.test');
    assert.equal(response.status, 403, path);
    assert.equal(response.body.error.code, 'ORIGIN_NOT_ALLOWED');
  }
  assert.equal(prisma._refreshTokenRows().every((row) => row.revokedAt === null), true, 'no token was touched');
});

test('production cookie routes reject a missing Origin', async () => {
  const { app } = buildTestApp({ config: buildTestConfig({ nodeEnv: 'production' }) });
  const response = await request(app).post('/api/auth/refresh');
  assert.equal(response.status, 403);
});

test('login and registration are rate limited with the standard envelope', async () => {
  const { app } = buildTestApp();

  // Registration allows 5 per window.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request(app).post('/api/auth/register').send({ ...VALID_USER, email: `user${attempt}@example.com` });
    assert.equal(response.status, 201, `attempt ${attempt} should succeed`);
  }
  const blocked = await request(app).post('/api/auth/register').send({ ...VALID_USER, email: 'blocked@example.com' });
  assert.equal(blocked.status, 429);
  assert.deepEqual(blocked.body, {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many registration attempts. Try again later.' },
  });
  assert.ok(blocked.headers['ratelimit'], 'standard rate-limit headers are present');
  assert.equal(blocked.headers['x-ratelimit-limit'], undefined, 'legacy headers are disabled');
});

test('login rate limiting rejects after ten attempts', async () => {
  const { app } = buildTestApp();
  await request(app).post('/api/auth/register').send(VALID_USER).expect(201);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    await request(app).post('/api/auth/login').send({ email: VALID_USER.email, password: 'wrong-password-x' });
  }
  const blocked = await request(app).post('/api/auth/login').send({ email: VALID_USER.email, password: VALID_USER.password });

  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
});

test('authentication failures expose no internals in production', async () => {
  const { app } = buildTestApp({ config: buildTestConfig({ nodeEnv: 'production' }) });
  const response = await request(app)
    .post('/api/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .send({ email: 'nobody@example.com', password: 'whatever-password' });

  assert.equal(response.status, 401);
  const serialised = JSON.stringify(response.body);
  assert.doesNotMatch(serialised, /stack|prisma|argon2|\$argon2id\$|at\s+\w+/i);
  assert.equal('stack' in response.body.error, false);
});

test('CORS credentials are enabled with an exact allowlist', async () => {
  const { app } = buildTestApp();

  const allowed = await request(app).post('/api/auth/login').set('Origin', ALLOWED_ORIGIN).send({ email: 'a@b.test', password: 'x'.repeat(12) });
  assert.equal(allowed.headers['access-control-allow-origin'], ALLOWED_ORIGIN);
  assert.equal(allowed.headers['access-control-allow-credentials'], 'true');

  const denied = await request(app).post('/api/auth/login').set('Origin', 'https://evil.test').send({ email: 'a@b.test', password: 'x'.repeat(12) });
  assert.equal(denied.headers['access-control-allow-origin'], undefined);
});

test('preflight for cookie routes is answered for allowed origins', async () => {
  const { app } = buildTestApp();
  const response = await request(app)
    .options('/api/auth/refresh')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'content-type');

  assert.equal(response.status, 204);
  assert.equal(response.headers['access-control-allow-origin'], ALLOWED_ORIGIN);
  assert.equal(response.headers['access-control-allow-credentials'], 'true');
});
