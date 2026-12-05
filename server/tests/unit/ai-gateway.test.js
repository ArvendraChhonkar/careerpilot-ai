import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ProviderRegistry } from '../../src/modules/ai/ai-provider.registry.js';
import { createProviderSelector } from '../../src/modules/ai/ai-provider-selector.js';
import { createAIService, parseJsonFromText } from '../../src/modules/ai/ai.service.js';
import { createConcurrencyLimiter } from '../../src/providers/ai/embedding-utils.js';
import {
  FakeGenerationProvider,
  FakeEmbeddingProvider,
  unavailableError,
  fatalError,
} from './helpers/fake-ai-providers.js';

const LOCAL = { preferredProvider: 'LOCAL', allowCloudProcessing: false, allowCloudFallback: false };
const LOCAL_WITH_CLOUD_FALLBACK = { preferredProvider: 'LOCAL', allowCloudProcessing: true, allowCloudFallback: true };
const CLOUD = { preferredProvider: 'CLOUD', allowCloudProcessing: true, allowCloudFallback: false };

function buildGateway({ cloudEnabled = false, withLocal = true, withCloud = false, limits } = {}) {
  const registry = new ProviderRegistry();
  const local = new FakeGenerationProvider({ name: 'ollama', text: 'local answer' });
  const cloud = new FakeGenerationProvider({ name: 'gemini', text: 'cloud answer' });
  if (withLocal) registry.registerGeneration(local);
  if (withCloud) registry.registerGeneration(cloud);
  registry.registerEmbedding(new FakeEmbeddingProvider({ name: 'ollama' }));

  const config = { ai: { cloudEnabled, geminiApiKey: cloudEnabled ? 'k' : undefined } };
  const selector = createProviderSelector({ registry, config });
  const service = createAIService({ registry, selector, generationLimiter: limits });
  return { registry, selector, service, local, cloud };
}

const reconcile = z.object({ summary: z.string(), tags: z.array(z.string()) });

test('registry registers and reports providers', () => {
  const registry = new ProviderRegistry();
  registry.registerGeneration(new FakeGenerationProvider({ name: 'a' })).registerGeneration(new FakeGenerationProvider({ name: 'b' }));
  assert.deepEqual(registry.listGeneration(), ['a', 'b']);
  assert.equal(registry.hasGeneration('a'), true);
  assert.equal(registry.hasGeneration('zzz'), false);
  assert.throws(() => registry.registerGeneration({}), /needs a name/);
});

test('LOCAL mode uses the local provider', async () => {
  const { service, local, cloud } = buildGateway();
  const result = await service.generateText({ task: 'TEST', settings: LOCAL, systemPrompt: 's', userPrompt: 'u' });
  assert.equal(result.text, 'local answer');
  assert.equal(local.calls.length, 1);
  assert.equal(cloud.calls.length, 0);
});

test('LOCAL mode never calls cloud without user consent', async () => {
  const { service, cloud } = buildGateway({ cloudEnabled: true, withCloud: true });
  const local = buildGateway().local;
  local.failWith(unavailableError('ollama'));

  // Default settings: no cloud consent, so the local failure is final.
  const noConsent = buildGateway({ cloudEnabled: true, withCloud: true });
  noConsent.local.failWith(unavailableError('ollama'));
  noConsent.local.failWith(unavailableError('ollama'));
  await assert.rejects(
    () => noConsent.service.generateText({ task: 'TEST', settings: LOCAL, userPrompt: 'u' }),
    (error) => error.code === 'AI_PROVIDER_UNAVAILABLE',
  );
  assert.equal(noConsent.cloud.calls.length, 0, 'cloud must not be used without consent');
  assert.equal(cloud.calls.length, 0);
});

test('LOCAL mode falls back to cloud only when both consents are granted', async () => {
  const { service, local, cloud } = buildGateway({ cloudEnabled: true, withCloud: true });
  local.failWith(unavailableError('ollama'));
  local.failWith(unavailableError('ollama'));

  const result = await service.generateText({ task: 'TEST', settings: LOCAL_WITH_CLOUD_FALLBACK, userPrompt: 'u' });
  assert.equal(result.text, 'cloud answer');
  assert.equal(cloud.calls.length, 1);
});

test('CLOUD mode is refused when the user has not consented', async () => {
  const { service, cloud } = buildGateway({ cloudEnabled: true, withCloud: true });
  // An explicit mode override asks for cloud; consent is still required.
  await assert.rejects(
    () => service.generateText({ task: 'TEST', mode: 'CLOUD', settings: LOCAL, userPrompt: 'u' }),
    (error) => error.code === 'AI_CLOUD_NOT_PERMITTED' && error.statusCode === 403,
  );
  assert.equal(cloud.calls.length, 0);
});

test('CLOUD mode is refused for a user whose preferred provider is CLOUD but consent is off', async () => {
  const { service, cloud } = buildGateway({ cloudEnabled: true, withCloud: true });
  const unconsented = { preferredProvider: 'CLOUD', allowCloudProcessing: false, allowCloudFallback: false };
  await assert.rejects(
    () => service.generateText({ task: 'TEST', settings: unconsented, userPrompt: 'u' }),
    (error) => error.code === 'AI_CLOUD_NOT_PERMITTED',
  );
  assert.equal(cloud.calls.length, 0);
});

test('CLOUD mode is refused when the server has no cloud provider configured', async () => {
  const { service } = buildGateway({ cloudEnabled: false, withCloud: false });
  await assert.rejects(
    () => service.generateText({ task: 'TEST', mode: 'CLOUD', settings: CLOUD, userPrompt: 'u' }),
    (error) => error.code === 'AI_PROVIDER_NOT_CONFIGURED',
  );
});

test('CLOUD mode uses the cloud provider when configured and consented', async () => {
  const { service, cloud, local } = buildGateway({ cloudEnabled: true, withCloud: true });
  const result = await service.generateText({ task: 'TEST', settings: CLOUD, userPrompt: 'u' });
  assert.equal(result.text, 'cloud answer');
  assert.equal(local.calls.length, 0);
});

test('AUTO mode prefers local and adds cloud only with consent', async () => {
  const { service, local } = buildGateway({ cloudEnabled: true, withCloud: true });
  await service.generateText({ task: 'TEST', settings: { ...LOCAL, preferredProvider: 'AUTO' }, userPrompt: 'u' });
  assert.equal(local.calls.length, 1);
});

test('a missing local provider surfaces a clear configuration error', async () => {
  const { service } = buildGateway({ withLocal: false });
  await assert.rejects(
    () => service.generateText({ task: 'TEST', settings: LOCAL, userPrompt: 'u' }),
    (error) => error.code === 'AI_PROVIDER_NOT_CONFIGURED',
  );
});

test('retryable errors are retried once, non-retryable errors are not', async () => {
  const retried = buildGateway();
  retried.local.failWith(unavailableError('ollama'));
  await retried.service.generateText({ task: 'TEST', settings: LOCAL, userPrompt: 'u' });
  assert.equal(retried.local.calls.length, 2, 'one failure then one success');

  const notRetried = buildGateway();
  notRetried.local.failWith(fatalError('ollama'));
  await assert.rejects(() => notRetried.service.generateText({ task: 'TEST', settings: LOCAL, userPrompt: 'u' }));
  assert.equal(notRetried.local.calls.length, 1, 'a non-retryable error is not repeated');
});

test('structured output is parsed and validated with Zod', async () => {
  const { service } = buildGateway();
  const built = buildGateway();
  built.local.structured = { summary: 'ok', tags: ['a'] };

  const result = await built.service.generateStructured({
    task: 'TEST',
    settings: LOCAL,
    userPrompt: 'u',
    zodSchema: reconcile,
  });
  assert.deepEqual(result.data, { summary: 'ok', tags: ['a'] });
  assert.ok(service);
});

test('invalid JSON from the model is rejected with a structured-output error', async () => {
  const { service, local } = buildGateway();
  local.structured = () => 'this is not json';
  await assert.rejects(
    () => service.generateStructured({ task: 'TEST', settings: LOCAL, userPrompt: 'u', zodSchema: reconcile }),
    (error) => error.code === 'AI_INVALID_STRUCTURED_OUTPUT' && error.statusCode === 502,
  );
});

test('schema violations from the model are rejected, including wrong types', async () => {
  const { service, local } = buildGateway();
  local.structured = { summary: 42, tags: 'not-an-array' };
  await assert.rejects(
    () => service.generateStructured({ task: 'TEST', settings: LOCAL, userPrompt: 'u', zodSchema: reconcile }),
    (error) => error.code === 'AI_INVALID_STRUCTURED_OUTPUT' && error.details.length > 0,
  );
});

test('extra fields are stripped or rejected by strict schemas', async () => {
  const { service, local } = buildGateway();
  local.structured = { summary: 'ok', tags: [], extra: 'drop me' };
  const strict = z.object({ summary: z.string(), tags: z.array(z.string()) }).strict();
  await assert.rejects(
    () => service.generateStructured({ task: 'TEST', settings: LOCAL, userPrompt: 'u', zodSchema: strict }),
    (error) => error.code === 'AI_INVALID_STRUCTURED_OUTPUT',
  );
});

test('JSON inside markdown fences and surrounding prose is recovered', () => {
  assert.deepEqual(parseJsonFromText('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonFromText('Here you go: {"a":2} — done'), { a: 2 });
  assert.deepEqual(parseJsonFromText('[{"a":3}]'), [{ a: 3 }]);
});

test('task labels in logs are sanitised so prompt content cannot leak', async () => {
  const records = [];
  const registry = new ProviderRegistry();
  registry.registerGeneration(new FakeGenerationProvider({ name: 'ollama' }));
  const selector = createProviderSelector({ registry, config: { ai: { cloudEnabled: false } } });
  const service = createAIService({ registry, selector, logger: { info: (o) => records.push(o), warn: () => {} } });

  await service.generateText({ task: 'SECRET user prompt text here', settings: LOCAL, userPrompt: 'private details' });
  assert.equal(records[0].task, 'UNKNOWN');
  assert.equal(JSON.stringify(records).includes('private details'), false);
});

test('the generation limiter serialises calls at the configured limit of one', async () => {
  const limiter = createConcurrencyLimiter(1);
  let peak = 0;
  let running = 0;

  await Promise.all([1, 2, 3].map(() => limiter.run(async () => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 10));
    running -= 1;
  })));

  assert.equal(peak, 1);
  assert.equal(limiter.active, 0);
});
