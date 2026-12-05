import { z } from 'zod';
import { AIError, AI_ERROR_CODES } from '../../../providers/ai/ai-errors.js';

export const MAX_QUERY_LENGTH = 1000;

export const searchSchema = z.object({
  query: z.string().trim().min(2, 'Enter a longer search query').max(MAX_QUERY_LENGTH),
  topK: z.number().int().min(1).max(20).optional(),
}).strip();

export const askSchema = z.object({
  question: z.string().trim().min(5, 'Enter a longer question').max(MAX_QUERY_LENGTH),
}).strip();

// Shapes the retrieval service works with. `topK` is clamped again here so a
// caller cannot exceed the configured maximum by bypassing validation.
export function createRetrievalService({ vectorRepository, embeddingProvider, config }) {
  return Object.freeze({
    async search({ userId, query, topK }) {
      if (!userId) throw new TypeError('search requires a userId');
      if (typeof query !== 'string' || query.trim().length === 0) {
        throw new AIError({
          code: AI_ERROR_CODES.INVALID_RESPONSE,
          provider: 'retrieval',
          message: 'A search query is required.',
          statusCode: 400,
        });
      }

      const limit = Math.min(topK ?? config.rag.topK, config.rag.topK);
      const total = await vectorRepository.countForUser(userId);
      if (total === 0) return { results: [], isEmptyIndex: true };

      const embedding = await embeddingProvider.embedQuery(query);
      const rows = await vectorRepository.search({
        userId,
        embedding,
        topK: limit,
        minSimilarity: config.rag.minSimilarity,
      });

      return {
        isEmptyIndex: false,
        results: rows.map((row) => ({
          id: row.id,
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          title: row.title,
          content: row.content,
          metadata: row.metadata ?? {},
          similarity: Number(row.similarity),
        })),
      };
    },
  });
}
