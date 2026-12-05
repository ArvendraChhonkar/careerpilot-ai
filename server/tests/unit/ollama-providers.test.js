import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOllamaHttp } from '../../src/providers/ai/ollama/ollama-http.js';
import { OllamaGenerationProvider } from '../../src/providers/ai/ollama/ollama-generation.js';
import { OllamaEmbeddingProvider } from '../../src/providers/ai/ollama/ollama-embedding.js';

// Captures requests and replies from a route table keyed by path fragment.
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    for (const [fragment, respond] of Object.entries(routes)) {
      if (url.includes(fragment)) return typeof respond === 'function' ? respond(url, init) : respond;
    }
    return new Response('not found', { status: 404 });
  };
  impl.calls = calls;
  return impl;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' },
});

function generation(fetch, overrides = {}) {
  const http = createOllamaHttp({ baseUrl: 'http://127.0.0.1:11434', timeoutMs: 5000, fetchImpl: fetch });
  return new OllamaGenerationProvider({ http, model: 'qwen25-coder-3b:latest', keepAlive: '5m', timeoutMs: 5000, ...overrides });
}

test('generation posts to /api/chat with stream disabled and returns usage', async () => {
  const fetch = fakeFetch({
    '/api/chat': json({
      model: 'qwen25-coder-3b:latest',
      message: { role: 'assistant', content: 'Hello there' },
      done: true,
      prompt_eval_count: 12,
      eval_count: 3,
      total_duration: 250_000_000,
    }),
  });

  const result = await generation(fetch).generateText({ systemPrompt: 'be brief', userPrompt: 'hi' });

  assert.equal(result.text, 'Hello there');
  assert.equal(result.provider, 'ollama');
  assert.deepEqual(result.usage, { inputTokens: 12, outputTokens: 3 });
  assert.equal(result.durationMs, 250);

  const body = fetch.calls[0].body;
  assert.equal(body.stream, false);
  assert.equal(body.keep_alive, '5m');
  assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user']);
});

test('an empty answer is treated as an invalid response', async () => {
  const fetch = fakeFetch({ '/api/chat': json({ message: { content: '   ' } }) });
  await assert.rejects(
    () => generation(fetch).generateText({ userPrompt: 'hi' }),
    (error) => error.code === 'AI_INVALID_RESPONSE',
  );
});

test('a connection failure becomes a clear provider-unavailable error', async () => {
  const fetch = async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); };
  await assert.rejects(
    () => generation(fetch).generateText({ userPrompt: 'hi' }),
    (error) => error.code === 'AI_PROVIDER_UNAVAILABLE' && /not reachable/.test(error.message),
  );
});

test('a missing model maps to a model-not-found error', async () => {
  const fetch = fakeFetch({ '/api/chat': json({ error: 'model not found' }, 404) });
  await assert.rejects(
    () => generation(fetch).generateText({ userPrompt: 'hi' }),
    (error) => error.code === 'AI_MODEL_NOT_FOUND',
  );
});

test('a timeout aborts the request and reports the configured duration', async () => {
  const fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
  });
  const http = createOllamaHttp({ baseUrl: 'http://127.0.0.1:11434', timeoutMs: 50, fetchImpl: fetch });
  const provider = new OllamaGenerationProvider({ http, model: 'm', keepAlive: '5m', timeoutMs: 50 });

  await assert.rejects(
    () => provider.generateText({ userPrompt: 'hi' }),
    (error) => error.code === 'AI_TIMEOUT' && /50ms/.test(error.message),
  );
});

test('a transient 500 is retried once, then succeeds', async () => {
  let attempt = 0;
  const fetch = fakeFetch({
    '/api/chat': () => {
      attempt += 1;
      return attempt === 1
        ? json({ error: 'overloaded' }, 500)
        : json({ message: { content: 'second try' } });
    },
  });

  const result = await generation(fetch).generateText({ userPrompt: 'hi' });
  assert.equal(result.text, 'second try');
  assert.equal(fetch.calls.length, 2);
});

test('malformed JSON is reported as an invalid response', async () => {
  const fetch = fakeFetch({ '/api/chat': new Response('not json', { status: 200 }) });
  await assert.rejects(
    () => generation(fetch).generateText({ userPrompt: 'hi' }),
    (error) => error.code === 'AI_INVALID_RESPONSE',
  );
});

test('structured generation asks for bare JSON and returns the raw text', async () => {
  const fetch = fakeFetch({ '/api/chat': json({ message: { content: '{"summary":"ok"}' } }) });
  const result = await generation(fetch).generateStructured({
    systemPrompt: 'analyse',
    userPrompt: 'u',
    schema: { type: 'object' },
  });

  assert.equal(result.raw, '{"summary":"ok"}');
  const system = fetch.calls[0].body.messages[0].content;
  assert.match(system, /single valid JSON object/);
  assert.match(system, /JSON Schema/);
});

// --- embeddings ----------------------------------------------------------

function embedding(fetch, overrides = {}) {
  const http = createOllamaHttp({ baseUrl: 'http://127.0.0.1:11434', timeoutMs: 5000, fetchImpl: fetch });
  return new OllamaEmbeddingProvider({
    http,
    model: 'nomic-embed-text:v1.5',
    dimensions: 4,
    batchSize: 2,
    concurrency: 1,
    ...overrides,
  });
}

const vec = (n) => Array.from({ length: 4 }, (_, i) => (n + i) / 10);

test('a single query embedding is returned and dimension-checked', async () => {
  const fetch = fakeFetch({ '/api/embed': json({ embeddings: [vec(1)] }) });
  const vector = await embedding(fetch).embedQuery('hello');

  assert.equal(vector.length, 4);
  assert.equal(fetch.calls[0].body.model, 'nomic-embed-text:v1.5');
  assert.deepEqual(fetch.calls[0].body.input, ['hello']);
});

test('documents are embedded in batches and keep their order', async () => {
  const fetch = fakeFetch({
    '/api/embed': (_url, init) => {
      const { input } = JSON.parse(init.body);
      return json({ embeddings: input.map((text) => vec(text.length)) });
    },
  });

  const vectors = await embedding(fetch).embedDocuments(['a', 'bb', 'ccc']);

  assert.equal(vectors.length, 3);
  assert.equal(fetch.calls.length, 2, 'three items with batchSize 2 uses two requests');
  assert.deepEqual(fetch.calls[0].body.input, ['a', 'bb']);
  assert.deepEqual(fetch.calls[1].body.input, ['ccc']);
});

test('blank documents are skipped and align with null placeholders', async () => {
  const fetch = fakeFetch({ '/api/embed': json({ embeddings: [vec(1)] }) });
  const vectors = await embedding(fetch).embedDocuments(['', '  ', 'real']);
  assert.deepEqual(vectors.map((v) => (v === null ? null : v.length)), [null, null, 4]);
});

test('wrong embedding dimensions are rejected', async () => {
  const fetch = fakeFetch({ '/api/embed': json({ embeddings: [[0.1, 0.2]] }) });
  await assert.rejects(
    () => embedding(fetch).embedQuery('hi'),
    (error) => error.code === 'AI_EMBEDDING_DIMENSION_MISMATCH',
  );
});

test('NaN and Infinity values are rejected', async () => {
  for (const bad of [[0.1, NaN, 0.3, 0.4], [0.1, Infinity, 0.3, 0.4]]) {
    const fetch = fakeFetch({ '/api/embed': json({ embeddings: [bad] }) });
    await assert.rejects(
      () => embedding(fetch).embedQuery('hi'),
      (error) => error.code === 'AI_EMBEDDING_INVALID',
    );
  }
});

test('a daemon without embedding support gives a specific error', async () => {
  const fetch = fakeFetch({
    '/api/embed': json({ error: 'This server does not support embeddings. Start it with `--embeddings`' }, 501),
  });
  await assert.rejects(
    () => embedding(fetch).embedQuery('hi'),
    (error) => error.code === 'AI_EMBEDDING_UNAVAILABLE' && /without embedding support/.test(error.message),
  );
});

test('an unexpected embedding shape is rejected', async () => {
  const fetch = fakeFetch({ '/api/embed': json({ embeddings: 'nope' }) });
  await assert.rejects(
    () => embedding(fetch).embedQuery('hi'),
    (error) => error.code === 'AI_INVALID_RESPONSE',
  );
});

test('provider failures during embedding propagate', async () => {
  const fetch = fakeFetch({ '/api/embed': json({ error: 'out of memory' }, 500) });
  const provider = embedding(fetch);
  await assert.rejects(() => provider.embedDocuments(['a']), (error) => Boolean(error.code));
});
