import { AIError, AI_ERROR_CODES } from '../../providers/ai/ai-errors.js';

// Extracts a JSON value from a model answer. Small local models often wrap JSON
// in markdown fences or add a sentence before it, so the first complete object
// or array is located rather than assuming the whole reply is bare JSON.
export function parseJsonFromText(text) {
  const raw = String(text ?? '').trim();
  if (!raw) throw new Error('Empty response');

  const withoutFences = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(withoutFences);
  } catch {
    // Fall through to scanning.
  }

  const start = withoutFences.search(/[{[]/);
  if (start === -1) throw new Error('No JSON found');

  const open = withoutFences[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < withoutFences.length; index += 1) {
    const char = withoutFences[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') inString = true;
    else if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) {
        return JSON.parse(withoutFences.slice(start, index + 1));
      }
    }
  }

  throw new Error('Unterminated JSON');
}

// Short, non-identifying task label used in logs. Task names are developer
// constants, never user input, so this cannot leak prompt content.
function taskLabel(task) {
  return typeof task === 'string' && /^[A-Z0-9_]{1,40}$/.test(task) ? task : 'UNKNOWN';
}

export function createAIService({
  registry,
  selector,
  logger,
  generationLimiter,
  defaultEmbeddingProvider = 'ollama',
  maxRetries = 1,
}) {
  if (!registry || !selector) throw new TypeError('createAIService requires registry and selector');

  const limiter = generationLimiter ?? { run: (task) => task() };

  // Walks the plan from the selector: one retry per provider for retryable
  // faults, then the next provider in the fallback chain.
  async function attemptGeneration({ plan, invoke, task }) {
    let lastError;

    for (const provider of plan.ordered) {
      const attempts = provider === plan.ordered[0] ? maxRetries + 1 : 1;
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          // Local inference is serialised so one request never loads a second model.
          const result = await limiter.run(() => invoke(provider));
          logger?.info(
            { task: taskLabel(task), provider: provider.name, attempts: attempt },
            'AI generation succeeded',
          );
          return result;
        } catch (error) {
          lastError = error instanceof AIError ? error : new AIError({
            code: AI_ERROR_CODES.PROVIDER_UNAVAILABLE,
            provider: provider.name,
            message: 'The AI provider failed unexpectedly.',
          });

          logger?.warn(
            { task: taskLabel(task), provider: provider.name, errorCode: lastError.code, attempt },
            'AI generation attempt failed',
          );

          if (!lastError.retryable || attempt === attempts) break;
        }
      }
    }

    throw lastError;
  }

  return Object.freeze({
    // settings is the caller's AIUserSettings row; it is the only consent source.
    async generateText({ task, mode, settings, systemPrompt, userPrompt, temperature, maxOutputTokens, model, timeoutMs }) {
      if (!settings) throw new TypeError('AI settings are required for provider selection');
      const plan = selector.plan({ mode, settings });

      return attemptGeneration({
        plan,
        task,
        invoke: (provider) => provider.generateText({
          systemPrompt,
          userPrompt,
          temperature,
          maxOutputTokens,
          model,
          timeoutMs,
        }),
      });
    },

    async generateStructured({ task, mode, settings, systemPrompt, userPrompt, schema, zodSchema, temperature, model, timeoutMs }) {
      if (!settings) throw new TypeError('AI settings are required for provider selection');
      if (!zodSchema) throw new TypeError('generateStructured requires a Zod schema');
      const plan = selector.plan({ mode, settings });

      const result = await attemptGeneration({
        plan,
        task,
        invoke: (provider) => provider.generateStructured({
          systemPrompt,
          userPrompt,
          schema,
          temperature,
          model,
          timeoutMs,
        }),
      });

      // Every provider answer is re-validated here. Provider-native JSON mode is
      // an optimisation, never a substitute for this check.
      let parsed;
      try {
        parsed = parseJsonFromText(result.text ?? result.raw);
      } catch {
        throw new AIError({
          code: AI_ERROR_CODES.INVALID_STRUCTURED_OUTPUT,
          provider: result.provider,
          message: 'The AI provider did not return valid JSON.',
          statusCode: 502,
        });
      }

      const validated = zodSchema.safeParse(parsed);
      if (!validated.success) {
        throw new AIError({
          code: AI_ERROR_CODES.INVALID_STRUCTURED_OUTPUT,
          provider: result.provider,
          message: 'The AI provider returned data that did not match the expected structure.',
          statusCode: 502,
          details: validated.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }

      return { ...result, data: validated.data };
    },

    // Embeddings are a separate provider family; they never consult user consent
    // because the initial implementation is local-only.
    embeddingProvider(name = defaultEmbeddingProvider) {
      const provider = registry.getEmbedding(name);
      if (!provider) {
        throw new AIError({
          code: AI_ERROR_CODES.EMBEDDING_UNAVAILABLE,
          provider: name,
          message: 'No embedding provider is configured.',
          statusCode: 503,
        });
      }
      return provider;
    },

    async providerStatus() {
      const entries = [];
      for (const name of registry.listGeneration()) {
        const provider = registry.getGeneration(name);
        let health = { available: false };
        try {
          health = await provider.health();
        } catch {
          health = { available: false };
        }
        entries.push({
          name,
          capability: 'generation',
          available: health.available,
          configured: name !== 'gemini' || selector.cloudEnabled,
          cloud: name === 'gemini',
        });
      }
      for (const name of registry.listEmbedding()) {
        entries.push({
          name,
          capability: 'embedding',
          configured: true,
          cloud: false,
          dimensions: registry.getEmbedding(name).getDimensions(),
        });
      }
      return entries;
    },
  });
}
