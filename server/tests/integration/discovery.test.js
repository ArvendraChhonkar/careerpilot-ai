import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parseConfig } from '../../src/config/env.js';
import { createDiscoveryRepository } from '../../src/modules/discovery/discovery.repository.js';
import { createDiscoveryQueryRepository } from '../../src/modules/discovery/discovery-query.repository.js';

// Verifies the Phase 5 migration and the queries that depend on real database
// behaviour: atomic claiming, unique constraints, cascade deletes and the
// status rules. Skipped when no database is configured.
const databaseUrl = process.env.DATABASE_URL;
const skip = !databaseUrl && 'Set server/.env (DATABASE_URL, ACCESS_TOKEN_SECRET) to run database integration tests';

const runId = randomUUID().slice(0, 8);
let prisma;
let repository;
let queryRepository;
const createdUserIds = [];

before(async () => {
  if (skip) return;
  parseConfig();
  prisma = new PrismaClient();
  await prisma.$connect();
  repository = createDiscoveryRepository({ prisma });
  queryRepository = createDiscoveryQueryRepository({ prisma });
});

after(async () => {
  if (skip || !prisma) return;
  // Discovery rows are public; users own runs and saved jobs and cascade.
  await prisma.discoveryRun.deleteMany({ where: { userId: { in: createdUserIds } } });
  await prisma.savedJob.deleteMany({ where: { userId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.startup.deleteMany({ where: { slug: { startsWith: `it-${runId}` } } });
  await prisma.$disconnect();
});

async function makeUser() {
  const id = randomUUID();
  await prisma.user.create({
    data: { id, email: `disc-${randomUUID().slice(0, 8)}@it-${runId}.test`, displayName: 'Discovery IT', passwordHash: 'x' },
  });
  createdUserIds.push(id);
  return id;
}

async function makeStartup(name, extra = {}) {
  return prisma.startup.create({
    data: { name, slug: `it-${runId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, ...extra },
  });
}

test('the Phase 5 migration created every discovery table', { skip }, async () => {
  const rows = await prisma.$queryRaw`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('Startup','StartupAlias','FundingEvent','FundingEvidence','SourceItem',
                         'DiscoverySource','Job','SavedJob','DiscoveryRun')
  `;
  assert.equal(rows.length, 9);

  // The hand-written expression indexes exist too.
  const indexes = await prisma.$queryRaw`
    SELECT indexname FROM pg_indexes
    WHERE tablename IN ('Job','Startup','DiscoveryRun') AND indexname LIKE '%_lower_idx' OR indexname = 'DiscoveryRun_claim_idx'
  `;
  assert.ok(indexes.length >= 3, 'expression and claim indexes are present');
});

test('claiming a run is atomic and skips an already-claimed row', { skip }, async () => {
  const userId = await makeUser();
  const run = await prisma.discoveryRun.create({ data: { userId, filters: {} } });

  const first = await repository.claimNextRun({ workerId: 'w1', leaseMs: 60_000, now: new Date() });
  assert.ok(first, 'the queued run is claimable');
  assert.equal(first.id, run.id);
  assert.equal(first.status, 'RUNNING');

  // A second worker must not get the same run.
  const second = await repository.claimNextRun({ workerId: 'w2', leaseMs: 60_000, now: new Date() });
  assert.equal(second, null);
});

test('an expired lease can be reclaimed after a crash', { skip }, async () => {
  const userId = await makeUser();
  const stale = new Date(Date.now() - 120_000);
  const run = await prisma.discoveryRun.create({
    data: { userId, status: 'RUNNING', leaseOwner: 'dead-worker', leaseExpiresAt: stale, filters: {} },
  });

  const reclaimed = await repository.claimNextRun({ workerId: 'w3', leaseMs: 60_000, now: new Date() });
  assert.equal(reclaimed?.id, run.id, 'the expired lease is reclaimable');
  assert.equal(reclaimed.leaseOwner, 'w3');
});

test('a run scheduled for a later retry is not claimed early', { skip }, async () => {
  const userId = await makeUser();
  await prisma.discoveryRun.create({
    data: { userId, status: 'QUEUED', nextAttemptAt: new Date(Date.now() + 60_000), filters: {} },
  });

  const claimed = await repository.claimNextRun({ workerId: 'w4', leaseMs: 60_000, now: new Date() });
  assert.equal(claimed, null, 'backoff is respected');
});

test('a job is unique per company, provider and external id', { skip }, async () => {
  const startup = await makeStartup('UniqueCo');
  const job = {
    externalId: 'ext-1',
    title: 'ML Intern',
    department: null,
    location: 'Remote',
    country: 'India',
    employmentType: 'INTERNSHIP',
    workMode: 'REMOTE',
    description: 'desc',
    descriptionHtml: null,
    requirements: [],
    responsibilities: [],
    applicationUrl: 'https://x/1',
    sourceUrl: 'https://x/careers',
    publishedAt: new Date(),
    atsProvider: 'GREENHOUSE',
    isListed: true,
  };

  const first = await repository.upsertJob({ startupId: startup.id, job, seenAt: new Date(), verifiedAt: new Date() });
  assert.equal(first.created, true);

  const second = await repository.upsertJob({
    startupId: startup.id,
    job: { ...job, title: 'ML Intern (Updated)' },
    seenAt: new Date(),
    verifiedAt: new Date(),
  });
  assert.equal(second.created, false, 'the same job updates rather than duplicating');

  const count = await prisma.job.count({ where: { startupId: startup.id } });
  assert.equal(count, 1);
  assert.equal((await prisma.job.findUnique({ where: { id: first.job.id } }))?.title, 'ML Intern (Updated)');
});

test('a re-seen job is OPEN with its miss counter reset', { skip }, async () => {
  const startup = await makeStartup('RefreshCo');
  const base = {
    externalId: 'ext-r', title: 'Role', department: null, location: null, country: null,
    employmentType: 'UNKNOWN', workMode: 'UNKNOWN', description: null, descriptionHtml: null,
    requirements: [], responsibilities: [], applicationUrl: null, sourceUrl: 'https://x',
    publishedAt: null, atsProvider: 'LEVER', isListed: true,
  };

  await repository.upsertJob({ startupId: startup.id, job: base, seenAt: new Date(), verifiedAt: new Date() });
  await prisma.job.updateMany({ where: { startupId: startup.id }, data: { status: 'STALE', consecutiveMissingCount: 3 } });

  await repository.upsertJob({ startupId: startup.id, job: base, seenAt: new Date(), verifiedAt: new Date() });

  const job = await prisma.job.findFirst({ where: { startupId: startup.id } });
  assert.equal(job.status, 'OPEN');
  assert.equal(job.consecutiveMissingCount, 0);
});

test('saving a job is unique per user and cascades on delete', { skip }, async () => {
  const userId = await makeUser();
  const startup = await makeStartup('SaveCo');
  const job = await prisma.job.create({
    data: {
      startupId: startup.id, externalId: 'save-1', atsProvider: 'ASHBY', title: 'Role',
      sourceUrl: 'https://x/save',
    },
  });

  await prisma.savedJob.create({ data: { userId, jobId: job.id } });
  await assert.rejects(
    () => prisma.savedJob.create({ data: { userId, jobId: job.id } }),
    (error) => error.code === 'P2002',
  );

  await prisma.user.delete({ where: { id: userId } });
  assert.equal(await prisma.savedJob.count({ where: { userId } }), 0, 'saved jobs cascade with the user');
});

test('deleting a startup removes its jobs and funding events', { skip }, async () => {
  const startup = await makeStartup('CascadeCo');
  await prisma.job.create({ data: { startupId: startup.id, externalId: 'c-1', atsProvider: 'GENERIC', title: 'J', sourceUrl: 'https://x' } });
  await prisma.fundingEvent.create({ data: { startupId: startup.id, roundType: 'Seed', amount: 1000, currency: 'USD' } });

  await prisma.startup.delete({ where: { id: startup.id } });

  assert.equal(await prisma.job.count({ where: { startupId: startup.id } }), 0);
  assert.equal(await prisma.fundingEvent.count({ where: { startupId: startup.id } }), 0);
});

test('source items deduplicate on content hash', { skip }, async () => {
  const hash = `h-${runId}`;
  await repository.createSourceItem({
    sourceName: 'feed', sourceType: 'RSS', originalUrl: 'https://x/1',
    contentHash: hash, retrievedAt: new Date(),
  });

  // A second insert of the same hash returns the existing row instead of throwing.
  const again = await repository.createSourceItem({
    sourceName: 'feed', sourceType: 'RSS', originalUrl: 'https://x/1',
    contentHash: hash, retrievedAt: new Date(),
  });
  assert.ok(again?.id);
  assert.equal(await prisma.sourceItem.count({ where: { contentHash: hash } }), 1);
});

test('job listing defaults to OPEN and filters by type and company', { skip }, async () => {
  const startup = await makeStartup('FilterCo');
  await prisma.job.createMany({
    data: [
      { startupId: startup.id, externalId: 'f-open', atsProvider: 'GREENHOUSE', title: 'Open Intern', employmentType: 'INTERNSHIP', status: 'OPEN', sourceUrl: 'https://x/1' },
      { startupId: startup.id, externalId: 'f-closed', atsProvider: 'GREENHOUSE', title: 'Closed Role', employmentType: 'FULL_TIME', status: 'CLOSED', sourceUrl: 'https://x/2' },
    ],
  });

  const defaults = await queryRepository.listJobs({ page: 1, pageSize: 20, startupId: startup.id });
  assert.equal(defaults.items.length, 1);
  assert.equal(defaults.items[0].status, 'OPEN');

  const withClosed = await queryRepository.listJobs({ page: 1, pageSize: 20, startupId: startup.id, includeNonOpen: true });
  assert.equal(withClosed.items.length, 2);

  const internships = await queryRepository.listJobs({ page: 1, pageSize: 20, startupId: startup.id, employmentType: 'INTERNSHIP' });
  assert.equal(internships.items.length, 1);
});

test('funding amounts survive the Decimal round trip', { skip }, async () => {
  const startup = await makeStartup('MoneyCo');
  const event = await prisma.fundingEvent.create({
    data: {
      startupId: startup.id, roundType: 'Series A', amount: '12500000.50', currency: 'USD',
      amountRaw: '$12.5M', eventDate: new Date('2026-11-01'), datePrecision: 'DAY', dateIsProxy: true,
      investors: ['Sequoia'],
    },
  });

  const read = await prisma.fundingEvent.findUnique({ where: { id: event.id } });
  assert.equal(String(read.amount), '12500000.5');
  assert.deepEqual(read.investors, ['Sequoia']);
  assert.equal(read.verificationStatus, 'PENDING', 'never auto-verified');
});
