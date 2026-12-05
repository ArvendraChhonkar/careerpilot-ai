// Conceptual base class: generation and embeddings are deliberately separate
// interfaces so a provider can implement one without the other.
//
// A generation provider returns a neutral shape:
//   { text, usage: { inputTokens, outputTokens }, model, provider, durationMs }
export class GenerationProvider {
  get name() {
    throw new Error('GenerationProvider.name must be implemented');
  }

  get capabilities() {
    return { text: true, structured: true };
  }

  // eslint-disable-next-line no-unused-vars
  async generateText({ systemPrompt, userPrompt, model, temperature, maxOutputTokens, timeoutMs }) {
    throw new Error('Not implemented');
  }

  // eslint-disable-next-line no-unused-vars
  async generateStructured({ systemPrompt, userPrompt, schema, model, temperature, timeoutMs }) {
    throw new Error('Not implemented');
  }

  // Lightweight, non-billable check used by the status endpoint.
  async health() {
    return { available: true };
  }
}

export class EmbeddingProvider {
  get name() {
    throw new Error('EmbeddingProvider.name must be implemented');
  }

  // eslint-disable-next-line no-unused-vars
  async embedDocuments(texts) {
    throw new Error('Not implemented');
  }

  // eslint-disable-next-line no-unused-vars
  async embedQuery(text) {
    throw new Error('Not implemented');
  }

  getDimensions() {
    throw new Error('Not implemented');
  }

  async health() {
    return { available: true };
  }
}
