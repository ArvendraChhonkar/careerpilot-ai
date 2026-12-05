// Provider-neutral AI errors. Every adapter translates its own failure modes
// into these, so the gateway, RAG and routes never see a vendor-specific shape.
//
// `retryable` tells the gateway whether a bounded retry could plausibly help
// (a timeout or a 503) versus a permanent problem (bad key, unknown model).
export class AIError extends Error {
  constructor({ code, message, provider, retryable = false, statusCode = 503, details } = {}) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    this.provider = provider;
    this.retryable = retryable;
    // HTTP status the API should surface for this failure.
    this.statusCode = statusCode;
    this.details = details;
  }
}

export const AI_ERROR_CODES = Object.freeze({
  PROVIDER_UNAVAILABLE: 'AI_PROVIDER_UNAVAILABLE',
  PROVIDER_NOT_CONFIGURED: 'AI_PROVIDER_NOT_CONFIGURED',
  CLOUD_NOT_PERMITTED: 'AI_CLOUD_NOT_PERMITTED',
  TIMEOUT: 'AI_TIMEOUT',
  MODEL_NOT_FOUND: 'AI_MODEL_NOT_FOUND',
  INVALID_RESPONSE: 'AI_INVALID_RESPONSE',
  INVALID_STRUCTURED_OUTPUT: 'AI_INVALID_STRUCTURED_OUTPUT',
  RATE_LIMITED: 'AI_RATE_LIMITED',
  EMBEDDING_INVALID: 'AI_EMBEDDING_INVALID',
  EMBEDDING_DIMENSION_MISMATCH: 'AI_EMBEDDING_DIMENSION_MISMATCH',
  EMBEDDING_UNAVAILABLE: 'AI_EMBEDDING_UNAVAILABLE',
});

export function providerUnavailable(provider, message = 'The AI provider is unavailable.') {
  return new AIError({ code: AI_ERROR_CODES.PROVIDER_UNAVAILABLE, provider, message, retryable: true });
}

export function providerNotConfigured(provider, message = 'The AI provider is not configured.') {
  return new AIError({ code: AI_ERROR_CODES.PROVIDER_NOT_CONFIGURED, provider, message, statusCode: 503 });
}

export function cloudNotPermitted() {
  return new AIError({
    code: AI_ERROR_CODES.CLOUD_NOT_PERMITTED,
    provider: 'gemini',
    message: 'Cloud processing is not enabled for this account.',
    statusCode: 403,
  });
}

export function timeoutError(provider, timeoutMs) {
  return new AIError({
    code: AI_ERROR_CODES.TIMEOUT,
    provider,
    message: `The AI provider did not respond within ${timeoutMs}ms.`,
    retryable: true,
    statusCode: 504,
  });
}

export function modelNotFound(provider, model) {
  return new AIError({
    code: AI_ERROR_CODES.MODEL_NOT_FOUND,
    provider,
    // The model name is configuration, not user data, so it is safe to include.
    message: `Model "${model}" is not available on the ${provider} provider.`,
    statusCode: 503,
  });
}

export function invalidResponse(provider, message = 'The AI provider returned an unusable response.', details) {
  return new AIError({ code: AI_ERROR_CODES.INVALID_RESPONSE, provider, message, statusCode: 502, details });
}

export function rateLimited(provider) {
  return new AIError({
    code: AI_ERROR_CODES.RATE_LIMITED,
    provider,
    message: 'The AI provider is rate limiting requests. Try again shortly.',
    retryable: true,
    statusCode: 429,
  });
}
