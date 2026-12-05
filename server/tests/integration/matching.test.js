import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parseConfig } from '../../src/config/env.js';
import { createMatchingRepository } from '../../src/modules/matching/matching.repository.js';
import { createProfileAggregator, profileFingerprint } from '../../src/modules/matching/profile/profile-aggregator.js';
import { createRequirementRepository, createRequirementService } from '../../src/modules/matching/requirements/requirement.repository.js';
import { scoreJob } from '../../src/modules/matching/scoring/scoring.service.js';
import { createEligibilityEvaluator } from '../../src/modules/matching/scoring/eligibility.service.js';
import { ALGORITHM_VERSION } from '../../src/modules/matching/scoring/scoring.config.js';

// Real-PostgreSQL verification for Phase 6. Skipped without DATABASE_URL.
// Every row created here is scoped to a per-run user and removed afterwards.
const databaseUrl = process.env.DATABASE_URL;
const skip = !databaseUrl && 'Set server/.env (DATABASE_URL, ACCESS_TOKEN_SECRET) to run database integration tests';

const runId = randomUUID().slice(0, 8);
let prisma;
let repository;
let aggregator;
let requirementService;
const createdUserIds = [];

before(async () => {
  if (skip) return;
  parseConfig();
  prisma = new PrismaClient();
  await prisma.$connect();
  repository = createMatchingRepository({ prisma });
  aggregator = createProfileAggregator({ prisma });
  requirementService = createRequirementService({ repository: createRequirementRepository({ prisma }) });
});

after(async () => {
  if (skip || !prisma) return;
  await prisma.matchingRun.deleteMany({ where: { userId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.startup.deleteMany({ where: { slug: { startsWith: `m-${runId}` } } });
  await prisma.$disconnect();
});

async function makeUser() {
  const id = randomUUID();
  await prisma.user.create({
    data: { id, email: `match-${randomUUID().slice(0, 8)}@m-${runId}.test`, displayName: 'Matching IT', passwordHash: 'x' },
  });
  createdUserIds.push(id);
  return id;
}

async function makeJob(overrides = {}) {
  const startup = await prisma.startup.upsert({
    where: { slug: `m-${runId}-co` },
    create: { name: 'IT Medical AI', slug: `m-${runId}-co` },
    update: {},
  });
  return prisma.job.create({
    data: {
      startupId: startup.id,
      externalId: `ext-${randomUUID().slice(0, 8)}`,
      atsProvider: 'GREENHOUSE',
      title: 'Computer Vision Research Intern',
      location: 'Remote',
      country: 'India',
      employmentType: 'INTERNSHIP',
      workMode: 'REMOTE',
      status: 'OPEN',
      sourceUrl: 'https://example.test/jobs',
      description: [
        'Requirements:',
        '- Strong Python programming.',
        '- Experience with PyTorch.',
        '- Knowledge of Computer Vision architectures.',
        '- Familiarity with medical imaging deep learning.',
        "- Bachelor's degree in Computer Science or Mathematics.",
      ].join('\n'),
      lastVerifiedAt: new Date(),
      ...overrides,
    },
  });
}

test('the Phase 6 migration created the matching tables', { skip }, async () => {
  const rows = await prisma.$queryRaw`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('JobRequirementProfile','MatchingRun','JobMatch')
  `;
  assert.equal(rows.length, 3);

  // Ownership constraints exist on the match table.
  const indexes = await prisma.$queryRaw`
    SELECT indexname FROM pg_indexes WHERE tablename = 'JobMatch'
  `;
  assert.ok(indexes.some((row) => row.indexname.includes('matchingRunId_jobId_key')), 'one result per job per run');
  assert.ok(indexes.some((row) => row.indexname.includes('userId')), 'user-scoped index');
});

test('the profile aggregator reads only the given user\'s records', { skip }, async () => {
  const alice = await makeUser();
  const bob = await makeUser();

  await prisma.skill.createMany({
    data: [
      { userId: alice, name: 'Python', nameNormalized: 'python', category: 'PROGRAMMING_LANGUAGE' },
      { userId: bob, name: 'Java', nameNormalized: 'java', category: 'PROGRAMMING_LANGUAGE' },
    ],
  });

  const aliceProfile = await aggregator.getMatchingProfile(alice);
  const bobProfile = await aggregator.getMatchingProfile(bob);

  assert.deepEqual(aliceProfile.skills.map((skill) => skill.name), ['Python']);
  assert.deepEqual(bobProfile.skills.map((skill) => skill.name), ['Java']);
  assert.equal(aliceProfile.evidenceIndex.has('java'), false, 'no cross-user evidence');
});

test('the aggregator loads every professional record type', { skip }, async () => {
  const userId = await makeUser();
  await prisma.userProfile.create({ data: { userId, headline: 'ML Engineer', location: 'Delhi' } });
  await prisma.education.create({ data: { userId, institution: 'IIT', degree: 'B.Tech', fieldOfStudy: 'Mathematics and Computing', gradeType: 'CGPA' } });
  await prisma.skill.create({ data: { userId, name: 'PyTorch', nameNormalized: 'pytorch', category: 'FRAMEWORK', level: 'ADVANCED' } });
  const project = await prisma.project.create({
    data: {
      userId, name: 'MedicalPatchNet', status: 'COMPLETED',
      technologies: { create: [{ name: 'PyTorch' }] },
      contributions: { create: [{ description: 'Built CNN models for medical imaging' }] },
    },
  });
  await prisma.experience.create({ data: { userId, organization: 'AIIMS', position: 'Research Intern', technologies: ['Python'] } });
  await prisma.certification.create({ data: { userId, name: 'AWS ML', issuingOrganization: 'Amazon' } });
  await prisma.publication.create({ data: { userId, title: 'CNN for radiology' } });
  await prisma.careerPreference.create({ data: { userId, workMode: 'REMOTE', engagementType: 'INTERNSHIP' } });

  const profile = await aggregator.getMatchingProfile(userId);

  assert.equal(profile.profile.headline, 'ML Engineer');
  assert.equal(profile.education.length, 1);
  assert.equal(profile.skills.length, 1);
  assert.equal(profile.projects[0].id, project.id);
  assert.equal(profile.projects[0].technologies[0].name, 'PyTorch');
  assert.equal(profile.experience.length, 1);
  assert.equal(profile.certifications.length, 1);
  assert.equal(profile.publications.length, 1);
  assert.equal(profile.preferences.workMode, 'REMOTE');
  assert.ok(profile.evidenceIndex.get('pytorch')?.length > 0);
});

test('requirement profiles persist and are reused until the text changes', { skip }, async () => {
  const job = await makeJob();
  const first = await requirementService.getOrExtract(job);
  assert.equal(first.cached, false);
  assert.ok(first.requirements.requiredSkills.length >= 2);

  const stored = await prisma.jobRequirementProfile.findUnique({ where: { jobId: job.id } });
  assert.equal(stored.parserVersion, 'v1');
  assert.equal(stored.extractionMethod, 'DETERMINISTIC');
  assert.ok(stored.sourceContentHash);

  const second = await requirementService.getOrExtract(job);
  assert.equal(second.cached, true);

  const changed = await requirementService.getOrExtract({
    ...job,
    description: `${job.description}\n- Experience with Rust.`,
  });
  assert.equal(changed.cached, false);
  assert.ok(changed.requirements.requiredSkills.some((skill) => skill.name === 'Rust'));
});

test('a full matching run persists results with breakdown, scores and feedback', { skip }, async () => {
  const userId = await makeUser();
  await prisma.skill.createMany({
    data: [
      { userId, name: 'Python', nameNormalized: 'python', category: 'PROGRAMMING_LANGUAGE', level: 'ADVANCED' },
      { userId, name: 'PyTorch', nameNormalized: 'pytorch', category: 'FRAMEWORK', level: 'ADVANCED' },
    ],
  });
  await prisma.project.create({
    data: {
      userId, name: 'MedicalPatchNet', status: 'COMPLETED', shortDescription: 'CNN for medical imaging',
      technologies: { create: [{ name: 'PyTorch' }, { name: 'Python' }] },
      contributions: { create: [{ description: 'Built computer vision models for medical imaging' }] },
    },
  });

  const job = await makeJob();
  const run = await prisma.matchingRun.create({ data: { userId, filters: {}, options: {}, algorithmVersion: ALGORITHM_VERSION } });

  const profile = await aggregator.getMatchingProfile(userId);
  const { requirements, confidence } = await requirementService.getOrExtract(job);
  const scored = scoreJob({
    job,
    requirements,
    profile,
    domainTokens: requirements.domainRequirements.map((domain) => domain.toLowerCase()),
    extractionConfidenceValue: confidence,
  });
  const eligibility = createEligibilityEvaluator().evaluate({ job, requirements, profile });

  const saved = await repository.saveMatch({
    runId: run.id,
    userId,
    jobId: job.id,
    result: {
      ...scored,
      eligibilityStatus: eligibility.status,
      algorithmVersion: ALGORITHM_VERSION,
    },
    fingerprints: { profile: profileFingerprint(profile), job: 'job-hash' },
    retrievalMode: 'STRUCTURED_FALLBACK',
    explanation: { summary: 'Deterministic explanation.' },
    citations: [],
  });

  assert.ok(Number.isInteger(saved.matchScore));
  assert.ok(saved.matchScore >= 0 && saved.matchScore <= 100);
  assert.equal(saved.retrievalMode, 'STRUCTURED_FALLBACK');
  assert.equal(saved.algorithmVersion, ALGORITHM_VERSION);
  assert.ok(saved.scoreBreakdown.components, 'breakdown persisted as JSONB');
  assert.ok(Array.isArray(saved.matchedSkills));

  // A second save for the same job in the same run updates rather than duplicates.
  const again = await repository.saveMatch({
    runId: run.id, userId, jobId: job.id,
    result: { ...scored, eligibilityStatus: eligibility.status, algorithmVersion: ALGORITHM_VERSION },
    fingerprints: { profile: 'p', job: 'j' },
    retrievalMode: 'NONE',
    explanation: null,
    citations: [],
  });
  assert.equal(again.id, saved.id);
  assert.equal(await prisma.jobMatch.count({ where: { matchingRunId: run.id } }), 1);

  const feedback = await repository.setFeedback(userId, saved.id, 'INTERESTED');
  assert.equal(feedback.feedback, 'INTERESTED');
  assert.equal(feedback.matchScore, saved.matchScore, 'feedback never changes the score');
});

test('a user cannot read another user\'s match or run', { skip }, async () => {
  const alice = await makeUser();
  const bob = await makeUser();
  const job = await makeJob();

  const run = await prisma.matchingRun.create({ data: { userId: alice, filters: {}, options: {} } });
  await prisma.jobMatch.create({
    data: {
      matchingRunId: run.id, userId: alice, jobId: job.id,
      matchScore: 70, matchBand: 'STRONG', matchConfidence: 'MEDIUM', eligibilityStatus: 'ELIGIBLE',
      scoreBreakdown: {}, matchedSkills: [], notEvidencedSkills: [], relevantProjects: [],
      relevantExperience: [], educationEvidence: [], preferenceAlignment: [],
      retrievalMode: 'NONE', algorithmVersion: 'v1', profileFingerprint: 'p', jobFingerprint: 'j',
    },
  });

  assert.equal(await repository.findRun(bob, run.id), null);
  assert.equal(await repository.findMatch(bob, (await repository.findMatch(alice, (await prisma.jobMatch.findFirst({ where: { userId: alice } })).id)).id), null);
  assert.equal((await repository.listMatches(bob, { page: 1, pageSize: 20 })).total, 0);
  assert.equal(await repository.setFeedback(bob, (await prisma.jobMatch.findFirst({ where: { userId: alice } })).id, 'DISMISSED'), null);
});

test('claiming is atomic and an expired lease is reclaimable', { skip }, async () => {
  // Claiming is FIFO across all queued runs, so clear any earlier ones to make
  // this test's run the only candidate.
  await prisma.matchingRun.updateMany({ where: { status: 'QUEUED' }, data: { status: 'CANCELLED' } });

  const userId = await makeUser();
  const run = await prisma.matchingRun.create({ data: { userId, filters: {}, options: {} } });

  const first = await repository.claimNextRun({ workerId: 'w1', leaseMs: 60_000, now: new Date() });
  assert.equal(first?.id, run.id);
  const second = await repository.claimNextRun({ workerId: 'w2', leaseMs: 60_000, now: new Date() });
  assert.equal(second, null, 'two workers cannot claim one run');

  // Simulate a crash: the lease expires while the run is still RUNNING.
  await prisma.matchingRun.update({
    where: { id: run.id },
    data: { leaseExpiresAt: new Date(Date.now() - 60_000) },
  });
  const reclaimed = await repository.claimNextRun({ workerId: 'w3', leaseMs: 60_000, now: new Date() });
  assert.equal(reclaimed?.id, run.id, 'an orphaned run is recovered');
  assert.equal(reclaimed.leaseOwner, 'w3');
});

test('closed jobs are excluded from candidate selection', { skip }, async () => {
  const open = await makeJob({ status: 'OPEN' });
  const closed = await makeJob({ status: 'CLOSED', title: 'Closed Role' });
  const stale = await makeJob({ status: 'STALE', title: 'Stale Role' });

  const defaults = await repository.findCandidateJobs({ filters: {}, limit: 500 });
  const defaultIds = defaults.map((job) => job.id);
  assert.ok(defaultIds.includes(open.id));
  assert.equal(defaultIds.includes(closed.id), false, 'closed jobs are never matched');
  assert.equal(defaultIds.includes(stale.id), false, 'stale jobs are excluded by default');

  const withStale = await repository.findCandidateJobs({ filters: { includeStale: true }, limit: 500 });
  const withStaleIds = withStale.map((job) => job.id);
  assert.ok(withStaleIds.includes(stale.id));
  assert.equal(withStaleIds.includes(closed.id), false, 'includeStale never includes closed');
});

test('identical inputs produce an identical stored score', { skip }, async () => {
  const userId = await makeUser();
  await prisma.skill.create({ data: { userId, name: 'Python', nameNormalized: 'python', category: 'PROGRAMMING_LANGUAGE' } });
  const job = await makeJob();

  const profile = await aggregator.getMatchingProfile(userId);
  const { requirements, confidence } = await requirementService.getOrExtract(job);
  const run = () => scoreJob({
    job, requirements, profile,
    domainTokens: requirements.domainRequirements.map((domain) => domain.toLowerCase()),
    extractionConfidenceValue: confidence,
  });

  const a = run();
  const b = run();
  assert.equal(a.matchScore, b.matchScore);
  assert.deepEqual(a.scoreBreakdown, b.scoreBreakdown);
});
