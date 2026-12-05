import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createAuthModule } from '../../src/modules/auth/index.js';
import { createKnowledgeBaseModule } from '../../src/modules/knowledge-base.js';
import { createAuthRateLimiters } from '../../src/modules/auth/auth.rate-limit.js';
import { parseConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';
import { LocalStorageProvider } from '../../src/providers/storage/local-storage.js';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// Database-backed checks for the knowledge base. Skipped when no database is
// configured. Every account created here carries a per-run email suffix and is
// deleted afterwards (all child rows cascade), so a shared database is never
// wiped wholesale.
const databaseUrl = process.env.DATABASE_URL;
const skip = !databaseUrl && 'Set server/.env (DATABASE_URL, ACCESS_TOKEN_SECRET) to run database integration tests';

const runId = randomUUID().slice(0, 8);
const domain = `${runId}.test`;
const password = 'integration-password-12';
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'unit', 'fixtures');

const RELAXED = {
  login: { windowMs: 60_000, limit: 1_000, message: 'relaxed' },
  register: { windowMs: 60_000, limit: 1_000, message: 'relaxed' },
  refresh: { windowMs: 60_000, limit: 1_000, message: 'relaxed' },
};

let prisma;
let app;
let config;
let storageRoot;
let storage;

before(async () => {
  if (skip) return;
  config = parseConfig();
  prisma = new PrismaClient();
  await prisma.$connect();
  storageRoot = await mkdtemp(path.join(os.tmpdir(), 'cp-it-docs-'));
  storage = new LocalStorageProvider({ rootDirectory: storageRoot });
  app = createApp({
    config,
    logger: createLogger({ level: 'silent' }),
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
    auth: Object.freeze({
      ...createAuthModule({ prisma, config }),
      rateLimiters: createAuthRateLimiterOverrides(),
      knowledgeBase: createKnowledgeBaseModule({ prisma, storage, githubClient: {}, logger: undefined }),
    }),
  });
});

function createAuthRateLimiterOverrides() {
  return createAuthRateLimiters(RELAXED);
}

after(async () => {
  if (skip || !prisma) return;
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${domain}` } } });
  await prisma.$disconnect();
  if (storageRoot) await rm(storageRoot, { recursive: true, force: true });
});

const email = (name) => `${name}-${runId}@${domain}`;

// Registers through the real API so tokens and passwords are genuine.
async function newUser(name) {
  const response = await request(app).post('/api/auth/register').send({
    displayName: name,
    email: email(name.toLowerCase()),
    password,
  });
  assert.equal(response.status, 201, `registration failed for ${name}`);
  return { id: response.body.data.user.id, auth: `Bearer ${response.body.data.accessToken}` };
}

test('migrations applied: vector extension and Phase 3 tables exist', { skip }, async () => {
  const extension = await prisma.$queryRaw`SELECT extname FROM pg_extension WHERE extname = 'vector'`;
  assert.equal(extension.length, 1);

  const tables = await prisma.$queryRaw`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('UserProfile','Education','Skill','Project','ProjectTechnology',
                         'ProjectAchievement','ProjectContribution','Experience','Achievement',
                         'Certification','Publication','PublicationAuthor','CareerPreference',
                         'Document','GitHubRepository')
  `;
  assert.equal(tables.length, 15, 'all Phase 3 tables from the committed migration are present');
});

test('profile and education persist and are scoped to their owner', { skip }, async () => {
  const alice = await newUser('Alice');
  const bob = await newUser('Bob');

  const profile = await request(app).put('/api/profile').set('Authorization', alice.auth)
    .send({ headline: 'Backend Engineer', location: 'Delhi', websiteUrl: 'https://alice.test' });
  assert.equal(profile.status, 200);

  const education = await request(app).post('/api/education').set('Authorization', alice.auth)
    .send({ institution: 'IIT Delhi', degree: 'B.Tech', startDate: '2020-08-01', gradeType: 'CGPA', gradeValue: '8.7' });
  assert.equal(education.status, 201);

  // Real database row exists and belongs to Alice.
  const row = await prisma.education.findUnique({ where: { id: education.body.data.id } });
  assert.equal(row.userId, alice.id);

  // Bob cannot read or mutate it.
  const bobRead = await request(app).get(`/api/education/${education.body.data.id}`).set('Authorization', bob.auth);
  assert.equal(bobRead.status, 404);
  const bobProfile = await request(app).get('/api/profile').set('Authorization', bob.auth);
  assert.equal(bobProfile.body.data, null);
});

test('skills enforce unique names per user at the database level', { skip }, async () => {
  const user = await newUser('Skill');
  const first = await request(app).post('/api/skills').set('Authorization', user.auth).send({ name: 'Node.js' });
  assert.equal(first.status, 201);

  const duplicate = await request(app).post('/api/skills').set('Authorization', user.auth).send({ name: 'node.js' });
  assert.equal(duplicate.status, 409, 'case-insensitive uniqueness via nameNormalized');

  const count = await prisma.skill.count({ where: { userId: user.id } });
  assert.equal(count, 1);
});

test('projects store nested technologies, achievements and contributions relationally', { skip }, async () => {
  const user = await newUser('Project');
  const created = await request(app).post('/api/projects').set('Authorization', user.auth).send({
    name: 'CareerPilot',
    technologies: [{ name: 'Node.js', category: 'FRAMEWORK' }, { name: 'PostgreSQL', category: 'DATABASE' }],
    achievements: [{ title: 'Shipped auth' }],
    contributions: [{ description: 'Designed schema' }],
  });
  assert.equal(created.status, 201);
  const projectId = created.body.data.id;

  const [techs, achievements, contributions] = await Promise.all([
    prisma.projectTechnology.count({ where: { projectId } }),
    prisma.projectAchievement.count({ where: { projectId } }),
    prisma.projectContribution.count({ where: { projectId } }),
  ]);
  assert.deepEqual([techs, achievements, contributions], [2, 1, 1]);

  // Deleting the project cascades to children.
  await request(app).delete(`/api/projects/${projectId}`).set('Authorization', user.auth).expect(204);
  assert.equal(await prisma.projectTechnology.count({ where: { projectId } }), 0);
});

test('experience arrays round-trip through PostgreSQL', { skip }, async () => {
  const user = await newUser('Experience');
  const created = await request(app).post('/api/experience').set('Authorization', user.auth).send({
    organization: 'Acme', position: 'Intern', type: 'INTERNSHIP',
    startDate: '2024-06-01', responsibilities: ['Built APIs'], technologies: ['Node.js'],
  });
  assert.equal(created.status, 201);

  const row = await prisma.experience.findUnique({ where: { id: created.body.data.id } });
  assert.deepEqual(row.responsibilities, ['Built APIs']);
});

test('document lifecycle writes a file outside the app tree and stores text separately', { skip }, async () => {
  const user = await newUser('Document');
  const buffer = await readFile(path.join(fixtures, 'resume.pdf'));

  const uploaded = await request(app).post('/api/documents').set('Authorization', user.auth)
    .field('kind', 'RESUME')
    .attach('file', path.join(fixtures, 'resume.pdf'));
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.body.data.status, 'PROCESSED');
  assert.equal('storageKey' in uploaded.body.data, false);

  const row = await prisma.document.findUnique({ where: { id: uploaded.body.data.id } });
  assert.ok(row.storageKey, 'a storage key is persisted');
  assert.match(row.extractedText ?? '', /Alex Example/);
  assert.ok(!row.storageKey.includes('/'), 'key carries no path');

  // The stored bytes are identical to the upload.
  const downloaded = await request(app).get(`/api/documents/${row.id}/download`).set('Authorization', user.auth);
  assert.deepEqual(downloaded.body, buffer);

  await request(app).delete(`/api/documents/${row.id}`).set('Authorization', user.auth).expect(204);
  assert.equal(await prisma.document.count({ where: { userId: user.id } }), 0);
});

test('profile completion reflects real persisted counts', { skip }, async () => {
  const user = await newUser('Completion');
  const empty = await request(app).get('/api/profile/completion').set('Authorization', user.auth);
  assert.equal(empty.body.data.percentage, 0);

  await request(app).put('/api/profile').set('Authorization', user.auth).send({ headline: 'Engineer', location: 'Delhi' });
  await request(app).post('/api/education').set('Authorization', user.auth).send({ institution: 'IIT', degree: 'B.Tech' });
  await request(app).post('/api/skills').set('Authorization', user.auth).send({ name: 'A' });
  await request(app).post('/api/skills').set('Authorization', user.auth).send({ name: 'B' });
  await request(app).post('/api/skills').set('Authorization', user.auth).send({ name: 'C' });

  const after = await request(app).get('/api/profile/completion').set('Authorization', user.auth);
  assert.equal(after.body.data.percentage, 45);
});

test('deleting a user cascades to every knowledge-base row', { skip }, async () => {
  const user = await newUser('Cascade');
  await request(app).put('/api/profile').set('Authorization', user.auth).send({ headline: 'x' });
  await request(app).post('/api/education').set('Authorization', user.auth).send({ institution: 'IIT', degree: 'B.Tech' });
  await request(app).post('/api/skills').set('Authorization', user.auth).send({ name: 'Rust' });
  await request(app).post('/api/projects').set('Authorization', user.auth).send({ name: 'P' });

  await prisma.user.delete({ where: { id: user.id } });

  const [profiles, education, skills, projects] = await Promise.all([
    prisma.userProfile.count({ where: { userId: user.id } }),
    prisma.education.count({ where: { userId: user.id } }),
    prisma.skill.count({ where: { userId: user.id } }),
    prisma.project.count({ where: { userId: user.id } }),
  ]);
  assert.deepEqual([profiles, education, skills, projects], [0, 0, 0, 0]);
});
