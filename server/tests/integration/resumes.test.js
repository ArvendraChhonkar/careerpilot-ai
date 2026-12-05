import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parseConfig } from '../../src/config/env.js';
import { createResumeRepository } from '../../src/modules/resumes/resumes.repository.js';
import { createTemplateManager } from '../../src/modules/resumes/template-manager.js';
import { LocalStorageProvider } from '../../src/providers/storage/local-storage.js';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// Real-PostgreSQL verification for Phase 7: schema, ownership constraints,
// version uniqueness and cascade behaviour. Skipped without DATABASE_URL.
const databaseUrl = process.env.DATABASE_URL;
const skip = !databaseUrl && 'Set server/.env (DATABASE_URL, ACCESS_TOKEN_SECRET) to run database integration tests';

const runId = randomUUID().slice(0, 8);
let prisma;
let repository;
let storageRoot;
let storage;
let templates;
const userIds = [];

before(async () => {
  if (skip) return;
  parseConfig();
  prisma = new PrismaClient();
  await prisma.$connect();
  storageRoot = await mkdtemp(path.join(os.tmpdir(), 'resume-it-'));
  storage = new LocalStorageProvider({ rootDirectory: storageRoot });
  repository = createResumeRepository({ prisma, storage });
  templates = createTemplateManager({ repository, storage, logger: { warn() {} } });
});

after(async () => {
  if (skip || !prisma) return;
  await prisma.resumeGeneration.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.resumeTemplate.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.startup.deleteMany({ where: { slug: { startsWith: `r-${runId}` } } });
  await prisma.$disconnect();
  if (storageRoot) await rm(storageRoot, { recursive: true, force: true });
});

async function makeUser() {
  const id = randomUUID();
  await prisma.user.create({ data: { id, email: `resume-${randomUUID().slice(0, 8)}@r-${runId}.test`, displayName: 'Resume IT', passwordHash: 'x' } });
  userIds.push(id);
  return id;
}

async function makeJob() {
  const startup = await prisma.startup.upsert({ where: { slug: `r-${runId}-co` }, create: { name: 'IT Co', slug: `r-${runId}-co` }, update: {} });
  return prisma.job.create({
    data: {
      startupId: startup.id, externalId: `ext-${randomUUID().slice(0, 8)}`, atsProvider: 'GREENHOUSE',
      title: 'CV Intern', sourceUrl: 'https://example.test/job', status: 'OPEN',
      description: 'Requirements:\n- Python\n- PyTorch',
    },
  });
}

const TEMPLATE_SOURCE = '\\documentclass{article}\\begin{document}{{NAME}}{{SUMMARY}}{{EDUCATION_SECTION}}{{PROJECTS_SECTION}}\\end{document}';

test('the Phase 7 migration created the resume tables', { skip }, async () => {
  const rows = await prisma.$queryRaw`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('ResumeTemplate','ResumeGeneration','ResumeVersion')
  `;
  assert.equal(rows.length, 3);

  const indexes = await prisma.$queryRaw`SELECT indexname FROM pg_indexes WHERE tablename = 'ResumeVersion'`;
  assert.ok(indexes.some((row) => row.indexname.includes('generationId_versionNumber')), 'version numbers are unique per generation');
});

test('a custom template belongs to one user and a built-in to none', { skip }, async () => {
  const alice = await makeUser();
  const bob = await makeUser();

  const custom = await templates.createCustom({ userId: alice, name: `Mine-${runId}`, source: TEMPLATE_SOURCE });
  assert.equal(custom.userId, alice);
  assert.equal(custom.isBuiltIn, false);
  assert.ok(custom.sourceStorageKey, 'the source is stored privately');

  // Visible to its owner, not to another user.
  assert.ok(await repository.findTemplate(alice, custom.id));
  assert.equal(await repository.findTemplate(bob, custom.id), null);

  // The stored file round-trips through the storage provider.
  const stored = await storage.download(custom.sourceStorageKey);
  assert.match(stored.toString('utf8'), /\{\{NAME\}\}/);
});

test('a custom template cannot be edited or deleted by another user', { skip }, async () => {
  const alice = await makeUser();
  const bob = await makeUser();
  const custom = await templates.createCustom({ userId: alice, name: `Mine2-${runId}`, source: TEMPLATE_SOURCE });

  assert.equal(await repository.updateTemplate(bob, custom.id, { name: 'Hijacked' }), null);
  assert.equal(await repository.deleteTemplate(bob, custom.id), null);
  assert.ok(await repository.updateTemplate(alice, custom.id, { name: `Renamed-${runId}` }));
});

test('built-in templates can be seeded and are read-only', { skip }, async () => {
  const builtIn = await templates.ensureBuiltIns();
  assert.ok(builtIn, 'a built-in template exists');
  assert.equal(builtIn.isBuiltIn, true);

  const user = await makeUser();
  assert.equal(await repository.updateTemplate(user, builtIn.id, { name: 'Nope' }), null);
  assert.equal(await repository.deleteTemplate(user, builtIn.id), null);

  // Any user can read and load it.
  const loaded = await templates.load(builtIn.id, user);
  assert.match(loaded.source, /\{\{NAME\}\}/);
});

test('a generation persists content, approval and quality report', { skip }, async () => {
  const user = await makeUser();
  const job = await makeJob();
  const template = await templates.createCustom({ userId: user, name: `Gen-${runId}`, source: TEMPLATE_SOURCE });

  const generation = await repository.createGeneration({ userId: user, jobId: job.id, templateId: template.id, options: {} });
  const content = {
    professionalSummary: { content: 'Engineer.', sourceReferences: [] },
    skills: [], projects: [], experience: [], education: [], certifications: [], publications: [], achievements: [],
  };

  const updated = await repository.updateGeneration(generation.id, {
    status: 'CONTENT_REVIEW',
    content,
    qualityReport: { jobCoverage: { percentage: 50 } },
    provider: 'ollama',
  });
  assert.equal(updated.status, 'CONTENT_REVIEW');
  assert.deepEqual(updated.content.skills, []);

  const approved = await repository.updateGeneration(generation.id, { approvedContent: content, status: 'APPROVED', approvedAt: new Date() });
  assert.equal(approved.status, 'APPROVED');
  // The generated copy is still there after approval.
  assert.ok(approved.content);

  const read = await repository.findGeneration(user, generation.id);
  assert.equal(read.jobId, job.id);
  assert.equal(read.approvedContent.professionalSummary.content, 'Engineer.');
});

test('one user cannot read another user\'s generation', { skip }, async () => {
  const alice = await makeUser();
  const bob = await makeUser();
  const job = await makeJob();
  const template = await templates.createCustom({ userId: alice, name: `Iso-${runId}`, source: TEMPLATE_SOURCE });
  const generation = await repository.createGeneration({ userId: alice, jobId: job.id, templateId: template.id, options: {} });

  assert.equal(await repository.findGeneration(bob, generation.id), null);
  assert.equal((await repository.listGenerations(bob, { skip: 0, take: 50 })).total, 0);
});

test('version numbers are unique and old versions are never overwritten', { skip }, async () => {
  const user = await makeUser();
  const job = await makeJob();
  const template = await templates.createCustom({ userId: user, name: `Ver-${runId}`, source: TEMPLATE_SOURCE });
  const generation = await repository.createGeneration({ userId: user, jobId: job.id, templateId: template.id, options: {} });

  const first = await repository.createVersion({
    userId: user, generationId: generation.id,
    contentSnapshot: { professionalSummary: { content: 'first' } },
    templateSnapshot: { name: 't' }, latexStorageKey: 'key-1.tex',
  });
  const second = await repository.createVersion({
    userId: user, generationId: generation.id,
    contentSnapshot: { professionalSummary: { content: 'second' } },
    templateSnapshot: { name: 't' }, latexStorageKey: 'key-2.tex',
  });

  assert.equal(first.versionNumber, 1);
  assert.equal(second.versionNumber, 2);

  const versions = await repository.listVersions(user, generation.id);
  assert.equal(versions.length, 2);
  // The earlier snapshot is untouched.
  const original = versions.find((version) => version.versionNumber === 1);
  assert.equal(original.contentSnapshot.professionalSummary.content, 'first');
});

test('deleting a generation removes its versions', { skip }, async () => {
  const user = await makeUser();
  const job = await makeJob();
  const template = await templates.createCustom({ userId: user, name: `Cascade-${runId}`, source: TEMPLATE_SOURCE });
  const generation = await repository.createGeneration({ userId: user, jobId: job.id, templateId: template.id, options: {} });
  await repository.createVersion({
    userId: user, generationId: generation.id,
    contentSnapshot: {}, templateSnapshot: {}, latexStorageKey: 'k.tex',
  });

  await prisma.resumeGeneration.delete({ where: { id: generation.id } });
  assert.equal(await prisma.resumeVersion.count({ where: { generationId: generation.id } }), 0);
});

test('claiming a generation is atomic and recovers an expired lease', { skip }, async () => {
  const user = await makeUser();
  const job = await makeJob();
  const template = await templates.createCustom({ userId: user, name: `Claim-${runId}`, source: TEMPLATE_SOURCE });

  await prisma.resumeGeneration.updateMany({ where: { status: 'DRAFT' }, data: { status: 'CANCELLED' } });
  const generation = await repository.createGeneration({ userId: user, jobId: job.id, templateId: template.id, options: {} });

  const first = await repository.claimNextGeneration({ workerId: 'w1', leaseMs: 60_000, now: new Date() });
  assert.equal(first?.id, generation.id);
  assert.equal(await repository.claimNextGeneration({ workerId: 'w2', leaseMs: 60_000, now: new Date() }), null);

  await prisma.resumeGeneration.update({ where: { id: generation.id }, data: { leaseExpiresAt: new Date(Date.now() - 60_000) } });
  const reclaimed = await repository.claimNextGeneration({ workerId: 'w3', leaseMs: 60_000, now: new Date() });
  assert.equal(reclaimed?.id, generation.id, 'an orphaned generation is reclaimed');
});

test('template names are unique per user', { skip }, async () => {
  const user = await makeUser();
  await templates.createCustom({ userId: user, name: `Dup-${runId}`, source: TEMPLATE_SOURCE });
  await assert.rejects(
    () => templates.createCustom({ userId: user, name: `Dup-${runId}`, source: TEMPLATE_SOURCE }),
    (error) => error.code === 'P2002',
  );
});
