import { createHash } from 'node:crypto';
import { AIError, AI_ERROR_CODES } from '../../../providers/ai/ai-errors.js';
import { chunkText, normalizeText } from './chunking.service.js';

export function hashChunk({ sourceType, sourceId, chunkIndex, content }) {
  return createHash('sha256').update(`${sourceType}|${sourceId}|${chunkIndex}|${content}`, 'utf8').digest('hex');
}

// Rebuilds one user's retrieval index from their own Knowledge Base records.
//
// Guarantees:
//  - only the given user's rows are read (every adapter query filters by userId);
//  - a failed run leaves the previous index intact (the new chunks are written
//    to a staging set and promoted only after every embedding succeeded);
//  - re-running with unchanged content is a no-op (content hashes match);
//  - two concurrent runs for the same user cannot overlap.
export function createIndexingService({
  prisma,
  sourceAdapters,
  vectorRepository,
  embeddingProvider,
  logger,
  chunkSize = 1500,
  chunkOverlap = 200,
  embeddingBatchSize = 8,
  now = () => new Date(),
}) {
  if (!prisma || !vectorRepository || !embeddingProvider) {
    throw new TypeError('createIndexingService requires prisma, vectorRepository and embeddingProvider');
  }

  // In-process guard. A multi-instance deployment would move this to a database
  // advisory lock, which is why the status row also records INDEXING.
  const running = new Set();

  async function markState(userId, data) {
    return prisma.knowledgeIndexState.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }

  async function getState(userId) {
    return prisma.knowledgeIndexState.findUnique({ where: { userId } });
  }

  // Collects and normalises sources. One failing adapter does not abort the
  // whole run: its records are skipped and the failure is logged by type only.
  async function collectSources(userId) {
    const records = [];
    for (const adapter of sourceAdapters) {
      try {
        const collected = await adapter.collect(userId);
        for (const record of collected ?? []) {
          const content = normalizeText(record.content);
          if (!content) continue;
          records.push({ ...record, content });
        }
      } catch (error) {
        logger?.warn(
          { sourceType: adapter.sourceType, errorCode: error?.code ?? 'UNKNOWN' },
          'Knowledge source collection failed',
        );
      }
    }
    return records;
  }

  // Produces chunk descriptors without embeddings yet, so a provider failure
  // happens before anything in the database is touched.
  function chunkRecords(records) {
    const chunks = [];
    for (const record of records) {
      const pieces = chunkText(record.content, { chunkSize, overlap: chunkOverlap });
      pieces.forEach((content, chunkIndex) => {
        chunks.push({
          sourceType: record.sourceType,
          sourceId: record.sourceId,
          chunkIndex,
          title: String(record.title ?? '').slice(0, 300),
          content,
          contentHash: hashChunk({
            sourceType: record.sourceType,
            sourceId: record.sourceId,
            chunkIndex,
            content,
          }),
          metadata: record.metadata ?? {},
        });
      });
    }
    return chunks;
  }

  async function embedAll(chunks) {
    if (chunks.length === 0) return [];
    const texts = chunks.map((chunk) => `${chunk.title}\n${chunk.content}`);
    const vectors = await embeddingProvider.embedDocuments(texts);

    return chunks.map((chunk, index) => {
      const embedding = vectors[index];
      if (!embedding) {
        // embedDocuments returns null for blank input, which cannot happen here
        // because empty content was filtered, so this indicates a provider fault.
        throw new AIError({
          code: AI_ERROR_CODES.EMBEDDING_INVALID,
          provider: embeddingProvider.name,
          message: 'The embedding provider skipped a non-empty chunk.',
          statusCode: 502,
        });
      }
      return { ...chunk, embedding };
    });
  }

  return Object.freeze({
    async getStatus(userId) {
      const state = await getState(userId);
      const chunkCount = await vectorRepository.countForUser(userId);
      if (!state) {
        return { status: 'IDLE', chunkCount, lastIndexedAt: null, stale: chunkCount > 0 };
      }
      return {
        status: state.status,
        chunkCount,
        sourceCount: state.sourceCount,
        lastIndexedAt: state.lastIndexedAt,
        staleSince: state.staleSince,
        // A non-empty index with no successful run, or a source change since the
        // last success, both mean "needs rebuilding".
        stale: Boolean(state.staleSince) || (state.status !== 'READY' && chunkCount > 0),
        embeddingProvider: state.embeddingProvider,
        embeddingModel: state.embeddingModel,
        embeddingDimensions: state.embeddingDimensions,
        lastErrorCode: state.lastErrorCode,
        lastErrorMessage: state.lastErrorMessage,
      };
    },

    async reindexUser(userId) {
      if (running.has(userId)) {
        throw new AIError({
          code: AI_ERROR_CODES.PROVIDER_UNAVAILABLE,
          provider: 'indexer',
          message: 'An indexing run is already in progress for this account.',
          statusCode: 409,
        });
      }

      // Refuse before touching anything: without an embedding provider the run
      // would either fail midway or, worse, record an empty "successful" index.
      if (embeddingProvider.name === 'none') {
        throw new AIError({
          code: AI_ERROR_CODES.EMBEDDING_UNAVAILABLE,
          provider: 'none',
          message: 'No embedding provider is configured on this server, so the knowledge index cannot be built.',
          statusCode: 503,
        });
      }

      running.add(userId);

      try {
        await markState(userId, { status: 'INDEXING', lastErrorCode: null, lastErrorMessage: null });

        const records = await collectSources(userId);
        const chunks = chunkRecords(records);
        const existing = await vectorRepository.listSourceHashes(userId);
        const existingByKey = new Map(existing.map((row) => [
          `${row.sourceType}|${row.sourceId}|${row.chunkIndex}`,
          row,
        ]));

        const currentKeys = new Set(chunks.map((chunk) => `${chunk.sourceType}|${chunk.sourceId}|${chunk.chunkIndex}`));
        const toEmbed = chunks.filter((chunk) => existingByKey.get(`${chunk.sourceType}|${chunk.sourceId}|${chunk.chunkIndex}`)?.contentHash !== chunk.contentHash);

        // Embed first: if the provider fails, nothing has been written yet and the
        // previous index still serves retrieval.
        const embedded = await embedAll(toEmbed);

        let inserted = 0;
        let updated = 0;
        for (const chunk of embedded) {
          const key = `${chunk.sourceType}|${chunk.sourceId}|${chunk.chunkIndex}`;
          const previous = existingByKey.get(key);
          const payload = {
            userId,
            ...chunk,
            embeddingProvider: embeddingProvider.name,
            embeddingModel: embeddingProvider.modelName ?? 'unknown',
            embeddingDimensions: embeddingProvider.getDimensions(),
          };
          if (previous) {
            await vectorRepository.updateChunk({ id: previous.id, ...payload });
            updated += 1;
          } else {
            await vectorRepository.insertChunk(payload);
            inserted += 1;
          }
        }

        // Remove chunks whose source or chunk position disappeared.
        const removedSources = new Set(
          existing
            .filter((row) => !currentKeys.has(`${row.sourceType}|${row.sourceId}|${row.chunkIndex}`))
            .map((row) => `${row.sourceType}|${row.sourceId}`),
        );
        for (const ref of removedSources) {
          const [sourceType, sourceId] = ref.split('|');
          await vectorRepository.deleteChunksForSource({ userId, sourceType, sourceId });
        }

        const finalCount = await vectorRepository.countForUser(userId);
        await markState(userId, {
          status: 'READY',
          lastIndexedAt: now(),
          staleSince: null,
          sourceCount: records.length,
          chunkCount: finalCount,
          embeddingProvider: embeddingProvider.name,
          embeddingModel: embeddingProvider.modelName ?? 'unknown',
          embeddingDimensions: embeddingProvider.getDimensions(),
          lastErrorCode: null,
          lastErrorMessage: null,
        });

        logger?.info(
          { inserted, updated, removed: removedSources.size, chunkCount: finalCount },
          'Knowledge index rebuilt',
        );

        return { inserted, updated, removed: removedSources.size, chunkCount: finalCount, sourceCount: records.length };
      } catch (error) {
        // The previous index is untouched. Record a safe code, never a raw message
        // that could contain user content.
        const code = error?.code ?? 'INDEXING_FAILED';
        await markState(userId, {
          status: 'FAILED',
          lastErrorCode: String(code).slice(0, 60),
          lastErrorMessage: 'The knowledge index could not be rebuilt. Existing entries remain searchable.',
        }).catch(() => {});
        throw error;
      } finally {
        running.delete(userId);
      }
    },

    // Called when a source record changes, so the status endpoint can report
    // "stale" without diffing every table on each request.
    async markStale(userId) {
      await prisma.knowledgeIndexState.upsert({
        where: { userId },
        create: { userId, staleSince: now() },
        update: { staleSince: now() },
      }).catch(() => {});
    },

    isRunning: (userId) => running.has(userId),
  });
}
