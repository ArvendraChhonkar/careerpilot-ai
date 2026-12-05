import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createJobSyncService,
  nextStatusForMisses,
  STALE_AFTER_MISSES,
  CLOSED_AFTER_MISSES,
} from '../../src/modules/discovery/jobs/job-sync.service.js';
import { createDiscoveryWorker } from '../../src/modules/discovery/worker.js';

// --- status thresholds ---------------------------------------------------

test('a job is never closed after a single missed sync', () => {
  assert.equal(nextStatusForMisses({ currentStatus: 'OPEN', consecutiveMissingCount: 1 }), 'OPEN');
  assert.equal(nextStatusForMisses({ currentStatus: 'OPEN', consecutiveMissingCount: STALE_AFTER_MISSES - 1 }), 'OPEN');
});

test('a job becomes STALE before it is CLOSED', () => {
  assert.equal(nextStatusForMisses({ currentStatus: 'OPEN', consecutiveMissingCount: STALE_AFTER_MISSES }), 'STALE');
  assert.equal(nextStatusForMisses({ currentStatus: 'STALE', consecutiveMissingCount: CLOSED_AFTER_MISSES - 1 }), 'STALE');
  assert.equal(nextStatusForMisses({ currentStatus: 'STALE', consecutiveMissingCount: CLOSED_AFTER_MISSES }), 'CLOSED');
});

test('a closed job stays closed', () => {
  assert.equal(nextStatusForMisses({ currentStatus: 'CLOSED', consecutiveMissingCount: 0 }), 'CLOSED');
});

// --- sync behaviour ------------------------------------------------------

function harness({ fetchImpl, jobs = [] } = {}) {
  const rows = new Map(jobs.map((job) => [`${job.atsProvider}:${job.externalId}`, job]));
  const repository = {
    async upsertJob({ startupId, job, seenAt, verifiedAt }) {
      const key = `${job.atsProvider}:${job.externalId}`;
      const existing = rows.get(key);
      const row = existing
        ? { ...existing, ...job, lastSeenAt: seenAt, lastVerifiedAt: verifiedAt, consecutiveMissingCount: 0, status: 'OPEN' }
        : { id: key, startupId, ...job, lastSeenAt: seenAt, lastVerifiedAt: verifiedAt, consecutiveMissingCount: 0, status: 'OPEN' };
      rows.set(key, row);
      return { job: row, created: !existing };
    },
    async listJobIdsForStartup() {
      return [...rows.values()].map((row) => ({ id: row.id, externalId: row.externalId, atsProvider: row.atsProvider, status: row.status, consecutiveMissingCount: row.consecutiveMissingCount }));
    },
    async incrementMissing(ids) {
      for (const id of ids) {
        const row = [...rows.values()].find((candidate) => candidate.id === id);
        if (row) row.consecutiveMissingCount += 1;
      }
      return { count: ids.length };
    },
    async setJobStatus(id, { status, closedAt }) {
      const row = [...rows.values()].find((candidate) => candidate.id === id);
      if (row) { row.status = status; row.closedAt = closedAt; }
      return row;
    },
  };

  const service = createJobSyncService({
    repository,
    fetchImpl,
    logger: { warn() {}, info() {} },
    userAgent: 'test',
    timeoutMs: 5000,
    maxResponseBytes: 2_000_000,
    maxRedirects: 2,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    now: () => new Date('2026-12-05T00:00:00Z'),
  });
  return { service, rows };
}

const startup = { id: 's1', atsProvider: 'GREENHOUSE', atsBoardToken: 'acme', careersUrl: 'https://boards.greenhouse.io/acme' };
const ghResponse = (jobs, meta) => async () => new Response(JSON.stringify({ jobs, ...(meta ? { meta } : {}) }), {
  status: 200,
  headers: { 'content-type': 'application/json' },
});

test('a successful sync creates jobs and marks them open', async () => {
  const { service, rows } = harness({
    fetchImpl: ghResponse([
      { id: 1, title: 'ML Intern', location: { name: 'Remote' }, absolute_url: 'https://x/1' },
      { id: 2, title: 'Backend Intern', location: { name: 'India' }, absolute_url: 'https://x/2' },
    ]),
  });

  const result = await service.syncStartup(startup);
  assert.equal(result.created, 2);
  assert.equal(rows.size, 2);
  assert.ok([...rows.values()].every((row) => row.status === 'OPEN'));
  assert.ok([...rows.values()].every((row) => row.lastVerifiedAt instanceof Date));
});

test('a failed fetch never changes job status', async () => {
  const { service, rows } = harness({
    fetchImpl: async () => new Response('boom', { status: 500 }),
    jobs: [{ id: 'GREENHOUSE:1', atsProvider: 'GREENHOUSE', externalId: '1', status: 'OPEN', consecutiveMissingCount: 0 }],
  });

  const result = await service.syncStartup(startup);
  assert.equal(result.failed, true);
  assert.equal(rows.get('GREENHOUSE:1').status, 'OPEN', 'status untouched');
  assert.equal(rows.get('GREENHOUSE:1').consecutiveMissingCount, 0, 'counter untouched');
});

test('a rate-limited response never marks jobs closed', async () => {
  const { service, rows } = harness({
    fetchImpl: async () => new Response('slow down', { status: 429 }),
    jobs: [{ id: 'GREENHOUSE:1', atsProvider: 'GREENHOUSE', externalId: '1', status: 'OPEN', consecutiveMissingCount: 0 }],
  });

  await service.syncStartup(startup);
  assert.equal(rows.get('GREENHOUSE:1').status, 'OPEN');
  assert.equal(rows.get('GREENHOUSE:1').consecutiveMissingCount, 0);
});

test('an incomplete page does not count missing jobs', async () => {
  // meta.total says 10 but only 1 job was returned: a partial response.
  const { service, rows } = harness({
    fetchImpl: ghResponse([{ id: 1, title: 'Present', location: { name: 'Remote' }, absolute_url: 'https://x/1' }], { total: 10 }),
    jobs: [
      { id: 'GREENHOUSE:1', atsProvider: 'GREENHOUSE', externalId: '1', status: 'OPEN', consecutiveMissingCount: 0 },
      { id: 'GREENHOUSE:2', atsProvider: 'GREENHOUSE', externalId: '2', status: 'OPEN', consecutiveMissingCount: 0 },
    ],
  });

  const result = await service.syncStartup(startup);
  assert.equal(result.complete, false);
  assert.equal(result.markedMissing, 0, 'a partial page must not imply removal');
  assert.equal(rows.get('GREENHOUSE:2').consecutiveMissingCount, 0);
});

test('a complete sync counts a missing job and it goes stale before closed', async () => {
  const { service, rows } = harness({
    fetchImpl: ghResponse([{ id: 1, title: 'Present', location: { name: 'Remote' }, absolute_url: 'https://x/1' }], { total: 1 }),
    jobs: [{ id: 'GREENHOUSE:2', atsProvider: 'GREENHOUSE', externalId: '2', status: 'OPEN', consecutiveMissingCount: 0 }],
  });

  await service.syncStartup(startup);
  assert.equal(rows.get('GREENHOUSE:2').consecutiveMissingCount, 1);

  let counts = await service.applyStatusThresholds('s1');
  assert.equal(rows.get('GREENHOUSE:2').status, 'OPEN', 'one miss is not enough');
  assert.deepEqual(counts, { stale: 0, closed: 0 });

  // A second complete sync marks it STALE, not CLOSED.
  await service.syncStartup(startup);
  counts = await service.applyStatusThresholds('s1');
  assert.equal(rows.get('GREENHOUSE:2').status, 'STALE');
  assert.equal(counts.stale, 1);
});

test('a job seen again is reopened and its miss counter reset', async () => {
  const present = [{ id: 1, title: 'Back Again', location: { name: 'Remote' }, absolute_url: 'https://x/1' }];
  const { service, rows } = harness({
    fetchImpl: ghResponse(present, { total: 1 }),
    jobs: [{ id: 'GREENHOUSE:1', atsProvider: 'GREENHOUSE', externalId: '1', status: 'STALE', consecutiveMissingCount: 3 }],
  });

  await service.syncStartup(startup);
  assert.equal(rows.get('GREENHOUSE:1').status, 'OPEN');
  assert.equal(rows.get('GREENHOUSE:1').consecutiveMissingCount, 0);
});

test('a startup with no detectable ATS is skipped, not failed', async () => {
  const { service } = harness({ fetchImpl: ghResponse([]) });
  const result = await service.syncStartup({ id: 's2', careersUrl: 'https://example.com/careers' });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'NO_ATS');
});

// --- worker --------------------------------------------------------------

function workerHarness({ runs, failOn = null }) {
  const state = { runs: runs.map((run) => ({ ...run })), attempts: 0, executed: [] };
  const repository = {
    async claimNextRun() {
      const index = state.runs.findIndex((run) => run.status === 'QUEUED');
      if (index === -1) return null;
      const run = state.runs[index];
      run.status = 'RUNNING';
      run.attempts = (run.attempts ?? 0) + 1;
      return run;
    },
    async updateRun(id, data) {
      const run = state.runs.find((candidate) => candidate.id === id);
      Object.assign(run, data);
      return run;
    },
    async renewLease() { return true; },
  };

  const runService = {
    async executeRun(run) {
      state.executed.push(run.id);
      if (failOn && failOn(run)) throw Object.assign(new Error('boom'), { code: 'RUN_FAILED' });
      const target = state.runs.find((candidate) => candidate.id === run.id);
      target.status = 'COMPLETED';
      return { status: 'COMPLETED' };
    },
  };

  const worker = createDiscoveryWorker({
    repository,
    runService,
    logger: { info() {}, warn() {}, error() {} },
    pollIntervalMs: 10,
    leaseDurationMs: 60_000,
    maxAttempts: 3,
    workerId: 'test-worker',
  });
  return { worker, state, repository };
}

test('the worker claims and completes a queued run', async () => {
  const { worker, state } = workerHarness({ runs: [{ id: 'r1', status: 'QUEUED' }] });
  const processed = await worker.drain();

  assert.equal(processed, 1);
  assert.equal(state.runs[0].status, 'COMPLETED');
  assert.deepEqual(state.executed, ['r1']);
});

test('the worker returns immediately when the queue is empty', async () => {
  const { worker } = workerHarness({ runs: [] });
  assert.equal(await worker.drain(), 0);
});

test('a failed run is requeued with backoff while attempts remain', async () => {
  const { worker, state } = workerHarness({ runs: [{ id: 'r1', status: 'QUEUED' }], failOn: () => true });
  await worker.drain();

  const run = state.runs[0];
  assert.equal(run.status, 'QUEUED', 'requeued for a later attempt');
  assert.equal(run.lastErrorCode, 'RUN_FAILED');
  assert.ok(run.nextAttemptAt instanceof Date);
});

test('a run that exhausts its attempts is marked FAILED', async () => {
  const { worker, state } = workerHarness({ runs: [{ id: 'r1', status: 'QUEUED', attempts: 2 }], failOn: () => true });
  await worker.drain();

  assert.equal(state.runs[0].status, 'FAILED');
  assert.ok(state.runs[0].completedAt instanceof Date);
});

test('the worker processes multiple queued runs in order', async () => {
  const { worker, state } = workerHarness({ runs: [{ id: 'r1', status: 'QUEUED' }, { id: 'r2', status: 'QUEUED' }] });
  assert.equal(await worker.drain(), 2);
  assert.deepEqual(state.executed, ['r1', 'r2']);
});

test('stopping the worker prevents further claims', async () => {
  const { worker } = workerHarness({ runs: [{ id: 'r1', status: 'QUEUED' }] });
  await worker.stop();
  assert.equal(worker.isRunning(), false);
});
