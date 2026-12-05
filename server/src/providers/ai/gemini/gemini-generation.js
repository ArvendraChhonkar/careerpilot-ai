import { GoogleGenAI } from '@google/genai';
import { GenerationProvider } from '../provider-interfaces.js';
import {
  AIError,
  AI_ERROR_CODES,
  invalidResponse,
  providerUnavailable,
  rateLimited,
  timeoutError,
} from '../ai-errors.js';

// Everything Gemini-specific lives in this file. The gateway and RAG services
// only ever see the GenerationProvider interface.
export class GeminiGenerationProvider extends GenerationProvider {
  constructor({ apiKey, model, timeoutMs, client }) {
    super();
    if (!apiKey && !client) throw new TypeError('Gemini requires an API key');
    this.model = model;
    this.timeoutMs = timeoutMs;
    // The key is never read again after construction and never logged.
    this.client = client ?? new GoogleGenAI({ apiKey });
  }

  get name() {
    return 'gemini';
  }

  // Translates SDK errors into the shared error vocabulary. Gemini reports
  // quota problems as 429 and oversized prompts as 400.
  #translate(error) {
    if (error instanceof AIError) return error;
    const status = error?.status ?? error?.code ?? error?.response?.status;
    const message = String(error?.message ?? '');

    if (/abort|timeout|cancel/i.test(message)) return timeoutError('gemini', this.timeoutMs);
    if (status === 429 || /rate.?limit|quota|RESOURCE_EXHAUSTED/i.test(message)) return rateLimited('gemini');
    if (status === 401 || status === 403 || /api key|permission|UNAUTHENTICATED/i.test(message)) {
      return new AIError({
        code: AI_ERROR_CODES.PROVIDER_NOT_CONFIGURED,
        provider: 'gemini',
        message: 'The cloud AI provider rejected its credentials.',
        statusCode: 503,
      });
    }
    if (status === 404 || /not found|unsupported model|INVALID_ARGUMENT.*model/i.test(message)) {
      return new AIError({
        code: AI_ERROR_CODES.MODEL_NOT_FOUND,
        provider: 'gemini',
        // The model name is configuration, not user data.
        message: `Model "${this.model}" is not available on the cloud provider.`,
        statusCode: 503,
      });
    }
    if (status >= 500) return providerUnavailable('gemini', 'The cloud AI provider is unavailable.');
    return invalidResponse('gemini', 'The cloud AI provider could not complete the request.');
  }

  async #call({ systemPrompt, userPrompt, temperature, maxOutputTokens, responseMimeType, responseSchema }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.client.models.generateContent({
        model: this.model,
        contents: userPrompt,
        config: {
          ...(systemPrompt ? { systemInstruction: systemPrompt } : {}),
          temperature,
          ...(maxOutputTokens ? { maxOutputTokens } : {}),
          ...(responseMimeType ? { responseMimeType } : {}),
          ...(responseSchema ? { responseSchema } : {}),
          abortSignal: controller.signal,
        },
      });

      const text = response?.text;
      if (typeof text !== 'string' || text.trim() === '') {
        throw invalidResponse('gemini', 'The cloud AI provider returned an empty answer.');
      }

      return { response, text };
    } catch (error) {
      throw this.#translate(error);
    } finally {
      clearTimeout(timer);
    }
  }

  #usage(response) {
    const usage = response?.usageMetadata;
    return {
      inputTokens: usage?.promptTokenCount ?? null,
      outputTokens: usage?.candidatesTokenCount ?? null,
    };
  }

  async generateText({ systemPrompt, userPrompt, temperature = 0.2, maxOutputTokens }) {
    const startedAt = Date.now();
    const { response, text } = await this.#call({ systemPrompt, userPrompt, temperature, maxOutputTokens });

    return {
      text,
      model: this.model,
      provider: 'gemini',
      usage: this.#usage(response),
      durationMs: Date.now() - startedAt,
    };
  }

  // Native JSON mode constrains the shape, and the caller still validates the
  // parsed object with Zod: the model is never trusted to obey the schema.
  async generateStructured({ systemPrompt, userPrompt, schema, temperature = 0.1 }) {
    const startedAt = Date.now();
    const { response, text } = await this.#call({
      systemPrompt,
      userPrompt,
      temperature,
      responseMimeType: 'application/json',
      responseSchema: schema,
    });

    return {
      text,
      raw: text,
      model: this.model,
      provider: 'gemini',
      usage: this.#usage(response),
      durationMs: Date.now() - startedAt,
    };
  }

  async health() {
    // A real call would cost quota on every status request; configuration
    // presence is what this adapter can assert cheaply and honestly.
    return { available: Boolean(this.client) };
  }
}
