import { HttpError } from '../../utils/http-errors.js';
import { AIError } from '../../providers/ai/ai-errors.js';
import { updateAISettingsSchema } from './ai-settings.service.js';
import { searchSchema, askSchema } from '../rag/retrieval/retrieval.service.js';

// Provider-neutral translation of AI errors into the project's envelope.
export function toHttpError(error) {
  if (error instanceof HttpError) return error;
  if (error instanceof AIError) {
    return new HttpError(error.statusCode ?? 503, error.code, error.message);
  }
  return error;
}

export function createAIController({ settingsService, aiService, ragService }) {
  const fail = (error) => { throw toHttpError(error); };

  return Object.freeze({
    getSettings: async (req, res) => {
      res.status(200).json({ success: true, data: await settingsService.get(req.user.id) });
    },

    updateSettings: async (req, res) => {
      const parsed = updateAISettingsSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }
      // Identity comes from the token; a body field cannot address another user.
      res.status(200).json({ success: true, data: await settingsService.update(req.user.id, parsed.data) });
    },

    providerStatus: async (req, res) => {
      const settings = await settingsService.get(req.user.id);
      let providers = [];
      try {
        providers = await aiService.providerStatus();
      } catch (error) {
        // A broken provider must not take the status endpoint down.
        fail(error);
      }
      res.status(200).json({
        success: true,
        data: {
          // No keys, tokens or endpoints: names and booleans only.
          providers,
          preferredProvider: settings.preferredProvider,
          cloudProcessingAllowed: settings.allowCloudProcessing,
          cloudFallbackAllowed: settings.allowCloudFallback,
          cloudAvailableOnServer: settings.cloudAvailableOnServer,
        },
      });
    },

    index: async (req, res) => {
      try {
        const result = await ragService.reindex(req.user.id);
        res.status(200).json({ success: true, data: { status: 'READY', ...result } });
      } catch (error) {
        fail(error);
      }
    },

    indexStatus: async (req, res) => {
      res.status(200).json({ success: true, data: await ragService.status(req.user.id) });
    },

    search: async (req, res) => {
      const parsed = searchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }
      try {
        const result = await ragService.search({
          userId: req.user.id,
          query: parsed.data.query,
          topK: parsed.data.topK,
        });
        res.status(200).json({ success: true, data: result });
      } catch (error) {
        fail(error);
      }
    },

    ask: async (req, res) => {
      const parsed = askSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }
      try {
        const result = await ragService.ask({ userId: req.user.id, question: parsed.data.question });
        res.status(200).json({ success: true, data: result });
      } catch (error) {
        fail(error);
      }
    },
  });
}
