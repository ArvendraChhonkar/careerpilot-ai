import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createAuthModule } from '../../src/modules/auth/index.js';
import { createResumeModule } from '../../src/modules/resumes/index.js';
import { createLogger } from '../../src/utils/logger.js';
import { createFakeKnowledgePrisma } from './helpers/fake-knowledge-prisma.js';
import { buildTestConfig } from './helpers/test-app.js';
import { seedUser, bearerFor } from './helpers/knowledge-test-app.js';

// In-memory Prisma surface for resumes: templates, generations, versions and the
// records the context service reads.
function buildFakePrisma() {
  const base = createFakeKnowledgePrisma();
  const tables = { template: [], generation: [], version: [], job: [] };
  let counter = 0;
  // Ids must satisfy the API's UUID validation, so the fake mints UUID-shaped
  // values rather than readable strings.
  const id = (prefix) => {
    counter += 1;
    const hex = counter.toString(16).padStart(12, '0');
    const variant = { tpl: '4a', gen: '4b', ver: '4c' }[prefix] ?? '4d';
    return `00000000-0000-${variant}00-8000-${hex}`;
  };

  base.resumeTemplate = {
    async findMany({ where }) {
      return tables.template.filter((row) => row.isActive !== false && (row.isBuiltIn || where.OR[1].userId === row.userId));
    },
    async findUnique({ where }) { return tables.template.find((row) => row.id === where.id) ?? null; },
    async findFirst({ where }) { return tables.template.find((row) => where.isBuiltIn === undefined || row.isBuiltIn === where.isBuiltIn) ?? null; },
    async create({ data }) {
      const row = { id: id('tpl'), createdAt: new Date(), updatedAt: new Date(), ...data };
      tables.template.push(row);
      return row;
    },
    async update({ where, data }) {
      const row = tables.template.find((candidate) => candidate.id === where.id);
      Object.assign(row, data);
      return row;
    },
    async delete({ where }) {
      const index = tables.template.findIndex((row) => row.id === where.id);
      return tables.template.splice(index, 1)[0];
    },
  };

  base.resumeGeneration = {
    async create({ data }) {
      const row = { id: id('gen'), status: 'DRAFT', attempts: 0, createdAt: new Date(), ...data };
      tables.generation.push(row);
      return row;
    },
    async findFirst({ where, include }) {
      const row = tables.generation.find((candidate) => candidate.id === where.id && candidate.userId === where.userId);
      if (!row) return null;
      return include?.template
        ? { ...row, template: tables.template.find((template) => template.id === row.templateId) ?? null }
        : row;
    },
    async findMany({ where }) { return tables.generation.filter((row) => row.userId === where.userId); },
    async count({ where }) { return tables.generation.filter((row) => row.userId === where.userId).length; },
    async update({ where, data }) {
      const row = tables.generation.find((candidate) => candidate.id === where.id);
      Object.assign(row, data);
      return row;
    },
    async findUnique({ where }) { return tables.generation.find((row) => row.id === where.id) ?? null; },
    async updateMany() { return { count: 0 }; },
  };

  base.resumeVersion = {
    async create({ data }) {
      const row = { id: id('ver'), createdAt: new Date(), compilationStatus: 'PENDING', ...data };
      tables.version.push(row);
      return row;
    },
    async findFirst({ where, orderBy }) {
      const rows = tables.version.filter((row) => row.userId === where.userId && (!where.generationId || row.generationId === where.generationId));
      if (orderBy?.versionNumber === 'desc') return rows.sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null;
      return rows[0] ?? null;
    },
    async findMany({ where }) { return tables.version.filter((row) => row.generationId === where.generationId && row.userId === where.userId); },
    async update({ where, data }) {
      const row = tables.version.find((candidate) => candidate.id === where.id);
      Object.assign(row, data);
      return row;
    },
  };

  base.job = {
    async findUnique({ where }) {
      const row = tables.job.find((candidate) => candidate.id === where.id);
      return row ? { ...row, startup: { name: 'Acme', industry: 'AI' } } : null;
    },
  };

  // The real claimNextGeneration is a single FOR UPDATE SKIP LOCKED statement;
  // this emulates its effect in JS. Real concurrency is covered by the
  // PostgreSQL integration suite.
  base.$queryRaw = async (strings) => {
    const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
    if (!sql.includes('ResumeGeneration')) return [];
    const candidate = tables.generation.find((row) => row.status === 'DRAFT');
    if (!candidate) return [];
    candidate.status = 'GENERATING';
    candidate.leaseOwner = 'test-worker';
    candidate.attempts = (candidate.attempts ?? 0) + 1;
    return [candidate];
  };
  base.$transaction = async (arg) => (typeof arg === 'function' ? arg(base) : Promise.all(arg));
  base._tables = tables;
  return base;
}

// Storage double that keeps files in memory and records writes.
function buildFakeStorage() {
  const files = new Map();
  let counter = 0;
  return {
    async upload(buffer, { extension = 'bin' } = {}) {
      const storageKey = `key-${++counter}.${extension}`;
      files.set(storageKey, Buffer.from(buffer));
      return { storageKey };
    },
    async download(storageKey) { return files.get(storageKey) ?? Buffer.alloc(0); },
    async delete(storageKey) { files.delete(storageKey); },
    async exists(storageKey) { return files.has(storageKey); },
    _files: files,
  };
}

// A compiler double so API tests do not spawn Tectonic; the real compiler is
// exercised in the dedicated live test below.
function buildFakeCompiler({ available = true } = {}) {
  return {
    executable: 'tectonic',
    async isAvailable() { return available; },
    async compile() {
      if (!available) throw Object.assign(new Error('unavailable'), { code: 'COMPILER_UNAVAILABLE' });
      return { pdf: Buffer.from('%PDF-1.5\n/Type /Page\n%%EOF\n', 'latin1'), pageCount: 1, warnings: [] };
    },
  };
}

function buildApp({ compiler: injectedCompiler } = {}) {
  const config = {
    ...buildTestConfig(),
    resumes: {
      maxProjects: 5,
      compilerExecutable: 'tectonic',
      compilerTimeoutMs: 5000,
      maxConcurrentCompilations: 1,
      maxOutputBytes: 1024 * 1024,
    },
  };
  const prisma = buildFakePrisma();
  const storage = buildFakeStorage();
  const logger = createLogger({ level: 'silent' });

  const resumes = createResumeModule({
    prisma,
    config,
    logger,
    storage,
    // No AI: the deterministic path is what these tests exercise.
    aiService: null,
    settingsService: null,
    profileAggregator: {
      async getMatchingProfile(userId) {
        const skills = prisma._rows('skill').filter((row) => row.userId === userId);
        const projects = prisma._rows('project').filter((row) => row.userId === userId);
        const techs = prisma._rows('projectTechnology');
        return {
          userId,
          displayName: 'Test',
          profile: prisma._rows('userProfile').find((row) => row.userId === userId) ?? null,
          skills,
          projects: projects.map((project) => ({
            ...project,
            technologies: techs.filter((tech) => tech.projectId === project.id).map((tech) => ({ name: tech.name })),
            contributions: [], achievements: [],
          })),
          experience: [], education: [], certifications: [], publications: [], achievements: [],
          githubRepositories: [], preferences: null,
        };
      },
    },
    requirementService: {
      async getOrExtract() {
        return {
          requirements: {
            requiredSkills: [{ name: 'Python', importance: 'REQUIRED' }],
            preferredSkills: [],
            educationRequirements: [],
            experienceRequirements: {},
            domainRequirements: [],
          },
        };
      },
    },
    compiler: injectedCompiler,
  });

  const app = createApp({
    config,
    logger,
    checkDatabase: async () => {},
    auth: Object.freeze({
      ...createAuthModule({ prisma, config }),
      resumes,
    }),
  });
  return { app, prisma, resumes, storage, config };
}

// Record ids must be UUIDs: a resume that referenced a non-UUID record could
// never be schema-validated for editing.
function uuidFor(seed) {
  const hex = Buffer.from(String(seed)).toString('hex').padEnd(12, '0').slice(0, 12);
  return `00000000-0000-4e00-8000-${hex}`;
}

async function seedUserWithData(prisma, email) {
  const user = await seedUser(prisma, { email });
  prisma._rows('skill').push({ id: uuidFor(`skill-${email}`), userId: user.id, name: 'Python', nameNormalized: 'python', category: 'PROGRAMMING_LANGUAGE' });
  prisma._rows('userProfile').push({ id: uuidFor(`profile-${email}`), userId: user.id, headline: 'ML engineer', location: 'Delhi' });
  return user;
}

async function seedTemplate(app, prisma, user) {
  const created = await request(app).post('/api/resume-templates').set('Authorization', bearerFor(user)).send({
    name: 'My Template',
    source: '\\documentclass{article}\\begin{document}{{NAME}}{{SUMMARY}}{{PROJECTS_SECTION}}{{SKILLS_SECTION}}\\end{document}',
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return created.body.data;
}

// --- routes and auth -----------------------------------------------------

test('resume routes require authentication', async () => {
  const { app } = buildApp();
  const routes = [
    ['get', '/api/resume-templates'], ['get', '/api/resume-templates/x'], ['post', '/api/resume-templates'],
    ['get', '/api/resumes/generations'], ['post', '/api/resumes/generate'], ['get', '/api/resumes/compiler-status'],
    ['get', '/api/resumes/versions/x/download'],
  ];
  for (const [method, path] of routes) {
    const response = await request(app)[method](path);
    assert.equal(response.status, 401, `${method.toUpperCase()} ${path} must be protected`);
  }
});

test('a custom template is created and can be listed by its owner only', async () => {
  const { app, prisma } = buildApp();
  const alice = await seedUserWithData(prisma, 'alice-tpl@example.test');
  const bob = await seedUserWithData(prisma, 'bob-tpl@example.test');

  const template = await seedTemplate(app, prisma, alice);
  assert.equal(template.isBuiltIn, false);
  assert.equal(template.editable, true);

  const aliceList = await request(app).get('/api/resume-templates').set('Authorization', bearerFor(alice));
  assert.equal(aliceList.body.data.length, 1);

  const bobList = await request(app).get('/api/resume-templates').set('Authorization', bearerFor(bob));
  assert.equal(bobList.body.data.length, 0);

  const bobRead = await request(app).get(`/api/resume-templates/${template.id}`).set('Authorization', bearerFor(bob));
  assert.equal(bobRead.status, 404);
});

test('an invalid template is rejected at creation', async () => {
  const { app, prisma } = buildApp();
  const user = await seedUserWithData(prisma, 'badtpl@example.test');

  const response = await request(app).post('/api/resume-templates').set('Authorization', bearerFor(user)).send({
    name: 'Bad',
    source: '\\documentclass{article}\\begin{document}\\write18{rm -rf /}{{NAME}}\\end{document}',
  });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'TEMPLATE_FORBIDDEN_COMMAND');
});

// --- generation workflow ------------------------------------------------

test('the workflow moves DRAFT → CONTENT_REVIEW → APPROVED → COMPLETED', async () => {
  const { app, prisma, resumes } = buildApp();
  const user = await seedUserWithData(prisma, 'workflow@example.test');
  const template = await seedTemplate(app, prisma, user);
  const job = { id: '00000000-0000-4d00-8000-000000000001', title: 'CV Intern', description: 'Python', employmentType: 'INTERNSHIP', location: 'Remote', status: 'OPEN', startupId: 's1' };
  prisma._tables.job.push(job);

  const queued = await request(app).post('/api/resumes/generate').set('Authorization', bearerFor(user))
    .send({ jobId: job.id, templateId: template.id, options: { useAi: false } });
  assert.equal(queued.status, 202);

  // The worker performs the deterministic generation.
  const worker = resumes.createWorker();
  await worker.drain();

  const status = await request(app).get(`/api/resumes/generations/${queued.body.data.id}`).set('Authorization', bearerFor(user));
  assert.equal(status.body.data.status, 'CONTENT_REVIEW');

  const compiled = await request(app).post(`/api/resumes/generations/${queued.body.data.id}/compile`).set('Authorization', bearerFor(user));
  assert.equal(compiled.status, 409, 'unapproved content cannot be compiled');

  const approved = await request(app).post(`/api/resumes/generations/${queued.body.data.id}/approve`).set('Authorization', bearerFor(user));
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.status, 'APPROVED');

  const done = await request(app).post(`/api/resumes/generations/${queued.body.data.id}/compile`).set('Authorization', bearerFor(user));
  assert.equal(done.status, 201);
  assert.equal(done.body.data.pageCount, 1);

  const versions = await request(app).get(`/api/resumes/${queued.body.data.id}/versions`).set('Authorization', bearerFor(user));
  assert.equal(versions.body.data.length, 1);
  assert.equal(versions.body.data[0].versionNumber, 1);
  assert.equal(versions.body.data[0].hasPdf, true);
});

test('a user cannot read or compile another user\'s generation', async () => {
  const { app, prisma, resumes } = buildApp();
  const alice = await seedUserWithData(prisma, 'alice-gen@example.test');
  const bob = await seedUserWithData(prisma, 'bob-gen@example.test');
  const template = await seedTemplate(app, prisma, alice);
  prisma._tables.job.push({ id: '00000000-0000-4d00-8000-000000000002', title: 'T', description: 'd', employmentType: 'INTERNSHIP', location: null, status: 'OPEN', startupId: 's1' });

  const queued = await request(app).post('/api/resumes/generate').set('Authorization', bearerFor(alice))
    .send({ jobId: '00000000-0000-4d00-8000-000000000002', templateId: template.id, options: { useAi: false } });
  await resumes.createWorker().drain();

  const id = queued.body.data.id;
  assert.equal((await request(app).get(`/api/resumes/generations/${id}`).set('Authorization', bearerFor(bob))).status, 404);
  assert.equal((await request(app).post(`/api/resumes/generations/${id}/approve`).set('Authorization', bearerFor(bob))).status, 404);
  assert.equal((await request(app).post(`/api/resumes/generations/${id}/compile`).set('Authorization', bearerFor(bob))).status, 404);
});

test('downloads enforce ownership and never expose a storage key', async () => {
  const { app, prisma, resumes } = buildApp();
  const alice = await seedUserWithData(prisma, 'alice-dl@example.test');
  const bob = await seedUserWithData(prisma, 'bob-dl@example.test');
  const template = await seedTemplate(app, prisma, alice);
  prisma._tables.job.push({ id: '00000000-0000-4d00-8000-000000000003', title: 'T', description: 'd', employmentType: 'INTERNSHIP', location: null, status: 'OPEN', startupId: 's1' });

  const queued = await request(app).post('/api/resumes/generate').set('Authorization', bearerFor(alice)).send({ jobId: '00000000-0000-4d00-8000-000000000003', templateId: template.id, options: { useAi: false } });
  await resumes.createWorker().drain();
  await request(app).post(`/api/resumes/generations/${queued.body.data.id}/approve`).set('Authorization', bearerFor(alice));
  const compiled = await request(app).post(`/api/resumes/generations/${queued.body.data.id}/compile`).set('Authorization', bearerFor(alice));
  const versionId = compiled.body.data.versionId;

  const alicePdf = await request(app).get(`/api/resumes/versions/${versionId}/download`).set('Authorization', bearerFor(alice));
  assert.equal(alicePdf.status, 200);
  assert.equal(alicePdf.headers['content-type'], 'application/pdf');
  assert.match(alicePdf.headers['cache-control'], /no-store/);

  const bobPdf = await request(app).get(`/api/resumes/versions/${versionId}/download`).set('Authorization', bearerFor(bob));
  assert.equal(bobPdf.status, 404);

  const version = await request(app).get(`/api/resumes/versions/${versionId}`).set('Authorization', bearerFor(alice));
  assert.equal('pdfStorageKey' in version.body.data, false, 'storage keys are never exposed');
});

test('a missing compiler is reported as service unavailable', async () => {
  const { app, prisma, resumes } = buildApp({ compiler: buildFakeCompiler({ available: false }) });
  const user = await seedUserWithData(prisma, 'nocompiler@example.test');
  const template = await seedTemplate(app, prisma, user);
  prisma._tables.job.push({ id: '00000000-0000-4d00-8000-000000000004', title: 'T', description: 'd', employmentType: 'INTERNSHIP', location: null, status: 'OPEN', startupId: 's1' });

  const status = await request(app).get('/api/resumes/compiler-status').set('Authorization', bearerFor(user));
  assert.equal(status.body.data.available, false);

  const queued = await request(app).post('/api/resumes/generate').set('Authorization', bearerFor(user)).send({ jobId: '00000000-0000-4d00-8000-000000000004', templateId: template.id, options: { useAi: false } });
  await resumes.createWorker().drain();
  await request(app).post(`/api/resumes/generations/${queued.body.data.id}/approve`).set('Authorization', bearerFor(user));

  const compiled = await request(app).post(`/api/resumes/generations/${queued.body.data.id}/compile`).set('Authorization', bearerFor(user));
  assert.equal(compiled.status, 503);
  assert.equal(compiled.body.error.code, 'COMPILER_UNAVAILABLE');
  // Unrelated endpoints keep working.
  assert.equal((await request(app).get('/api/health')).status, 200);
});

test('editing content after approval returns it to review', async () => {
  const { app, prisma, resumes } = buildApp();
  const user = await seedUserWithData(prisma, 'edit@example.test');
  const template = await seedTemplate(app, prisma, user);
  prisma._tables.job.push({ id: '00000000-0000-4d00-8000-000000000005', title: 'T', description: 'd', employmentType: 'INTERNSHIP', location: null, status: 'OPEN', startupId: 's1' });

  const queued = await request(app).post('/api/resumes/generate').set('Authorization', bearerFor(user)).send({ jobId: '00000000-0000-4d00-8000-000000000005', templateId: template.id, options: { useAi: false } });
  await resumes.createWorker().drain();
  await request(app).post(`/api/resumes/generations/${queued.body.data.id}/approve`).set('Authorization', bearerFor(user));

  const content = (await request(app).get(`/api/resumes/generations/${queued.body.data.id}/content`).set('Authorization', bearerFor(user))).body.data.content;
  const edited = {
    ...content,
    professionalSummary: { content: 'Edited by the user.', sourceReferences: [] },
  };

  const patched = await request(app).patch(`/api/resumes/generations/${queued.body.data.id}/content`)
    .set('Authorization', bearerFor(user)).send({ content: edited });

  assert.equal(patched.status, 200);
  assert.equal(patched.body.data.status, 'CONTENT_REVIEW', 'an edit requires re-approval');
  // The API exposes the effective content under 'content' (approved copy wins).
  assert.equal(patched.body.data.content.professionalSummary.content, 'Edited by the user.');
});

test('malformed content is rejected by schema validation', async () => {
  const { app, prisma, resumes } = buildApp();
  const user = await seedUserWithData(prisma, 'badcontent@example.test');
  const template = await seedTemplate(app, prisma, user);
  prisma._tables.job.push({ id: '00000000-0000-4d00-8000-000000000006', title: 'T', description: 'd', employmentType: 'INTERNSHIP', location: null, status: 'OPEN', startupId: 's1' });

  const queued = await request(app).post('/api/resumes/generate').set('Authorization', bearerFor(user)).send({ jobId: '00000000-0000-4d00-8000-000000000006', templateId: template.id, options: { useAi: false } });
  await resumes.createWorker().drain();

  const patched = await request(app).patch(`/api/resumes/generations/${queued.body.data.id}/content`)
    .set('Authorization', bearerFor(user)).send({ content: { nonsense: true } });
  assert.equal(patched.status, 400);
});
