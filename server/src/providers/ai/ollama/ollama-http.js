import {
  AIError,
  AI_ERROR_CODES,
  invalidResponse,
  modelNotFound,
  providerUnavailable,
  rateLimited,
  timeoutError,
} from '../ai-errors.js';

// Shared HTTP plumbing for the Ollama adapters: one timeout per request, a
// bounded retry for transient failures, and translation of every failure mode
// into a neutral AIError. Nothing here retries a 404 (unknown model) or a 400
// (bad request), because repeating them just wastes the GPU.
export function createOllamaHttp({ baseUrl, timeoutMs, fetchImpl = globalThis.fetch, maxAttempts = 2 }) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');

  const root = baseUrl.replace(/\/+$/, '');

  async function request(method, path, body, attemptCount) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response;
    try {
      response = await fetchImpl(`${root}${path}`, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw timeoutError('ollama', timeoutMs);
      // Connection refused / DNS failure: the daemon is not running.
      throw providerUnavailable('ollama', 'The local AI provider is not reachable.');
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 404 && body?.model) throw modelNotFound('ollama', body.model);
    if (response.status === 429) throw rateLimited('ollama');

    if (!response.ok) {
      let message = '';
      try {
        const payload = await response.json();
        // Ollama returns { error: "..." } with useful, non-sensitive text.
        message = typeof payload?.error === 'string' ? payload.error.slice(0, 200) : '';
      } catch {
        message = '';
      }

      // Older Ollama daemons refuse embeddings unless started with them enabled.
      if (/does not support embeddings/i.test(message)) {
        throw new AIError({
          code: AI_ERROR_CODES.EMBEDDING_UNAVAILABLE,
          provider: 'ollama',
          message: 'The local AI runtime was started without embedding support.',
          statusCode: 503,
        });
      }

      const transient = response.status >= 500;
      if (transient && attemptCount < maxAttempts) {
        return request(method, path, body, attemptCount + 1);
      }
      throw new AIError({
        code: transient ? AI_ERROR_CODES.PROVIDER_UNAVAILABLE : AI_ERROR_CODES.INVALID_RESPONSE,
        provider: 'ollama',
        message: transient
          ? 'The local AI provider failed to process the request.'
          : 'The local AI provider rejected the request.',
        retryable: transient,
        statusCode: transient ? 503 : 502,
      });
    }

    try {
      return await response.json();
    } catch {
      throw invalidResponse('ollama', 'The local AI provider returned malformed JSON.');
    }
  }

  return {
    post(path, body) {
      return request('POST', path, body, 1);
    },
    get(path) {
      return request('GET', path, undefined, 1);
    },
  };
}
