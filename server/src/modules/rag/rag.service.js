import { z } from 'zod';
import {
  buildContextBlocks,
  buildSystemPrompt,
  buildUserPrompt,
  mapCitations,
} from './prompts/knowledge-answer.prompt.js';

// The model is asked for labels; the application owns the real ids. `citations`
// is therefore a list of short labels, not UUIDs.
export const answerSchema = z.object({
  answer: z.string().trim().min(1).max(8000),
  citations: z.array(z.string().trim().min(1).max(10)).max(20).default([]),
  insufficientContext: z.boolean().default(false),
}).strict();

// JSON Schema handed to providers with native structured output. It mirrors
// answerSchema; Zod remains the authority after parsing.
export const answerJsonSchema = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    citations: { type: 'array', items: { type: 'string' } },
    insufficientContext: { type: 'boolean' },
  },
  required: ['answer', 'citations', 'insufficientContext'],
};

const INSUFFICIENT_MESSAGE = 'Your knowledge base does not contain enough information to answer that. Try rephrasing, or add the relevant records and reindex.';

export function createRagService({
  retrievalService,
  aiService,
  settingsService,
  indexingService,
  logger,
  maxContextChars = 12000,
  now = () => new Date(),
}) {
  return Object.freeze({
    // Answer generation: retrieve, assemble, generate, then map labels to real
    // records in application code.
    async ask({ userId, question, providerMode }) {
      if (!userId) throw new TypeError('ask requires a userId');

      const settings = await settingsService.consentFor(userId);
      const retrieval = await retrievalService.search({ userId, query: question });

      if (retrieval.isEmptyIndex || retrieval.results.length === 0) {
        return {
          answer: INSUFFICIENT_MESSAGE,
          citations: [],
          insufficientContext: true,
          sourcesConsulted: 0,
          provider: null,
          generatedAt: now().toISOString(),
        };
      }

      // Only chunks above the similarity threshold reach the model, bounded by size.
      const context = buildContextBlocks(retrieval.results, { maxChars: maxContextChars });
      if (!context.text) {
        return {
          answer: INSUFFICIENT_MESSAGE,
          citations: [],
          insufficientContext: true,
          sourcesConsulted: 0,
          provider: null,
          generatedAt: now().toISOString(),
        };
      }

      const result = await aiService.generateStructured({
        task: 'KNOWLEDGE_ANSWER',
        mode: providerMode,
        settings,
        systemPrompt: buildSystemPrompt(),
        userPrompt: buildUserPrompt({ question, contextText: context.text }),
        schema: answerJsonSchema,
        zodSchema: answerSchema,
        temperature: 0.2,
      });

      const citations = mapCitations(result.data.citations, context.blocks);

      // A model that cites nothing has not grounded its answer in the context,
      // so the response is downgraded rather than presented as supported.
      const insufficient = result.data.insufficientContext || citations.length === 0;

      logger?.info(
        { provider: result.provider, sources: context.blocks.length, citations: citations.length },
        'Knowledge answer generated',
      );

      return {
        answer: insufficient && !result.data.insufficientContext
          ? `${result.data.answer}\n\n(Note: this answer is not backed by a specific stored record.)`
          : result.data.answer,
        citations,
        insufficientContext: insufficient,
        sourcesConsulted: context.blocks.length,
        contextTrimmed: context.trimmed,
        provider: result.provider,
        generatedAt: now().toISOString(),
      };
    },

    async search({ userId, query, topK }) {
      return retrievalService.search({ userId, query, topK });
    },

    async status(userId) {
      return indexingService.getStatus(userId);
    },

    async reindex(userId) {
      return indexingService.reindexUser(userId);
    },
  });
}
