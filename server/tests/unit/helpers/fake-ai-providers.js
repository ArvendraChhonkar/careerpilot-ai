import { GenerationProvider, EmbeddingProvider } from '../../../src/providers/ai/provider-interfaces.js';
import { AIError, AI_ERROR_CODES } from '../../../src/providers/ai/ai-errors.js';

// Deterministic stand-ins. They record every call so tests can assert on what
// the gateway actually sent, and they can be scripted to fail in specific ways.

export class FakeGenerationProvider extends GenerationProvider {
  constructor({ name = 'fake', text = 'fake answer', structured = null, usage } = {}) {
    super();
    this._name = name;
    this.text = text;
    this.structured = structured;
    this.usage = usage ?? { inputTokens: 10, outputTokens: 5 };
    this.calls = [];
    this.failures = [];
    this.healthResult = { available: true };
  }

  get name() {
    return this._name;
  }

  // Queue an error to throw on the next call(s).
  failWith(error) {
    this.failures.push(error);
    return this;
  }

  #maybeThrow() {
    const next = this.failures.shift();
    if (next) throw next;
  }

  async generateText(request) {
    this.calls.push({ kind: 'text', request });
    this.#maybeThrow();
    return { text: this.text, provider: this.name, model: 'fake-model', usage: this.usage, durationMs: 1 };
  }

  async generateStructured(request) {
    this.calls.push({ kind: 'structured', request });
    this.#maybeThrow();
    const text = typeof this.structured === 'function' ? this.structured(request) : JSON.stringify(this.structured ?? {});
    return { text, raw: text, provider: this.name, model: 'fake-model', usage: this.usage, durationMs: 1 };
  }

  async health() {
    return this.healthResult;
  }
}

export class FakeEmbeddingProvider extends EmbeddingProvider {
  constructor({ name = 'fake-embedding', dimensions = 4, model = 'fake-embed' } = {}) {
    super();
    this._name = name;
    this.dimensions = dimensions;
    this.modelName = model;
    this.calls = [];
    this.failures = [];
  }

  get name() {
    return this._name;
  }

  getDimensions() {
    return this.dimensions;
  }

  failWith(error) {
    this.failures.push(error);
    return this;
  }

  #vector(seed) {
    // A stable, deterministic unit-ish vector derived from the text, so equal
    // texts embed identically and different texts are distinguishable.
    let hash = 0;
    for (const char of String(seed)) hash = (hash * 31 + char.charCodeAt(0)) % 100000;
    return Array.from({ length: this.dimensions }, (_, index) => ((hash + index * 7) % 100) / 100);
  }

  async embedDocuments(texts) {
    this.calls.push({ kind: 'documents', texts });
    const failure = this.failures.shift();
    if (failure) throw failure;
    return texts.map((text) => (String(text).trim() ? this.#vector(text) : null));
  }

  async embedQuery(text) {
    this.calls.push({ kind: 'query', text });
    const failure = this.failures.shift();
    if (failure) throw failure;
    return this.#vector(text);
  }
}

export const aiError = (overrides) => new AIError(overrides);
export const unavailableError = (provider = 'fake') => new AIError({
  code: AI_ERROR_CODES.PROVIDER_UNAVAILABLE,
  provider,
  message: 'Provider down',
  retryable: true,
});
export const fatalError = (provider = 'fake') => new AIError({
  code: AI_ERROR_CODES.INVALID_RESPONSE,
  provider,
  message: 'Bad response',
  retryable: false,
});
