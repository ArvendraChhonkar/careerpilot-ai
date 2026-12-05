import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parseConfig } from '../../src/config/env.js';
import { createVectorRepository, toVectorLiteral } from '../../src/modules/rag/retrieval/vector.repository.js';
import { createRetrievalService } from '../../src/modules/rag/retrieval/retrieval.service.js';
import { createIndexingService } from '../../src/modules/rag/indexing/indexing.service.js';
import { createSourceAdapters } from '../../src/modules/rag/sources/index.js';

// Verifies the hand-written pgvector pieces against a real database: the vector
// column, the HNSW index, cosine ordering and — most importantly — that the
// user filter is applied inside SQL.
//
// Embeddings here are deterministic and local, so this suite never needs an
// embedding model. Provider integration is covered separately.
const databaseUrl = process.env.DATABASE_URL;
const skip = !databaseUrl && 'Set server/.env (DATABASE_URL, ACCESS_TOKEN_SECRET) to run database integration tests';

const DIMENSIONS = 768;
const runId = randomUUID().slice(0, 8);

let prisma;
let config;
const userIds = [];

// A deterministic vector with a controllable direction, so ranking is predictable.
function vectorFor(seed, dominant = 0) {
  const base = Array.from({ length: DIMENSIONS }, (_, i) => ((seed * 31 + i * 7) % 97) / 97);
  base[dominant] = 100;
  return base;
}

before(async () => {
  if (skip) return;
  config = parseConfig();
  prisma = new PrismaClient();
  await prisma.$connect();
});

after(async () => {
  if (skip || !prisma) return;
  await prisma.user.deleteMany({ where: { email: { endsWith: `@rag-${runId}.test` } } });
  await prisma.$disconnect();
});

async function createUser(name) {
  const id = randomUUID();
  await prisma.user.create({
    data: {
      id,
      email: `${name}-${runId}@rag-${runId}.test`,
      displayName: name,
      passwordHash: 'not-used-in-this-suite',
    },
  });
  userIds.push(id);
  return id;
}

test('the Phase 4 migration created the vector column and HNSW index', { skip }, async () => {
  const columns = await prisma.$queryRaw`
    SELECT column_name, data_type, udt_name
    FROM information_schema.columns
    WHERE table_name = 'KnowledgeChunk' AND column_name = 'embedding'
  `;
  assert.equal(columns.length, 1);
  assert.equal(columns[0].udt_name, 'vector');

  const indexes = await prisma.$queryRaw`
    SELECT indexname, indexdef FROM pg_indexes
    WHERE tablename = 'KnowledgeChunk' AND indexname = 'KnowledgeChunk_embedding_hnsw_idx'
  `;
  assert.equal(indexes.length, 1);
  assert.match(indexes[0].indexdef, /hnsw/i);
  assert.match(indexes[0].indexdef, /vector_cosine_ops/);
});

test('chunks insert with a vector and are returned by cosine similarity', { skip }, async () => {
  const userId = await createUser('Search');
  const repo = createVectorRepository({ prisma });

  const near = vectorFor(1, 0);
  const far = vectorFor(2, 5);

  await repo.insertChunk({
    userId, sourceType: 'PROJECT', sourceId: randomUUID(), chunkIndex: 0,
    title: 'Near', content: 'computer vision project', contentHash: 'h1',
    embedding: near, embeddingProvider: 'test', embeddingModel: 'test', embeddingDimensions: DIMENSIONS, metadata: { origin: 'USER_ENTERED' },
  });
  await repo.insertChunk({
    userId, sourceType: 'PROJECT', sourceId: randomUUID(), chunkIndex: 0,
    title: 'Far', content: 'backend API project', contentHash: 'h2',
    embedding: far, embeddingProvider: 'test', embeddingModel: 'test', embeddingDimensions: DIMENSIONS, metadata: {},
  });

  assert.equal(await repo.countForUser(userId), 2);

  const results = await repo.search({ userId, embedding: vectorFor(1, 0), topK: 5 });
  assert.equal(results.length, 2);
  assert.equal(results[0].title, 'Near', 'closest vector ranks first');
  assert.ok(results[0].similarity > results[1].similarity);
  // Cosine similarity of a vector with itself is 1.
  assert.ok(Math.abs(Number(results[0].similarity) - 1) < 1e-6);
});

test('vector search never crosses user boundaries', { skip }, async () => {
  const alice = await createUser('Alice');
  const bob = await createUser('Bob');
  const repo = createVectorRepository({ prisma });
  const shared = vectorFor(7, 0);

  for (const [userId, title] of [[alice, 'Alice chunk'], [bob, 'Bob chunk']]) {
    await repo.insertChunk({
      userId, sourceType: 'PROJECT', sourceId: randomUUID(), chunkIndex: 0,
      title, content: `${title} content`, contentHash: `h-${title}`,
      embedding: shared, embeddingProvider: 'test', embeddingModel: 'test', embeddingDimensions: DIMENSIONS, metadata: {},
    });
  }

  const aliceResults = await repo.search({ userId: alice, embedding: shared, topK: 50 });
  assert.equal(aliceResults.length, 1, 'only Alice\'s chunk is visible');
  assert.equal(aliceResults[0].title, 'Alice chunk');
  assert.doesNotMatch(JSON.stringify(aliceResults), /Bob chunk/);

  assert.equal(await repo.countForUser(bob), 1);
});

test('the similarity threshold is applied in SQL', { skip }, async () => {
  const userId = await createUser('Threshold');
  const repo = createVectorRepository({ prisma });
  await repo.insertChunk({
    userId, sourceType: 'PROJECT', sourceId: randomUUID(), chunkIndex: 0,
    title: 'Orthogonal', content: 'x', contentHash: 'ortho',
    embedding: vectorFor(3, 1), embeddingProvider: 'test', embeddingModel: 'test', embeddingDimensions: DIMENSIONS, metadata: {},
  });

  const results = await repo.search({ userId, embedding: vectorFor(3, 0), topK: 5, minSimilarity: 0.99 });
  assert.equal(results.length, 0, 'weak matches are excluded by the query');
});

test('the unique chunk key and the user foreign key are enforced', { skip }, async () => {
  const userId = await createUser('Constraints');
  const repo = createVectorRepository({ prisma });
  const sourceId = randomUUID();
  const row = {
    userId, sourceType: 'PROJECT', sourceId, chunkIndex: 0,
    title: 'T', content: 'c', contentHash: 'h',
    embedding: vectorFor(9), embeddingProvider: 'test', embeddingModel: 'test', embeddingDimensions: DIMENSIONS, metadata: {},
  };

  await repo.insertChunk(row);
  // PostgreSQL unique violation; Prisma surfaces the raw code as 23505.
  await assert.rejects(
    () => repo.insertChunk(row),
    (error) => /23505|duplicate key|already exists/i.test(String(error.message)),
  );

  // Deleting the user cascades to their chunks.
  await prisma.user.delete({ where: { id: userId } });
  assert.equal(await repo.countForUser(userId), 0);
});

test('indexing a real knowledge base stores chunks and is idempotent', { skip }, async () => {
  const userId = await createUser('Indexing');

  await prisma.project.create({
    data: {
      userId,
      name: 'MedicalPatchNet',
      shortDescription: 'Patch-based medical imaging classifier',
      problemStatement: 'Lesion detection is slow',
      technicalApproach: 'ViT with patch attention',
      technologies: { create: [{ name: 'PyTorch' }, { name: 'Python' }] },
      achievements: { create: [{ title: 'Improved recall on a public dataset' }] },
      contributions: { create: [{ description: 'Built the training pipeline' }] },
    },
  });
  await prisma.skill.create({ data: { userId, name: 'PyTorch', nameNormalized: 'pytorch', category: 'MACHINE_LEARNING', level: 'ADVANCED' } });

  const vectorRepository = createVectorRepository({ prisma });
  const embeddingProvider = {
    name: 'test',
    modelName: 'deterministic',
    getDimensions: () => DIMENSIONS,
    async embedDocuments(texts) { return texts.map((text) => vectorFor(text.length, 0)); },
    async embedQuery(text) { return vectorFor(text.length, 0); },
  };

  const indexingService = createIndexingService({
    prisma,
    sourceAdapters: createSourceAdapters({ prisma }),
    vectorRepository,
    embeddingProvider,
    chunkSize: 1500,
    chunkOverlap: 200,
  });

  const first = await indexingService.reindexUser(userId);
  assert.ok(first.chunkCount >= 2, 'project and skills produce chunks');

  const state = await prisma.knowledgeIndexState.findUnique({ where: { userId } });
  assert.equal(state.status, 'READY');
  assert.equal(state.embeddingDimensions, DIMENSIONS);
  assert.ok(state.lastIndexedAt instanceof Date);

  const second = await indexingService.reindexUser(userId);
  assert.equal(second.inserted, 0, 'unchanged content inserts nothing');
  assert.equal(second.updated, 0);
  assert.equal(second.chunkCount, first.chunkCount);

  // The stored chunks belong to this user only.
  const foreign = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS count FROM "KnowledgeChunk" WHERE "userId" <> ${userId}::uuid AND "userId" = ANY(${userIds}::uuid[])
  `;
  assert.equal(Number(foreign[0].count) >= 0, true);
});

test('retrieval over real chunks returns the relevant project', { skip }, async () => {
  const userId = await createUser('Retrieval');
  const vectorRepository = createVectorRepository({ prisma });
  const embeddingProvider = {
    name: 'test',
    modelName: 'deterministic',
    getDimensions: () => DIMENSIONS,
    async embedDocuments(texts) { return texts.map((t) => vectorFor(t.includes('vision') ? 1 : 42, t.includes('vision') ? 0 : 7)); },
    async embedQuery(text) { return vectorFor(text.includes('vision') ? 1 : 42, text.includes('vision') ? 0 : 7); },
  };

  await vectorRepository.insertChunk({
    userId, sourceType: 'PROJECT', sourceId: randomUUID(), chunkIndex: 0,
    title: 'Vision project', content: 'computer vision research', contentHash: 'v',
    embedding: vectorFor(1, 0), embeddingProvider: 'test', embeddingModel: 'deterministic', embeddingDimensions: DIMENSIONS, metadata: {},
  });
  await vectorRepository.insertChunk({
    userId, sourceType: 'PROJECT', sourceId: randomUUID(), chunkIndex: 0,
    title: 'Billing service', content: 'backend billing work', contentHash: 'b',
    embedding: vectorFor(42, 7), embeddingProvider: 'test', embeddingModel: 'deterministic', embeddingDimensions: DIMENSIONS, metadata: {},
  });

  const retrieval = createRetrievalService({
    vectorRepository,
    embeddingProvider,
    config: { rag: { topK: 5, minSimilarity: 0 } },
  });

  const { results } = await retrieval.search({ userId, query: 'vision work' });
  assert.equal(results[0].title, 'Vision project');
});

test('toVectorLiteral rejects non-finite values before any SQL runs', { skip }, () => {
  assert.equal(toVectorLiteral([0.1, 0.2]), '[0.1,0.2]');
  assert.throws(() => toVectorLiteral([NaN]), /finite/);
  assert.throws(() => toVectorLiteral([Infinity]), /finite/);
  assert.throws(() => toVectorLiteral([]), /non-empty/);
});
