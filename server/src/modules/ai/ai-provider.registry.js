// Registry of available providers. Registration is explicit so tests can
// assemble a gateway from fakes without any network access.
export class ProviderRegistry {
  constructor() {
    this.generation = new Map();
    this.embedding = new Map();
  }

  registerGeneration(provider) {
    if (!provider?.name) throw new TypeError('A generation provider needs a name');
    this.generation.set(provider.name, provider);
    return this;
  }

  registerEmbedding(provider) {
    if (!provider?.name) throw new TypeError('An embedding provider needs a name');
    this.embedding.set(provider.name, provider);
    return this;
  }

  getGeneration(name) {
    return this.generation.get(name) ?? null;
  }

  getEmbedding(name) {
    return this.embedding.get(name) ?? null;
  }

  hasGeneration(name) {
    return this.generation.has(name);
  }

  hasEmbedding(name) {
    return this.embedding.has(name);
  }

  listGeneration() {
    return [...this.generation.keys()];
  }

  listEmbedding() {
    return [...this.embedding.keys()];
  }
}
