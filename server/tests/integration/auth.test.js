import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createAuthModule } from '../../src/modules/auth/index.js';
import { createAuthRateLimiters } from '../../src/modules/auth/auth.rate-limit.js';
import { parseConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';

// Runs only when a database is configured. Accounts created here use a unique
// per-run email prefix and are deleted afterwards with their tokens (cascade),
// so a shared development database is never wiped wholesale.
const databaseUrl = process.env.DATABASE_URL;
const skip = !databaseUrl && 'Set server/.env (DATABASE_URL, ACCESS_TOKEN_SECRET) to run database integration tests';

const runId = randomUUID().slice(0, 8);

// These tests are about database behaviour, not throttling, so they share
// relaxed counters. A dedicated test below still proves the default limit.
const RELAXED_LIMITS = {
  login: { windowMs: 60_000, limit: 1_000, message: 'relaxed' },
  register: { windowMs: 60_000, limit: 1_000, message: 'relaxed' },
  refresh: { windowMs: 60_000, limit: 1_000, message: 'relaxed' },
};

let prisma;
let app;
let config;

before(async () => {
  if (skip) return;
  config = parseConfig();
  prisma = new PrismaClient();
  await prisma.$connect();
  app = createApp({
    config,
    logger: createLogger({ level: 'silent' }),
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
    auth: Object.freeze({
      ...createAuthModule({ prisma, config }),
      rateLimiters: createAuthRateLimiters(RELAXED_LIMITS),
    }),
  });
});

after(async () => {
  if (skip || !prisma) return;
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
  await prisma.$disconnect();
});

const email = (name) => `${name}-${runId}@${runId}.test`;
// Cookie routes validate Origin against CORS_ORIGINS. Resolved from the same
// source as the app config so the two cannot drift.
const origin = databaseUrl ? parseConfig().corsOrigins[0] : undefined;
const password = 'correct-horse-battery';

function refreshCookie(response) {
  const raw = (response.headers['set-cookie'] ?? []).find((value) => value.startsWith('careerpilot_refresh='));
  return raw?.split(';')[0];
}

test('readiness reports ready against the configured PostgreSQL database', { skip }, async () => {
  const response = await request(app).get('/api/ready');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { success: true, data: { status: 'ready' } });
});

test('register persists an Argon2id user with the USER role', { skip }, async () => {
  const address = email('register');
  const response = await request(app).post('/api/auth/register').send({
    displayName: 'Register Test',
    email: address.toUpperCase(),
    password,
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.user.email, address);

  const stored = await prisma.user.findUnique({ where: { email: address } });
  assert.ok(stored);
  assert.equal(stored.role, 'USER');
  assert.match(stored.passwordHash, /^\$argon2id\$/);
  assert.equal(stored.passwordHash.includes(password), false);
});

test('duplicate registration maps the database constraint to a 409', { skip }, async () => {
  const address = email('duplicate');
  await request(app).post('/api/auth/register').send({ displayName: 'First', email: address, password }).expect(201);

  const response = await request(app).post('/api/auth/register').send({ displayName: 'Second', email: address, password });

  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'EMAIL_ALREADY_REGISTERED');
});

test('login returns an access token and a refresh cookie', { skip }, async () => {
  const address = email('login');
  await request(app).post('/api/auth/register').send({ displayName: 'Login Test', email: address, password }).expect(201);

  const response = await request(app).post('/api/auth/login').send({ email: address, password });

  assert.equal(response.status, 200);
  assert.equal(typeof response.body.data.accessToken, 'string');
  assert.ok(refreshCookie(response));

  const stored = await prisma.user.findUnique({ where: { email: address } });
  assert.ok(stored.lastLoginAt instanceof Date);
});

test('refresh rotation is atomic and replay revokes the family in PostgreSQL', { skip }, async () => {
  const address = email('rotation');
  const registered = await request(app).post('/api/auth/register').send({ displayName: 'Rotation Test', email: address, password });
  const firstCookie = refreshCookie(registered);

  const rotated = await request(app).post('/api/auth/refresh').set('Cookie', firstCookie).set('Origin', origin);
  assert.equal(rotated.status, 200);
  const secondCookie = refreshCookie(rotated);
  assert.ok(secondCookie && secondCookie !== firstCookie);

  const user = await prisma.user.findUnique({ where: { email: address } });
  const rows = await prisma.refreshToken.findMany({ where: { userId: user.id } });
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map((row) => row.familyId)).size, 1);
  assert.equal(rows.filter((row) => row.consumedAt).length, 1);

  // Replay the consumed token: the database conditional update must lose.
  const replay = await request(app).post('/api/auth/refresh').set('Cookie', firstCookie).set('Origin', origin);
  assert.equal(replay.status, 401);

  const revoked = await prisma.refreshToken.findMany({ where: { userId: user.id } });
  assert.equal(revoked.every((row) => row.revokedAt !== null), true);

  const successor = await request(app).post('/api/auth/refresh').set('Cookie', secondCookie).set('Origin', origin);
  assert.equal(successor.status, 401);
});

test('logout revokes the family in PostgreSQL', { skip }, async () => {
  const address = email('logout');
  const registered = await request(app).post('/api/auth/register').send({ displayName: 'Logout Test', email: address, password });
  const cookie = refreshCookie(registered);

  const response = await request(app).post('/api/auth/logout').set('Cookie', cookie).set('Origin', origin);
  assert.equal(response.status, 200);

  const user = await prisma.user.findUnique({ where: { email: address } });
  const rows = await prisma.refreshToken.findMany({ where: { userId: user.id } });
  assert.equal(rows.every((row) => row.revokedAt !== null), true);
});

test('/api/users/me returns only the authenticated account', { skip }, async () => {
  const aliceAddress = email('alice');
  const bobAddress = email('bob');
  const alice = await request(app).post('/api/auth/register').send({ displayName: 'Alice', email: aliceAddress, password });
  const bob = await request(app).post('/api/auth/register').send({ displayName: 'Bob', email: bobAddress, password });

  const aliceMe = await request(app).get('/api/users/me').set('Authorization', `Bearer ${alice.body.data.accessToken}`);
  const bobMe = await request(app).get(`/api/users/me?id=${alice.body.data.user.id}`).set('Authorization', `Bearer ${bob.body.data.accessToken}`);

  assert.equal(aliceMe.body.data.email, aliceAddress);
  assert.equal(bobMe.body.data.email, bobAddress);
  assert.equal('passwordHash' in aliceMe.body.data, false);
});

test('the default registration limit returns the standard 429 envelope', { skip }, async () => {
  const strict = createApp({
    config,
    logger: createLogger({ level: 'silent' }),
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
    auth: Object.freeze({
      ...createAuthModule({ prisma, config }),
      rateLimiters: createAuthRateLimiters(),
    }),
  });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await request(strict)
      .post('/api/auth/register')
      .send({ displayName: 'Limit Test', email: email(`limit-${attempt}`), password })
      .expect(201);
  }

  const blocked = await request(strict)
    .post('/api/auth/register')
    .send({ displayName: 'Limit Test', email: email('limit-blocked'), password });

  assert.equal(blocked.status, 429);
  assert.deepEqual(blocked.body, {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many registration attempts. Try again later.' },
  });
});
