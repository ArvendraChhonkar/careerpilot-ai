import { EmbeddingProvider } from '../provider-interfaces.js';
import { invalidResponse, providerUnavailable } from '../ai-errors.js';
import { batchItems, createConcurrencyLimiter, validateEmbedding } from '../embedding-utils.js';

// Ollama embeddings adapter (/api/embed). Batches are small and requests are
// serialised: on a 4 GB GPU, concurrent embedding requests only add memory
// pressure without improving throughput.
export class OllamaEmbeddingProvider extends EmbeddingProvider {
  constructor({ http, model, dimensions, batchSize = 8, concurrency = 1 }) {
    super();
    this.http = http;
    this.model = model;
    this.dimensions = dimensions;
    this.batchSize = batchSize;
    this.limiter = createConcurrencyLimiter(concurrency);
  }

  get name() {
    return 'ollama';
  }

  getDimensions() {
    return this.dimensions;
  }

  get modelName() {
    return this.model;
  }

  async #embedBatch(inputs) {
    const payload = await this.limiter.run(() => this.http.post('/api/embed', {
      model: this.model,
      input: inputs,
      keep_alive: '5m',
    }));

    // Ollama returns { embeddings: number[][] }; a malformed shape is a provider fault.
    const embeddings = payload?.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== inputs.length) {
      throw invalidResponse('ollama', 'The local embedding provider returned an unexpected shape.');
    }

    return embeddings.map((vector, index) => validateEmbedding(vector, {
      dimensions: this.dimensions,
      provider: 'ollama',
      context: `embedding ${index + 1} of ${inputs.length}`,
    }));
  }

  // Empty or whitespace-only strings are skipped rather than sent to the model,
  // and returned as null so callers can keep their positions aligned.
  async embedDocuments(texts) {
    if (!Array.isArray(texts)) throw new TypeError('embedDocuments expects an array of strings');
    if (texts.length === 0) return [];

    const vectors = new Array(texts.length).fill(null);
    const indexed = texts
      .map((text, index) => ({ text: String(text ?? '').trim(), index }))
      .filter((entry) => entry.text.length > 0);

    for (const batch of batchItems(indexed, this.batchSize)) {
      const embedded = await this.#embedBatch(batch.map((entry) => entry.text));
      embedded.forEach((vector, offset) => {
        vectors[batch[offset].index] = vector;
      });
    }

    return vectors;
  }

  async embedQuery(text) {
    const trimmed = String(text ?? '').trim();
    if (!trimmed) throw new TypeError('embedQuery expects a non-empty string');
    const [vector] = await this.#embedBatch([trimmed]);
    return vector;
  }

  async health() {
    try {
      await this.#embedBatch(['health probe']);
      return { available: true };
    } catch (error) {
      return { available: false, reason: error?.code ?? 'unreachable' };
    }
  }
}
