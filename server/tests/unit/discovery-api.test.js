import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createAuthModule } from '../../src/modules/auth/index.js';
import { createDiscoveryModule } from '../../src/modules/discovery/index.js';
import { createLogger } from '../../src/utils/logger.js';
import { createFakeKnowledgePrisma } from './helpers/fake-knowledge-prisma.js';
import { buildTestConfig } from './helpers/test-app.js';
import { seedUser, bearerFor } from './helpers/knowledge-test-app.js';

// Adds the Phase 5 delegates the discovery module touches. Vector/raw queries are
// stubbed; real pgvector behaviour is covered by the integration suite.
function withDiscoveryDelegates(prisma) {
  const tables = { startup: [], job: [], savedJob: [], discoveryRun: [], discoverySource: [], fundingEvent: [] };
  const id = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

  prisma.discoverySource = {
    async findMany() { return tables.discoverySource; },
    async upsert({ where, create }) {
      const existing = tables.discoverySource.find((row) => row.name === where.name);
      if (existing) return existing;
      const row = { id: id('src'), enabled: true, health: 'UNKNOWN', consecutiveFailures: 0, ...create };
      tables.discoverySource.push(row);
      return row;
    },
    async update() { return null; },
    async findUnique() { return null; },
  };

  prisma.discoveryRun = {
    async create({ data }) {
      const row = { id: id('run'), status: 'QUEUED', sourcesProcessed: 0, startupsDiscovered: 0, fundingEventsDiscovered: 0, jobsDiscovered: 0, jobsUpdated: 0, errorsCount: 0, createdAt: new Date(), ...data };
      tables.discoveryRun.push(row);
      return row;
    },
    async findMany({ where }) { return tables.discoveryRun.filter((row) => row.userId === where.userId); },
    async findFirst({ where }) { return tables.discoveryRun.find((row) => row.id === where.id && row.userId === where.userId) ?? null; },
    async findUnique({ where }) { return tables.discoveryRun.find((row) => row.id === where.id) ?? null; },
    async count({ where }) { return tables.discoveryRun.filter((row) => row.userId === where.userId).length; },
    async update({ where, data }) { const row = tables.discoveryRun.find((r) => r.id === where.id); Object.assign(row, data); return row; },
  };

  const withCounts = (row) => (row ? {
    ...row,
    aliases: tables.alias?.filter((alias) => alias.startupId === row.id) ?? [],
    fundingEvents: tables.fundingEvent.filter((event) => event.startupId === row.id),
    jobs: tables.job.filter((job) => job.startupId === row.id),
    _count: { jobs: tables.job.filter((job) => job.startupId === row.id).length },
  } : null);

  prisma.startup = {
    async findMany({ where } = {}) {
      let rows = tables.startup;
      if (where?.id) rows = rows.filter((row) => row.id === where.id);
      return rows.map((row) => ({ ...row, fundingEvents: [], _count: { jobs: 0 } }));
    },
    async findUnique({ where }) { return withCounts(tables.startup.find((row) => row.id === where.id) ?? null); },
    async create({ data }) { const row = { id: id('st'), createdAt: new Date(), fundingEvents: [], _count: { jobs: 0 }, ...data }; tables.startup.push(row); return row; },
    async update({ where, data }) { return tables.startup.find((r) => r.id === where.id); },
    async count() { return tables.startup.length; },
  };

  const startupFor = (job) => tables.startup.find((row) => row.id === job.startupId) ?? { id: job.startupId, name: 'Unknown' };
  const matchesJob = (row, where = {}) => {
    if (where.startupId && row.startupId !== where.startupId) return false;
    if (where.status && row.status !== where.status) return false;
    return true;
  };

  prisma.job = {
    async findMany({ where } = {}) {
      return tables.job.filter((row) => matchesJob(row, where)).map((row) => ({ ...row, startup: startupFor(row) }));
    },
    async findUnique({ where }) {
      const row = tables.job.find((candidate) => candidate.id === where.id);
      return row ? { ...row, startup: startupFor(row) } : null;
    },
    async count({ where } = {}) { return tables.job.filter((row) => matchesJob(row, where)).length; },
  };

  prisma.savedJob = {
    async upsert({ where, create }) {
      const key = where.userId_jobId;
      const existing = tables.savedJob.find((row) => row.userId === key.userId && row.jobId === key.jobId);
      if (existing) return existing;
      const row = { id: id('sj'), savedAt: new Date(), updatedAt: new Date(), status: 'INTERESTED', notes: null, ...create };
      tables.savedJob.push(row);
      return row;
    },
    async deleteMany({ where }) {
      const before = tables.savedJob.length;
      for (let i = tables.savedJob.length - 1; i >= 0; i -= 1) {
        const row = tables.savedJob[i];
        if (row.userId === where.userId && row.jobId === where.jobId) tables.savedJob.splice(i, 1);
      }
      return { count: before - tables.savedJob.length };
    },
    async findUnique({ where }) {
      const key = where.userId_jobId;
      return tables.savedJob.find((row) => row.userId === key.userId && row.jobId === key.jobId) ?? null;
    },
    async update({ where, data }) {
      const key = where.userId_jobId;
      const row = tables.savedJob.find((r) => r.userId === key.userId && r.jobId === key.jobId);
      Object.assign(row, data);
      return row;
    },
    async findMany({ where, include } = {}) {
      return tables.savedJob
        .filter((row) => row.userId === where.userId)
        .map((row) => (include?.job
          ? { ...row, job: { ...tables.job.find((job) => job.id === row.jobId), startup: startupFor(tables.job.find((job) => job.id === row.jobId) ?? {}) } }
          : row));
    },
    async count({ where }) { return tables.savedJob.filter((row) => row.userId === where.userId).length; },
  };

  prisma.fundingEvent = {
    async findMany() { return tables.fundingEvent; },
    async findUnique({ where }) { return tables.fundingEvent.find((row) => row.id === where.id) ?? null; },
    async count() { return tables.fundingEvent.length; },
  };

  prisma.$queryRaw = async () => [];
  prisma.$transaction = async (arg) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg));
  prisma._tables = tables;
  return prisma;
}

function buildApp({ role = 'USER' } = {}) {
  const config = {
    ...buildTestConfig(),
    discovery: {
      enabled: true,
      maxConcurrency: 2,
      requestTimeoutMs: 5000,
      maxRedirects: 3,
      maxResponseBytes: 1_000_000,
      maxRetries: 3,
      workerPollIntervalMs: 1000,
      leaseDurationMs: 60_000,
      defaultFundingWindowDays: 90,
      userAgent: 'TestBot/1.0',
      fundingFeeds: [],
    },
  };
  const prisma = withDiscoveryDelegates(createFakeKnowledgePrisma());
  const logger = createLogger({ level: 'silent' });
  // The discover module's network layer is never exercised here; fetch failures
  // are handled by the service and are not needed for route tests.
  const discovery = createDiscoveryModule({ prisma, config, logger, fetchImpl: async () => new Response('', { status: 503 }) });

  const app = createApp({
    config,
    logger,
    checkDatabase: async () => {},
    auth: Object.freeze({
      ...createAuthModule({ prisma, config }),
      discovery,
    }),
  });
  return { app, prisma, config, role };
}

// Creates a user and optionally promotes it, using the Prisma delegate rather
// than the fake's internal map so the helper works with any fake wiring.
async function makeUser(prisma, email, role = 'USER') {
  const user = await seedUser(prisma, { email });
  if (role !== 'USER') {
    await prisma.user.update({ where: { id: user.id }, data: { role } });
  }
  return user;
}

test('every discovery route requires authentication', async () => {
  const { app } = buildApp();
  const routes = [
    ['post', '/api/discovery/runs'], ['get', '/api/discovery/runs'], ['get', '/api/discovery/runs/x'],
    ['post', '/api/discovery/runs/x/cancel'], ['get', '/api/discovery/sources'], ['get', '/api/discovery/source-status'],
    ['get', '/api/startups'], ['get', '/api/startups/x'], ['get', '/api/startups/x/funding'], ['get', '/api/startups/x/jobs'],
    ['get', '/api/jobs'], ['get', '/api/jobs/x'], ['post', '/api/jobs/x/save'], ['delete', '/api/jobs/x/save'], ['get', '/api/jobs/saved'],
    ['get', '/api/funding'], ['get', '/api/funding/x'],
  ];
  for (const [method, path] of routes) {
    const response = await request(app)[method](path);
    assert.equal(response.status, 401, `${method.toUpperCase()} ${path} must be protected`);
  }
});

test('a run is accepted, queued and readable by its owner', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'runner@example.test');

  const created = await request(app).post('/api/discovery/runs').set('Authorization', bearerFor(user))
    .send({ fundingWindowDays: 30, locations: ['India'], includeInternships: true });

  assert.equal(created.status, 202);
  assert.equal(created.body.data.run.status, 'QUEUED');
  const runId = created.body.data.run.id;

  const read = await request(app).get(`/api/discovery/runs/${runId}`).set('Authorization', bearerFor(user));
  assert.equal(read.status, 200);
  assert.equal(read.body.data.id, runId);

  const list = await request(app).get('/api/discovery/runs').set('Authorization', bearerFor(user));
  assert.equal(list.status, 200);
  assert.equal(list.body.pagination.total, 1);
});

test('a second run request reuses the active run instead of queueing another', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'dup@example.test');
  const auth = bearerFor(user);

  const first = await request(app).post('/api/discovery/runs').set('Authorization', auth).send({});
  const second = await request(app).post('/api/discovery/runs').set('Authorization', auth).send({});

  assert.equal(first.status, 202);
  assert.equal(second.status, 200);
  assert.equal(second.body.data.reused, true);
  assert.equal(second.body.data.run.id, first.body.data.run.id);
});

test('one user cannot read or cancel another user\'s run', async () => {
  const { app, prisma } = buildApp();
  const alice = await makeUser(prisma, 'alice-run@example.test');
  const bob = await makeUser(prisma, 'bob-run@example.test');

  const created = await request(app).post('/api/discovery/runs').set('Authorization', bearerFor(alice)).send({});
  const runId = created.body.data.run.id;

  const read = await request(app).get(`/api/discovery/runs/${runId}`).set('Authorization', bearerFor(bob));
  assert.equal(read.status, 404);

  const cancel = await request(app).post(`/api/discovery/runs/${runId}/cancel`).set('Authorization', bearerFor(bob));
  assert.equal(cancel.status, 404);

  const list = await request(app).get('/api/discovery/runs').set('Authorization', bearerFor(bob));
  assert.equal(list.body.pagination.total, 0);
});

test('run filters are validated', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'filters@example.test');
  const auth = bearerFor(user);

  const bad = await request(app).post('/api/discovery/runs').set('Authorization', auth)
    .send({ fundingWindowDays: 9999 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
});

test('manual startup creation requires an administrator', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'plain@example.test');

  const denied = await request(app).post('/api/discovery/startups').set('Authorization', bearerFor(user))
    .send({ name: 'Acme' });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'FORBIDDEN');
});

test('an administrator can add a startup manually', async () => {
  const { app, prisma } = buildApp();
  const admin = await makeUser(prisma, 'admin@example.test', 'ADMIN');

  const created = await request(app).post('/api/discovery/startups').set('Authorization', bearerFor(admin))
    .send({ name: 'Acme AI', website: 'https://acme.ai', industry: 'AI' });

  assert.equal(created.status, 201);
  assert.equal(created.body.data.name, 'Acme AI');
  assert.equal(created.body.data.website, 'https://acme.ai');
});

test('manual startup rejects a non-http website', async () => {
  const { app, prisma } = buildApp();
  const admin = await makeUser(prisma, 'admin2@example.test', 'ADMIN');

  const response = await request(app).post('/api/discovery/startups').set('Authorization', bearerFor(admin))
    .send({ name: 'Evil', website: 'javascript:alert(1)' });
  assert.equal(response.status, 400);
});

test('source listing never exposes secrets', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'sources@example.test');

  const response = await request(app).get('/api/discovery/sources').set('Authorization', bearerFor(user));
  assert.equal(response.status, 200);
  assert.doesNotMatch(JSON.stringify(response.body), /api[_-]?key|token|secret/i);
});

test('job listing defaults to open jobs and returns verification timestamps', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'jobs@example.test');
  prisma._tables.job.push({
    id: 'job-1', startupId: 'st-1', title: 'ML Intern', status: 'OPEN', employmentType: 'INTERNSHIP',
    workMode: 'REMOTE', atsProvider: 'GREENHOUSE', sourceUrl: 'https://x/1', lastVerifiedAt: new Date(),
    firstSeenAt: new Date(), lastSeenAt: new Date(),
  });
  prisma._tables.job.push({
    id: 'job-2', startupId: 'st-1', title: 'Closed Role', status: 'CLOSED', employmentType: 'FULL_TIME',
    workMode: 'ONSITE', atsProvider: 'GREENHOUSE', sourceUrl: 'https://x/2', lastVerifiedAt: new Date(),
    firstSeenAt: new Date(), lastSeenAt: new Date(),
  });

  const response = await request(app).get('/api/jobs').set('Authorization', bearerFor(user));
  assert.equal(response.status, 200);
  assert.equal(response.body.items.length, 1, 'closed jobs are excluded by default');
  assert.ok('lastVerifiedAt' in response.body.items[0]);
});

test('saving a job is idempotent and user-scoped', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'saver@example.test');
  prisma._tables.job.push({
    id: 'job-9', startupId: 'st-1', title: 'Backend Intern', status: 'OPEN', employmentType: 'INTERNSHIP',
    workMode: 'REMOTE', atsProvider: 'LEVER', sourceUrl: 'https://x/9', lastVerifiedAt: new Date(),
    firstSeenAt: new Date(), lastSeenAt: new Date(),
  });
  const auth = bearerFor(user);

  await request(app).post('/api/jobs/job-9/save').set('Authorization', auth).send({ notes: 'Great fit' }).expect(200);
  const again = await request(app).post('/api/jobs/job-9/save').set('Authorization', auth).send({});
  assert.equal(again.status, 200);

  const saved = await request(app).get('/api/jobs/saved').set('Authorization', auth);
  assert.equal(saved.body.items.length, 1);
  assert.equal(saved.body.items[0].job.title, 'Backend Intern');
});

test('a user cannot see or remove another user\'s saved job', async () => {
  const { app, prisma } = buildApp();
  const alice = await makeUser(prisma, 'alice-save@example.test');
  const bob = await makeUser(prisma, 'bob-save@example.test');
  prisma._tables.job.push({
    id: 'job-5', startupId: 'st-1', title: 'Role', status: 'OPEN', employmentType: 'FULL_TIME',
    workMode: 'ONSITE', atsProvider: 'ASHBY', sourceUrl: 'https://x/5', lastVerifiedAt: new Date(),
    firstSeenAt: new Date(), lastSeenAt: new Date(),
  });

  await request(app).post('/api/jobs/job-5/save').set('Authorization', bearerFor(alice)).send({}).expect(200);

  const bobSaved = await request(app).get('/api/jobs/saved').set('Authorization', bearerFor(bob));
  assert.equal(bobSaved.body.items.length, 0);

  const bobDelete = await request(app).delete('/api/jobs/job-5/save').set('Authorization', bearerFor(bob));
  assert.equal(bobDelete.status, 404, 'Bob cannot delete Alice\'s saved job');

  const aliceSaved = await request(app).get('/api/jobs/saved').set('Authorization', bearerFor(alice));
  assert.equal(aliceSaved.body.items.length, 1, 'Alice\'s saved job is intact');
});

test('saving a job that does not exist is a 404', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'missing@example.test');
  const response = await request(app).post('/api/jobs/does-not-exist/save').set('Authorization', bearerFor(user)).send({});
  assert.equal(response.status, 404);
});

test('unknown discovery identifiers return 404', async () => {
  const { app, prisma } = buildApp();
  const user = await makeUser(prisma, 'missing2@example.test');
  const auth = bearerFor(user);

  assert.equal((await request(app).get('/api/startups/nope').set('Authorization', auth)).status, 404);
  assert.equal((await request(app).get('/api/jobs/nope').set('Authorization', auth)).status, 404);
  assert.equal((await request(app).get('/api/funding/nope').set('Authorization', auth)).status, 404);
});
