import { GenerationProvider } from '../provider-interfaces.js';
import { invalidResponse } from '../ai-errors.js';

// Ollama chat adapter. Non-streaming by design: the gateway needs the whole
// answer to validate it, and streaming adds complexity without benefit here.
export class OllamaGenerationProvider extends GenerationProvider {
  constructor({ http, model, keepAlive, timeoutMs }) {
    super();
    this.http = http;
    this.model = model;
    this.keepAlive = keepAlive;
    this.timeoutMs = timeoutMs;
  }

  get name() {
    return 'ollama';
  }

  async generateText({ systemPrompt, userPrompt, model, temperature = 0.2, maxOutputTokens, timeoutMs }) {
    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push({ role: 'user', content: userPrompt });

    const payload = await this.http.post('/api/chat', {
      model: model ?? this.model,
      messages,
      stream: false,
      keep_alive: this.keepAlive,
      options: {
        temperature,
        ...(maxOutputTokens ? { num_predict: maxOutputTokens } : {}),
      },
    });

    const text = payload?.message?.content;
    if (typeof text !== 'string' || text.trim() === '') {
      throw invalidResponse('ollama', 'The local AI provider returned an empty answer.');
    }

    return {
      text,
      model: payload.model ?? model ?? this.model,
      provider: 'ollama',
      usage: {
        // Ollama reports token counts only once the response is complete.
        inputTokens: payload.prompt_eval_count ?? null,
        outputTokens: payload.eval_count ?? null,
      },
      durationMs: typeof payload.total_duration === 'number' ? Math.round(payload.total_duration / 1e6) : null,
    };
  }

  // Structured output is requested as JSON and validated by the caller with Zod.
  // The adapter never trusts the model to honour a schema on its own.
  async generateStructured({ systemPrompt, userPrompt, schema, model, temperature, timeoutMs }) {
    const jsonInstruction = [
      systemPrompt,
      'Respond with a single valid JSON object and nothing else.',
      'Do not wrap the JSON in markdown fences or add commentary.',
      schema ? `The JSON must satisfy this JSON Schema:\n${JSON.stringify(schema)}` : '',
    ].filter(Boolean).join('\n\n');

    const result = await this.generateText({
      systemPrompt: jsonInstruction,
      userPrompt,
      model,
      temperature,
      timeoutMs,
    });

    return { ...result, raw: result.text };
  }

  // /api/tags is cheap and local; it answers whether the model exists at all.
  // The caller (status endpoint) caches the result, so this is not a hot path.
  async health() {
    try {
      const response = await this.http.get('/api/tags');
      const names = (response.models ?? []).map((entry) => entry.name);
      return { available: names.includes(this.model), installedModels: names.length };
    } catch (error) {
      return { available: false, reason: error?.code ?? 'unreachable' };
    }
  }
}
