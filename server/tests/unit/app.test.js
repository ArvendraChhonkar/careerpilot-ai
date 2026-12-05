import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { z } from 'zod';
import { createApp } from '../../src/app.js';
import { validate } from '../../src/middleware/validate.js';
import { createErrorHandler } from '../../src/middleware/error-handler.js';
import { HttpError } from '../../src/utils/http-errors.js';
import { createLogger } from '../../src/utils/logger.js';

const logger = createLogger({ level: 'silent' });
const config = { nodeEnv: 'test', corsOrigins: ['http://localhost:5173'] };
function buildApp(checkDatabase = async () => {}) {
  return createApp({ config, logger, checkDatabase });
}

test('health responds successfully without checking the database', async () => {
  let databaseChecks = 0;
  const app = buildApp(async () => { databaseChecks += 1; });

  const response = await request(app).get('/api/health');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { success: true, data: { status: 'ok' } });
  assert.equal(databaseChecks, 0);
});

test('readiness succeeds when the database check succeeds', async () => {
  let databaseChecks = 0;
  const app = buildApp(async () => { databaseChecks += 1; });

  const response = await request(app).get('/api/ready');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { success: true, data: { status: 'ready' } });
  assert.equal(databaseChecks, 1);
});

test('readiness reports service unavailable without exposing database errors', async () => {
  const app = buildApp(async () => { throw new Error('postgres://user:secret@db/private'); });

  const response = await request(app).get('/api/ready');

  assert.equal(response.status, 503);
  assert.deepEqual(response.body, {
    success: false,
    error: { code: 'SERVICE_UNAVAILABLE', message: 'A required service is unavailable.' },
  });
  assert.doesNotMatch(JSON.stringify(response.body), /secret|postgres/i);
});

test('unknown route returns the standard not-found response', async () => {
  const response = await request(buildApp()).get('/api/unknown');

  assert.equal(response.status, 404);
  assert.deepEqual(response.body, {
    success: false,
    error: { code: 'NOT_FOUND', message: 'The requested resource was not found.' },
  });
});

test('validation middleware rejects invalid input with a safe 400 response', () => {
  const req = { body: { email: 'not-an-email' } };
  let validationError;
  validate(z.object({ email: z.email() }))(req, {}, (error) => { validationError = error; });

  assert.ok(validationError instanceof HttpError);
  assert.equal(validationError.statusCode, 400);
  assert.equal(validationError.code, 'VALIDATION_ERROR');
  assert.equal(validationError.details[0].path, 'email');

  const handler = createErrorHandler({ logger, environment: 'production' });
  let statusCode;
  let body;
  const res = {
    status(value) { statusCode = value; return this; },
    json(value) { body = value; return this; },
  };
  handler(validationError, { id: 'test-request' }, res, () => {});

  assert.equal(statusCode, 400);
  assert.equal(body.success, false);
  assert.equal(body.error.code, 'VALIDATION_ERROR');
  assert.equal(body.error.message, 'Request validation failed');
  assert.equal(body.error.details[0].path, 'email');
  assert.equal('stack' in body.error, false);
});

test('production errors are consistent and hide internal details and stacks', () => {
  const handler = createErrorHandler({ logger, environment: 'production' });
  const req = { id: 'test-request' };
  let statusCode;
  let body;
  const res = {
    status(value) { statusCode = value; return this; },
    json(value) { body = value; return this; },
  };

  handler(new HttpError(500, 'DB_FAILURE', 'connection secret details'), req, res, () => {});

  assert.equal(statusCode, 500);
  assert.deepEqual(body, {
    success: false,
    error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred.' },
  });
  assert.doesNotMatch(JSON.stringify(body), /stack|secret|connection/i);
});

test('oversized JSON bodies are rejected with the standard envelope', async () => {
  const response = await request(buildApp())
    .post('/api/health')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ blob: 'x'.repeat(1_100_000) }));

  assert.equal(response.status, 413);
  assert.deepEqual(response.body, {
    success: false,
    error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request body is too large.' },
  });
});

test('malformed JSON is rejected without echoing parser details', async () => {
  const response = await request(buildApp())
    .post('/api/health')
    .set('Content-Type', 'application/json')
    .send('{"broken":');

  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
  assert.equal(response.body.error.message, 'The request body is not valid JSON.');
});

test('a controlled 4xx error keeps its status code through the error middleware', () => {
  const handler = createErrorHandler({ logger, environment: 'production' });
  let statusCode;
  let body;
  const res = {
    status(value) { statusCode = value; return this; },
    json(value) { body = value; return this; },
  };

  const error = new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Nope.');
  assert.equal(error.statusCode, 403, 'statusCode is set on the instance');
  handler(error, { id: 'test-request' }, res, () => {});

  assert.equal(statusCode, 403);
  assert.equal(body.error.code, 'ORIGIN_NOT_ALLOWED');
});

test('development errors include diagnostic stacks but still use the standard shape', async () => {
  const handler = createErrorHandler({ logger, environment: 'development' });
  const error = new Error('failure');
  const req = { id: 'test-request' };
  let statusCode;
  let body;
  const res = {
    status(value) { statusCode = value; return this; },
    json(value) { body = value; return this; },
  };

  handler(error, req, res, () => {});

  assert.equal(statusCode, 500);
  assert.equal(body.success, false);
  assert.equal(body.error.code, 'INTERNAL_SERVER_ERROR');
  assert.match(body.error.stack, /Error: failure/);
});
