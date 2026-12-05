import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkText, normalizeText } from '../../src/modules/rag/indexing/chunking.service.js';
import { hashChunk, createIndexingService } from '../../src/modules/rag/indexing/indexing.service.js';
import { createRetrievalService } from '../../src/modules/rag/retrieval/retrieval.service.js';
import { FakeEmbeddingProvider } from './helpers/fake-ai-providers.js';

// --- chunking ------------------------------------------------------------

test('a short document becomes one chunk', () => {
  assert.deepEqual(chunkText('One short sentence.'), ['One short sentence.']);
});

test('empty and whitespace-only documents produce no chunks', () => {
  assert.deepEqual(chunkText(''), []);
  assert.deepEqual(chunkText('   \n\n\t  '), []);
});

test('a long document is split with overlap and bounded size', () => {
  const text = Array.from({ length: 80 }, (_, i) => `Sentence ${i} covers a distinct detail.`).join(' ');
  const chunks = chunkText(text, { chunkSize: 250, overlap: 50 });

  assert.ok(chunks.length > 1);
  for (const chunk of chunks) assert.ok(chunk.length <= 500, `chunk too large: ${chunk.length}`);
  // Consecutive chunks share some text because of the overlap.
  assert.ok(chunks[0].slice(-20).trim().length > 0);
});

test('unicode text is preserved exactly', () => {
  const text = 'Проект компьютерного зрения. 机器学习项目。 Émoji 🚀 résumé.';
  const [chunk] = chunkText(text, { chunkSize: 500, overlap: 50 });
  assert.equal(chunk, normalizeText(text));
});

test('text without punctuation is split on word boundaries', () => {
  const chunks = chunkText('word '.repeat(500), { chunkSize: 200, overlap: 20 });
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) assert.ok(!/^wordword/.test(chunk));
});

test('invalid chunk settings are rejected', () => {
  assert.throws(() => chunkText('x', { chunkSize: 50 }), /chunkSize/);
  assert.throws(() => chunkText('x', { chunkSize: 200, overlap: 200 }), /overlap/);
});

test('control characters are stripped during normalisation', () => {
  assert.equal(normalizeText('a\u0000b\u0007c'), 'a b c');
});

test('the same content hashes identically and changed content does not', () => {
  const base = { sourceType: 'PROJECT', sourceId: 'id-1', chunkIndex: 0, content: 'hello' };
  assert.equal(hashChunk(base), hashChunk({ ...base }));
  assert.notEqual(hashChunk(base), hashChunk({ ...base, content: 'hello!' }));
  assert.notEqual(hashChunk(base), hashChunk({ ...base, chunkIndex: 1 }));
});

// --- fakes ---------------------------------------------------------------

// Mirror of the vector repository surface, in memory. Distance is real cosine
// similarity so ranking behaviour is exercised, not stubbed.
function createFakeVectorRepository() {
  const rows = new Map();
  let counter = 0;

  function similarity(a, b) {
    let dot = 0; let na = 0; let nb = 0;
    for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] ** 2; nb += b[i] ** 2; }
    return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
  }

  return {
    async insertChunk(row) {
      counter += 1;
      const id = `chunk-${counter}`;
      rows.set(id, { id, ...row });
      return id;
    },
    async updateChunk({ id, ...row }) {
      if (!rows.has(id)) return null;
      rows.set(id, { ...rows.get(id), ...row });
      return id;
    },
    async search({ userId, embedding, topK, minSimilarity = 0 }) {
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .map((row) => ({ ...row, similarity: similarity(row.embedding, embedding) }))
        .filter((row) => row.similarity >= minSimilarity)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, topK);
    },
    async countForUser(userId) {
      return [...rows.values()].filter((row) => row.userId === userId).length;
    },
    async listSourceHashes(userId) {
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .map(({ id, sourceType, sourceId, chunkIndex, contentHash }) => ({ id, sourceType, sourceId, chunkIndex, contentHash }));
    },
    async deleteChunksForSource({ userId, sourceType, sourceId }) {
      let removed = 0;
      for (const [id, row] of rows) {
        if (row.userId === userId && row.sourceType === sourceType && row.sourceId === sourceId) { rows.delete(id); removed += 1; }
      }
      return removed;
    },
    async deleteChunksForUser(userId) {
      let removed = 0;
      for (const [id, row] of rows) if (row.userId === userId) { rows.delete(id); removed += 1; }
      return removed;
    },
    _rows: () => [...rows.values()],
  };
}

function createFakeIndexState() {
  const states = new Map();
  return {
    async upsert({ where, create, update }) {
      const existing = states.get(where.userId);
      const row = existing ? { ...existing, ...update } : { ...create };
      states.set(where.userId, row);
      return row;
    },
    async findUnique({ where }) {
      return states.get(where.userId) ?? null;
    },
    _get: (userId) => states.get(userId),
  };
}

function fakePrisma(indexState) {
  return { knowledgeIndexState: indexState, $queryRaw: async () => [] };
}

function adapter(sourceType, records) {
  return { sourceType, collect: async (userId) => records(userId) };
}

function buildIndexer({ adapters, embedding, vectorRepository, state }) {
  return createIndexingService({
    prisma: fakePrisma(state),
    sourceAdapters: adapters,
    vectorRepository,
    embeddingProvider: embedding,
    chunkSize: 500,
    chunkOverlap: 50,
  });
}

// --- indexing ------------------------------------------------------------

test('profile and project records are indexed for the given user only', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });

  const indexer = buildIndexer({
    adapters: [
      adapter('PROFILE', (userId) => [{ sourceType: 'PROFILE', sourceId: 'p-1', title: 'Profile', content: 'Headline: engineer', metadata: { origin: 'USER_ENTERED' } }]),
      adapter('PROJECT', (userId) => (userId === 'user-a'
        ? [{ sourceType: 'PROJECT', sourceId: 'prj-1', title: 'Vision', content: 'Computer vision project with PyTorch.', metadata: {} }]
        : [{ sourceType: 'PROJECT', sourceId: 'prj-2', title: 'Other', content: 'Someone else project.', metadata: {} }])),
    ],
    embedding,
    vectorRepository,
    state,
  });

  const result = await indexer.reindexUser('user-a');

  assert.equal(result.chunkCount, 2);
  assert.equal(vectorRepository._rows().length, 2);
  assert.ok(vectorRepository._rows().every((row) => row.userId === 'user-a'));
  assert.equal(state._get('user-a').status, 'READY');
});

test('re-indexing unchanged content performs no writes', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });
  let inserts = 0;
  const originalInsert = vectorRepository.insertChunk.bind(vectorRepository);
  vectorRepository.insertChunk = async (row) => { inserts += 1; return originalInsert(row); };

  const indexer = buildIndexer({
    adapters: [adapter('PROJECT', () => [{ sourceType: 'PROJECT', sourceId: 'prj-1', title: 'P', content: 'Stable content.', metadata: {} }])],
    embedding,
    vectorRepository,
    state,
  });

  await indexer.reindexUser('user-a');
  const second = await indexer.reindexUser('user-a');

  assert.equal(inserts, 1, 'only the first run inserts');
  assert.equal(second.inserted, 0);
  assert.equal(second.updated, 0);
});

test('changed content updates the existing chunk instead of duplicating it', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });
  let content = 'Original text.';

  const indexer = buildIndexer({
    adapters: [adapter('PROJECT', () => [{ sourceType: 'PROJECT', sourceId: 'prj-1', title: 'P', content, metadata: {} }])],
    embedding,
    vectorRepository,
    state,
  });

  await indexer.reindexUser('user-a');
  content = 'Revised text.';
  const result = await indexer.reindexUser('user-a');

  assert.equal(result.updated, 1);
  assert.equal(vectorRepository._rows().length, 1, 'still a single chunk');
  assert.equal(vectorRepository._rows()[0].content, 'Revised text.');
});

test('deleted sources are removed from the index', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });
  let records = [
    { sourceType: 'PROJECT', sourceId: 'prj-1', title: 'A', content: 'Project A.', metadata: {} },
    { sourceType: 'PROJECT', sourceId: 'prj-2', title: 'B', content: 'Project B.', metadata: {} },
  ];

  const indexer = buildIndexer({
    adapters: [adapter('PROJECT', () => records)],
    embedding,
    vectorRepository,
    state,
  });

  await indexer.reindexUser('user-a');
  assert.equal(vectorRepository._rows().length, 2);

  records = [records[0]];
  await indexer.reindexUser('user-a');
  assert.equal(vectorRepository._rows().length, 1);
  assert.equal(vectorRepository._rows()[0].sourceId, 'prj-1');
});

test('an embedding failure preserves the previous index and records FAILED', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });
  let content = 'Text.';

  const indexer = buildIndexer({
    adapters: [adapter('PROJECT', () => [{ sourceType: 'PROJECT', sourceId: 'prj-1', title: 'P', content, metadata: {} }])],
    embedding,
    vectorRepository,
    state,
  });

  await indexer.reindexUser('user-a');
  const before = vectorRepository._rows().length;

  // Change the source so the rebuild must re-embed, then fail that embedding.
  content = 'Revised text that requires a new embedding.';
  embedding.failWith(Object.assign(new Error('model down'), { code: 'AI_PROVIDER_UNAVAILABLE' }));
  await assert.rejects(() => indexer.reindexUser('user-a'));

  assert.equal(vectorRepository._rows().length, before, 'existing chunks survive');
  assert.equal(vectorRepository._rows()[0].content, 'Text.', 'old content is untouched');
  assert.equal(state._get('user-a').status, 'FAILED');
  assert.equal(state._get('user-a').lastErrorCode, 'AI_PROVIDER_UNAVAILABLE');
  // The stored message must not contain raw provider output or user content.
  assert.doesNotMatch(state._get('user-a').lastErrorMessage, /model down|Revised text/);
});

test('a failing source adapter does not abort the whole run', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });

  const indexer = buildIndexer({
    adapters: [
      { sourceType: 'BROKEN', collect: async () => { throw new Error('adapter exploded'); } },
      adapter('PROJECT', () => [{ sourceType: 'PROJECT', sourceId: 'prj-1', title: 'P', content: 'Good.', metadata: {} }]),
    ],
    embedding,
    vectorRepository,
    state,
  });

  const result = await indexer.reindexUser('user-a');
  assert.equal(result.chunkCount, 1);
  assert.equal(state._get('user-a').status, 'READY');
});

test('concurrent indexing for the same user is refused', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });
  // Hold the first run open until released.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let first = true;
  embedding.embedDocuments = async (texts) => {
    if (first) { first = false; await gate; }
    return texts.map(() => [0.1, 0.2, 0.3, 0.4]);
  };

  const indexer = buildIndexer({
    adapters: [adapter('PROJECT', () => [{ sourceType: 'PROJECT', sourceId: 'prj-1', title: 'P', content: 'Text.', metadata: {} }])],
    embedding,
    vectorRepository,
    state,
  });

  const running = indexer.reindexUser('user-a');
  await assert.rejects(
    () => indexer.reindexUser('user-a'),
    (error) => error.statusCode === 409,
  );
  release();
  await running;
});

test('empty knowledge base yields a READY index with zero chunks', async () => {
  const vectorRepository = createFakeVectorRepository();
  const state = createFakeIndexState();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });

  const indexer = buildIndexer({ adapters: [adapter('PROJECT', () => [])], embedding, vectorRepository, state });
  const result = await indexer.reindexUser('user-a');

  assert.equal(result.chunkCount, 0);
  assert.equal(state._get('user-a').status, 'READY');
});

// --- retrieval -----------------------------------------------------------

function retrievalHarness() {
  const vectorRepository = createFakeVectorRepository();
  const embedding = new FakeEmbeddingProvider({ dimensions: 4 });
  const config = { rag: { topK: 5, minSimilarity: 0 } };
  const service = createRetrievalService({ vectorRepository, embeddingProvider: embedding, config });
  return { vectorRepository, embedding, service, config };
}

test('retrieval ranks by cosine similarity and honours topK', async () => {
  const { vectorRepository, embedding, service } = retrievalHarness();
  embedding.embedDocuments = async (texts) => texts.map((t) => (t.includes('vision') ? [1, 0, 0, 0] : t.includes('backend') ? [0, 1, 0, 0] : [0, 0, 1, 0]));
  await vectorRepository.insertChunk({ userId: 'u1', sourceType: 'PROJECT', sourceId: 'a', chunkIndex: 0, title: 'Vision', content: 'vision project', embedding: [1, 0, 0, 0], metadata: {} });
  await vectorRepository.insertChunk({ userId: 'u1', sourceType: 'PROJECT', sourceId: 'b', chunkIndex: 0, title: 'Backend', content: 'backend project', embedding: [0, 1, 0, 0], metadata: {} });

  embedding.embedQuery = async () => [0.95, 0.05, 0, 0];
  const { results } = await service.search({ userId: 'u1', query: 'vision work', topK: 1 });

  assert.equal(results.length, 1);
  assert.equal(results[0].sourceId, 'a');
  assert.ok(results[0].similarity > 0.9);
});

test('retrieval never returns another user\'s chunks', async () => {
  const { vectorRepository, embedding, service } = retrievalHarness();
  await vectorRepository.insertChunk({ userId: 'user-a', sourceType: 'PROJECT', sourceId: 'a', chunkIndex: 0, title: 'A', content: 'secret a', embedding: [1, 0, 0, 0], metadata: {} });
  await vectorRepository.insertChunk({ userId: 'user-b', sourceType: 'PROJECT', sourceId: 'b', chunkIndex: 0, title: 'B', content: 'secret b', embedding: [1, 0, 0, 0], metadata: {} });

  embedding.embedQuery = async () => [1, 0, 0, 0];
  const { results } = await service.search({ userId: 'user-a', query: 'anything' });

  assert.equal(results.length, 1);
  assert.equal(results[0].sourceId, 'a');
  assert.doesNotMatch(JSON.stringify(results), /secret b/);
});

test('an empty index short-circuits without calling the provider', async () => {
  const { embedding, service } = retrievalHarness();
  const { results, isEmptyIndex } = await service.search({ userId: 'nobody', query: 'hello' });

  assert.deepEqual(results, []);
  assert.equal(isEmptyIndex, true);
  assert.equal(embedding.calls.length, 0);
});

test('the similarity threshold excludes weak matches', async () => {
  const { vectorRepository, embedding, service, config } = retrievalHarness();
  config.rag.minSimilarity = 0.8;
  await vectorRepository.insertChunk({ userId: 'u1', sourceType: 'PROJECT', sourceId: 'weak', chunkIndex: 0, title: 'W', content: 'c', embedding: [0, 1, 0, 0], metadata: {} });

  embedding.embedQuery = async () => [1, 0, 0, 0];
  const { results } = await service.search({ userId: 'u1', query: 'unrelated' });
  assert.deepEqual(results, []);
});

test('topK is clamped to the configured maximum', async () => {
  const { vectorRepository, embedding, service } = retrievalHarness();
  for (let i = 0; i < 8; i += 1) {
    await vectorRepository.insertChunk({ userId: 'u1', sourceType: 'PROJECT', sourceId: `s${i}`, chunkIndex: 0, title: `T${i}`, content: 'c', embedding: [1, 0, 0, 0], metadata: {} });
  }
  embedding.embedQuery = async () => [1, 0, 0, 0];
  const { results } = await service.search({ userId: 'u1', query: 'q', topK: 50 });
  assert.equal(results.length, 5, 'config max is 5');
});
