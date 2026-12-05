// Validates embedding vectors coming from any provider. A vector with the wrong
// length, a NaN or an Infinity would silently poison similarity scores, so each
// array is checked before it is stored or compared.
import { AIError, AI_ERROR_CODES } from './ai-errors.js';

export function validateEmbedding(vector, { dimensions, provider = 'unknown', context = 'embedding' }) {
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new AIError({
      code: AI_ERROR_CODES.EMBEDDING_INVALID,
      provider,
      message: `${context}: expected a non-empty array of numbers.`,
      statusCode: 502,
    });
  }

  if (vector.length !== dimensions) {
    throw new AIError({
      code: AI_ERROR_CODES.EMBEDDING_DIMENSION_MISMATCH,
      provider,
      message: `${context}: expected ${dimensions} dimensions but received ${vector.length}.`,
      statusCode: 502,
    });
  }

  for (let index = 0; index < vector.length; index += 1) {
    const value = vector[index];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new AIError({
        code: AI_ERROR_CODES.EMBEDDING_INVALID,
        provider,
        message: `${context}: vector contains a non-finite value at index ${index}.`,
        statusCode: 502,
      });
    }
  }

  return vector;
}

// Splits an array into fixed-size batches so a large document does not spike
// memory on a small machine or exceed the provider's request limit.
export function batchItems(items, batchSize) {
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new TypeError('batchSize must be a positive integer');
  const batches = [];
  for (let index = 0; index < items.length; index += batchSize) {
    batches.push(items.slice(index, index + batchSize));
  }
  return batches;
}

// Minimal concurrency gate. Local inference must run with a limit of 1 on this
// hardware, so callers wrap expensive work in this rather than firing in parallel.
export function createConcurrencyLimiter(limit) {
  if (!Number.isInteger(limit) || limit < 1) throw new TypeError('limit must be a positive integer');

  let active = 0;
  const queue = [];

  function next() {
    if (active >= limit || queue.length === 0) return;
    active += 1;
    const { task, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => {
        active -= 1;
        next();
      });
  }

  return {
    run(task) {
      return new Promise((resolve, reject) => {
        queue.push({ task, resolve, reject });
        next();
      });
    },
    get active() { return active; },
    get pending() { return queue.length; },
  };
}
