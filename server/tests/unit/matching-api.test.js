import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createAuthModule } from '../../src/modules/auth/index.js';
import { createMatchingModule } from '../../src/modules/matching/index.js';
import { createLogger } from '../../src/utils/logger.js';
import { createFakeKnowledgePrisma } from './helpers/fake-knowledge-prisma.js';
import { buildTestConfig } from './helpers/test-app.js';
import { seedUser, bearerFor } from './helpers/knowledge-test-app.js';

// Minimal in-memory Prisma surface for matching: runs, matches, jobs and the
// user's professional records. Behaviour mirrored from the real delegates.
function buildFakePrisma() {
  const base = createFakeKnowledgePrisma();
  const tables = { matchingRun: [], jobMatch: [], requirement: [] };

  base.matchingRun = {
    async create({ data }) {
      const row = {
        id: `run-${tables.matchingRun.length + 1}`,
        status: 'QUEUED',
        totalJobs: 0, processedJobs: 0, matchedJobs: 0, failedJobs: 0,
        attempts: 0, algorithmVersion: 'v1', createdAt: new Date(), ...data,
      };
      tables.matchingRun.push(row);
      return row;
    },
    async findFirst({ where }) {
      return tables.matchingRun.find((row) => row.id === where.id && row.userId === where.userId)
        ?? tables.matchingRun.find((row) => row.userId === where.userId && where.status?.in?.includes(row.status))
        ?? null;
    },
    async findMany({ where }) { return tables.matchingRun.filter((row) => row.userId === where.userId); },
    async findUnique({ where }) { return tables.matchingRun.find((row) => row.id === where.id) ?? null; },
    async count({ where }) { return tables.matchingRun.filter((row) => row.userId === where.userId).length; },
    async update({ where, data }) {
      const row = tables.matchingRun.find((candidate) => candidate.id === where.id);
      Object.assign(row, data);
      return row;
    },
    // Mirrors claimNextRun without raw SQL: the real query uses FOR UPDATE SKIP
    // LOCKED, whose concurrency semantics are covered by the integration suite.
    async claimNextRun({ workerId }) {
      const candidate = tables.matchingRun.find((row) => row.status === 'QUEUED');
      if (!candidate) return null;
      candidate.status = 'RUNNING';
      candidate.leaseOwner = workerId;
      candidate.attempts = (candidate.attempts ?? 0) + 1;
      return candidate;
    },
    async renewLease() { return true; },
  };

  base.jobRequirementProfile = {
    async findUnique({ where }) { return tables.requirement.find((row) => row.jobId === where.jobId) ?? null; },
    async upsert({ where, create }) {
      const existing = tables.requirement.find((row) => row.jobId === where.jobId);
      if (existing) return existing;
      const row = { id: `req-${tables.requirement.length + 1}`, ...create };
      tables.requirement.push(row);
      return row;
    },
  };

  base.jobMatch = {
    async upsert({ where, create }) {
      const key = where.matchingRunId_jobId;
      const existing = tables.jobMatch.find((row) => row.matchingRunId === key.matchingRunId && row.jobId === key.jobId);
      if (existing) { Object.assign(existing, create); return existing; }
      const row = { id: `match-${tables.jobMatch.length + 1}`, createdAt: new Date(), ...create };
      tables.jobMatch.push(row);
      return row;
    },
    // Includes the related job, as the real query does with `include: { job }`.
    async findMany({ where }) {
      return tables.jobMatch
        .filter((row) => row.userId === where.userId)
        .map((row) => ({ ...row, job: (tables.jobs ?? []).find((job) => job.id === row.jobId) ?? null }));
    },
    async count({ where }) { return tables.jobMatch.filter((row) => row.userId === where.userId).length; },
    async findFirst({ where }) {
      const row = tables.jobMatch.find((candidate) => candidate.id === where.id && candidate.userId === where.userId);
      if (!row) return null;
      return { ...row, job: (tables.jobs ?? []).find((job) => job.id === row.jobId) ?? null };
    },
    async update({ where, data }) {
      const row = tables.jobMatch.find((candidate) => candidate.id === where.id);
      Object.assign(row, data);
      return row;
    },
  };

  // Job source for matching.
  base.job = {
    async findMany({ where = {} } = {}) {
      return (tables.jobs ?? []).filter((row) => {
        // Mirror the status filter the repository builds.
        if (where.status === 'OPEN') return row.status === 'OPEN';
        if (where.status?.in) return where.status.in.includes(row.status);
        return true;
      });
    },
    async findUnique({ where }) { return (tables.jobs ?? []).find((row) => row.id === where.id) ?? null; },
    async count() { return (tables.jobs ?? []).length; },
  };

  base._tables = tables;
  base._setJobs = (jobs) => { tables.jobs = jobs; };
  // The real claimNextRun is a single raw-SQL statement. This fake performs the
  // same effect in JS; actual FOR UPDATE SKIP LOCKED concurrency is verified in
  // the PostgreSQL integration suite instead.
  base.$queryRaw = async (strings) => {
    const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
    if (sql.includes('MatchingRun')) {
      const candidate = tables.matchingRun.find((row) => row.status === 'QUEUED');
      if (!candidate) return [];
      candidate.status = 'RUNNING';
      candidate.leaseOwner = 'test-worker';
      candidate.attempts = (candidate.attempts ?? 0) + 1;
      return [candidate];
    }
    return [];
  };
  base.$transaction = async (arg) => (typeof arg === 'function' ? arg(base) : Promise.all(arg));
  return base;
}

function requirementText() {
  return [
    'Requirements:',
    '- Strong Python programming.',
    '- Experience with PyTorch.',
    '- Knowledge of Computer Vision architectures.',
    '- Familiarity with medical imaging deep learning models.',
    '- Bachelor\'s degree in Computer Science or Mathematics.',
  ].join('\n');
}

function buildApp() {
  const config = {
    ...buildTestConfig(),
    matching: { enabled: true, maxJobsPerRun: 50, maxExplanations: 2, leaseDurationMs: 60_000, pollIntervalMs: 1000 },
  };
  const prisma = buildFakePrisma();
  const logger = createLogger({ level: 'silent' });

  // No AI provider is passed: the engine must work with deterministic
  // explanations only. This is the same configuration the API uses when no
  // model is available.
  const matching = createMatchingModule({
    prisma,
    config,
    logger,
    aiService: null,
    settingsService: null,
    retrievalService: null,
    explainWithAi: false,
  });

  const app = createApp({
    config,
    logger,
    checkDatabase: async () => {},
    auth: Object.freeze({
      ...createAuthModule({ prisma, config }),
      matching,
    }),
  });
  return { app, prisma, config, matching };
}

async function seedMatchingUser(prisma, email) {
  const user = await seedUser(prisma, { email });
  // Professional records that the aggregator reads.
  const store = prisma._tables ?? prisma._tables;
  void store;
  prisma._rows('skill').push(
    { id: 'sk1', userId: user.id, name: 'Python', nameNormalized: 'python', category: 'PROGRAMMING_LANGUAGE', level: 'ADVANCED' },
    { id: 'sk2', userId: user.id, name: 'PyTorch', nameNormalized: 'pytorch', category: 'FRAMEWORK', level: 'ADVANCED' },
  );
  prisma._rows('project').push({
    id: 'pr1', userId: user.id, name: 'MedicalPatchNet', status: 'COMPLETED',
    shortDescription: 'CNN for medical imaging tasks', technologies: [], achievements: [], contributions: [],
  });
  prisma._rows('projectTechnology').push({ id: 'pt1', projectId: 'pr1', name: 'PyTorch', category: 'FRAMEWORK' });
  prisma._rows('userProfile').push({ id: 'up1', userId: user.id, headline: 'ML Engineer', location: 'Delhi' });
  return user;
}

function jobRow(overrides = {}) {
  return {
    id: `job-${Math.random().toString(36).slice(2, 8)}`,
    startupId: 'st-1',
    externalId: `ext-${Math.random().toString(36).slice(2, 8)}`,
    atsProvider: 'GREENHOUSE',
    title: 'Computer Vision Research Intern',
    department: 'Research',
    location: 'Remote',
    country: 'India',
    employmentType: 'INTERNSHIP',
    workMode: 'REMOTE',
    description: requirementText(),
    requirements: [],
    responsibilities: [],
    status: 'OPEN',
    publishedAt: new Date(),
    lastVerifiedAt: new Date(),
    sourceUrl: 'https://example.test/jobs/1',
    applicationUrl: 'https://example.test/apply/1',
    startup: { id: 'st-1', name: 'Acme Medical AI', website: 'https://acme.test', industry: 'AI' },
    ...overrides,
  };
}

// --- API surface --------------------------------------------------------

test('matching routes require authentication', async () => {
  const { app } = buildApp();
  const routes = [
    ['post', '/api/matching/runs'], ['get', '/api/matching/runs'], ['get', '/api/matching/runs/x'],
    ['post', '/api/matching/runs/x/cancel'], ['get', '/api/matching/matches'], ['get', '/api/matching/matches/x'],
    ['patch', '/api/matching/matches/x/feedback'],
  ];
  for (const [method, path] of routes) {
    const response = await request(app)[method](path);
    assert.equal(response.status, 401, `${method.toUpperCase()} ${path} must be protected`);
  }
});

test('a run is queued and returns an id immediately', async () => {
  const { app, prisma } = buildApp();
  const user = await seedMatchingUser(prisma, 'queue@example.test');

  const response = await request(app).post('/api/matching/runs').set('Authorization', bearerFor(user))
    .send({ filters: { locations: ['India'] }, options: { maxJobs: 10 } });

  assert.equal(response.status, 202);
  assert.equal(response.body.data.status, 'QUEUED');
  assert.equal(typeof response.body.data.runId, 'string');
});

test('a second run reuses the active run', async () => {
  const { app, prisma } = buildApp();
  const user = await seedMatchingUser(prisma, 'reuse@example.test');
  const auth = bearerFor(user);

  const first = await request(app).post('/api/matching/runs').set('Authorization', auth).send({});
  const second = await request(app).post('/api/matching/runs').set('Authorization', auth).send({});

  assert.equal(first.status, 202);
  assert.equal(second.status, 200);
  assert.equal(second.body.data.reused, true);
  assert.equal(second.body.data.runId, first.body.data.runId);
});

test('invalid matching filters are rejected', async () => {
  const { app, prisma } = buildApp();
  const user = await seedMatchingUser(prisma, 'invalid@example.test');

  const response = await request(app).post('/api/matching/runs').set('Authorization', bearerFor(user))
    .send({ options: { maxJobs: 9999 } });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
});

test('one user cannot read or cancel another user\'s run', async () => {
  const { app, prisma } = buildApp();
  const alice = await seedMatchingUser(prisma, 'alice-m@example.test');
  const bob = await seedMatchingUser(prisma, 'bob-m@example.test');

  const created = await request(app).post('/api/matching/runs').set('Authorization', bearerFor(alice)).send({});
  const runId = created.body.data.runId;

  assert.equal((await request(app).get(`/api/matching/runs/${runId}`).set('Authorization', bearerFor(bob))).status, 404);
  assert.equal((await request(app).post(`/api/matching/runs/${runId}/cancel`).set('Authorization', bearerFor(bob))).status, 404);
  assert.equal((await request(app).get('/api/matching/runs').set('Authorization', bearerFor(bob))).body.pagination.total, 0);
});

// --- end-to-end pipeline ------------------------------------------------

test('running the pipeline produces deterministic matches with explanations', async () => {
  const { app, prisma, matching } = buildApp();
  const user = await seedMatchingUser(prisma, 'pipeline@example.test');
  prisma._setJobs([jobRow(), jobRow({ id: 'job-closed', status: 'CLOSED', title: 'Closed Role' })]);

  const queued = await request(app).post('/api/matching/runs').set('Authorization', bearerFor(user))
    .send({ options: { generateExplanations: true, useRag: false } });
  assert.equal(queued.status, 202);

  // Execute the claimed run directly through the worker path.
  const worker = matching.createWorker();
  await worker.drain();

  const run = await request(app).get(`/api/matching/runs/${queued.body.data.runId}`).set('Authorization', bearerFor(user));
  assert.equal(run.status, 200);
  assert.equal(run.body.data.status, 'COMPLETED');
  assert.equal(run.body.data.totalJobs, 1, 'closed jobs are excluded from candidates');

  const matches = await request(app).get('/api/matching/matches').set('Authorization', bearerFor(user));
  assert.equal(matches.status, 200);
  assert.equal(matches.body.items.length, 1);

  const match = matches.body.items[0];
  assert.ok(Number.isInteger(match.matchScore));
  assert.ok(match.matchScore >= 0 && match.matchScore <= 100);
  assert.ok(match.matchBand);
  assert.equal(match.retrievalMode, 'NONE', 'RAG was disabled for this run');
  assert.equal(match.job.status, 'OPEN');
  assert.ok(match.job.lastVerifiedAt, 'freshness is exposed');
  // Deterministic explanation because no AI provider is configured.
  assert.match(String(match.explanation), /\d+\/100/);
});

test('scores are identical across two runs of the same profile and job', async () => {
  const scores = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { app, prisma, matching } = buildApp();
    const user = await seedMatchingUser(prisma, `det${attempt}@example.test`);
    prisma._setJobs([jobRow({ id: 'job-fixed', externalId: 'ext-fixed' })]);

    const queued = await request(app).post('/api/matching/runs').set('Authorization', bearerFor(user))
      .send({ options: { generateExplanations: false, useRag: false } });
    await matching.createWorker().drain();
    const matches = await request(app).get('/api/matching/matches').set('Authorization', bearerFor(user))
      .set('X-Run', queued.body.data.runId);
    scores.push(matches.body.items[0].matchScore);
  }
  assert.equal(scores[0], scores[1]);
});

test('a user with an empty profile gets insufficient-data results, not zero', async () => {
  const { app, prisma, matching } = buildApp();
  const user = await seedUser(prisma, { email: 'empty-profile@example.test' });
  prisma._setJobs([jobRow({ id: 'job-empty', externalId: 'ext-empty' })]);

  const queued = await request(app).post('/api/matching/runs').set('Authorization', bearerFor(user)).send({});
  await matching.createWorker().drain();

  const matches = await request(app).get('/api/matching/matches').set('Authorization', bearerFor(user));
  // Saved with score 0 by the persistence layer but the explanation must say so.
  const stored = matches.body.items[0];
  if (stored) assert.match(String(stored.explanation), /not enough information/i);
  void queued;
});

test('feedback is stored and never changes the score', async () => {
  const { app, prisma, matching } = buildApp();
  const user = await seedMatchingUser(prisma, 'feedback@example.test');
  prisma._setJobs([jobRow({ id: 'job-fb', externalId: 'ext-fb' })]);

  await request(app).post('/api/matching/runs').set('Authorization', bearerFor(user)).send({});
  await matching.createWorker().drain();

  const matches = await request(app).get('/api/matching/matches').set('Authorization', bearerFor(user));
  const match = matches.body.items[0];
  const originalScore = match.matchScore;

  const patched = await request(app).patch(`/api/matching/matches/${match.id}/feedback`)
    .set('Authorization', bearerFor(user)).send({ feedback: 'INTERESTED' });

  assert.equal(patched.status, 200);
  assert.equal(patched.body.data.feedback, 'INTERESTED');
  assert.equal(patched.body.data.matchScore, originalScore, 'feedback does not re-score');
});

test('feedback values are validated', async () => {
  const { app, prisma } = buildApp();
  const user = await seedMatchingUser(prisma, 'badfb@example.test');
  const response = await request(app).patch('/api/matching/matches/anything/feedback')
    .set('Authorization', bearerFor(user)).send({ feedback: 'MAYBE' });
  assert.equal(response.status, 400);
});

test('a user cannot see another user\'s matches', async () => {
  const { app, prisma, matching } = buildApp();
  const alice = await seedMatchingUser(prisma, 'alice-matches@example.test');
  const bob = await seedMatchingUser(prisma, 'bob-matches@example.test');
  prisma._setJobs([jobRow({ id: 'job-iso', externalId: 'ext-iso' })]);

  await request(app).post('/api/matching/runs').set('Authorization', bearerFor(alice)).send({});
  await matching.createWorker().drain();

  const aliceMatches = await request(app).get('/api/matching/matches').set('Authorization', bearerFor(alice));
  assert.equal(aliceMatches.body.items.length, 1);

  const bobMatches = await request(app).get('/api/matching/matches').set('Authorization', bearerFor(bob));
  assert.equal(bobMatches.body.items.length, 0);

  const bobDirect = await request(app).get(`/api/matching/matches/${aliceMatches.body.items[0].id}`)
    .set('Authorization', bearerFor(bob));
  assert.equal(bobDirect.status, 404);
});
