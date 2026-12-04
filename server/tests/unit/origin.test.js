import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import express from 'express';
import { createRequireAllowedOrigin } from '../../src/middleware/require-allowed-origin.js';
import { createErrorHandler } from '../../src/middleware/error-handler.js';
import { createLogger } from '../../src/utils/logger.js';

const logger = createLogger({ level: 'silent' });
const allowedOrigins = ['http://localhost:5173', 'https://app.example.test'];

function buildApp({ environment, allowMissingOrigin } = {}) {
  const app = express();
  app.post('/cookie-route', createRequireAllowedOrigin({ allowedOrigins, environment, allowMissingOrigin }), (_req, res) => {
    res.status(200).json({ success: true, data: { reached: true } });
  });
  app.use(createErrorHandler({ logger, environment: 'production' }));
  return app;
}

test('allows a configured origin', async () => {
  const response = await request(buildApp({ environment: 'production' }))
    .post('/cookie-route')
    .set('Origin', 'http://localhost:5173');
  assert.equal(response.status, 200);
});

test('rejects an unapproved origin in any environment', async () => {
  for (const environment of ['development', 'test', 'production']) {
    const response = await request(buildApp({ environment }))
      .post('/cookie-route')
      .set('Origin', 'https://evil.test');
    assert.equal(response.status, 403, environment);
    assert.deepEqual(response.body, {
      success: false,
      error: { code: 'ORIGIN_NOT_ALLOWED', message: 'The request origin is not allowed.' },
    });
  }
});

test('rejects an Origin that only shares a prefix with an allowed one', async () => {
  const response = await request(buildApp({ environment: 'production' }))
    .post('/cookie-route')
    .set('Origin', 'http://localhost:5173.evil.test');
  assert.equal(response.status, 403);
});

test('production rejects a missing Origin on cookie routes', async () => {
  const response = await request(buildApp({ environment: 'production' })).post('/cookie-route');
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'ORIGIN_NOT_ALLOWED');
});

test('non-production allows a missing Origin for non-browser clients', async () => {
  const response = await request(buildApp({ environment: 'development' })).post('/cookie-route');
  assert.equal(response.status, 200);
});

test('tests can make the missing-Origin behaviour explicit in any environment', async () => {
  const strict = await request(buildApp({ environment: 'test', allowMissingOrigin: false })).post('/cookie-route');
  const lenient = await request(buildApp({ environment: 'production', allowMissingOrigin: true })).post('/cookie-route');
  assert.equal(strict.status, 403);
  assert.equal(lenient.status, 200);
});
