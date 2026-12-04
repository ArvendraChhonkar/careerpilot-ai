import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigurationError, parseConfig } from '../../src/config/env.js';

const secret = 'test-only-secret-that-is-at-least-32-characters-long';

const validEnv = {
  NODE_ENV: 'test',
  PORT: '4321',
  DATABASE_URL: 'postgresql://app:password@localhost:5432/careerpilot',
  CORS_ORIGINS: 'http://localhost:5173, https://app.example.test',
  LOG_LEVEL: 'debug',
  TRUST_PROXY: 'true',
  ACCESS_TOKEN_SECRET: secret,
  ACCESS_TOKEN_ISSUER: 'test-issuer',
  ACCESS_TOKEN_AUDIENCE: 'test-audience',
  ACCESS_TOKEN_TTL_SECONDS: '900',
  REFRESH_TOKEN_TTL_DAYS: '30',
};

test('parses a complete environment into typed configuration', () => {
  const config = parseConfig(validEnv);

  assert.deepEqual(config, {
    nodeEnv: 'test',
    port: 4321,
    databaseUrl: validEnv.DATABASE_URL,
    corsOrigins: ['http://localhost:5173', 'https://app.example.test'],
    logLevel: 'debug',
    trustProxy: true,
    accessToken: {
      secret,
      issuer: 'test-issuer',
      audience: 'test-audience',
      ttlSeconds: 900,
    },
    refreshTokenTtlDays: 30,
  });
});

test('applies safe defaults for optional values', () => {
  const config = parseConfig({ DATABASE_URL: validEnv.DATABASE_URL, ACCESS_TOKEN_SECRET: secret });

  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.port, 3000);
  assert.equal(typeof config.port, 'number');
  assert.deepEqual(config.corsOrigins, []);
  assert.equal(config.logLevel, 'info');
  assert.equal(config.trustProxy, false);
  assert.equal(config.accessToken.issuer, 'careerpilot-api');
  assert.equal(config.accessToken.audience, 'careerpilot-client');
  assert.equal(config.accessToken.ttlSeconds, 900);
  assert.equal(config.refreshTokenTtlDays, 30);
});

test('rejects missing or invalid required settings with a safe configuration error', () => {
  assert.throws(
    () => parseConfig({ ACCESS_TOKEN_SECRET: secret }),
    (error) => error instanceof ConfigurationError && /DATABASE_URL/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, DATABASE_URL: 'mysql://localhost/app' }),
    (error) => error instanceof ConfigurationError && /PostgreSQL/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, PORT: '70000' }),
    (error) => error instanceof ConfigurationError && /PORT/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, NODE_ENV: 'staging' }),
    (error) => error instanceof ConfigurationError && /NODE_ENV/.test(error.message),
  );
});

test('requires an access-token secret of sufficient length', () => {
  const { ACCESS_TOKEN_SECRET: _omitted, ...withoutSecret } = validEnv;
  assert.throws(
    () => parseConfig(withoutSecret),
    (error) => error instanceof ConfigurationError && /ACCESS_TOKEN_SECRET/.test(error.message),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, ACCESS_TOKEN_SECRET: 'too-short' }),
    (error) => error instanceof ConfigurationError && /ACCESS_TOKEN_SECRET/.test(error.message),
  );
});

test('bounds token lifetimes to sensible ranges', () => {
  for (const value of ['0', '59', '3601']) {
    assert.throws(
      () => parseConfig({ ...validEnv, ACCESS_TOKEN_TTL_SECONDS: value }),
      (error) => error instanceof ConfigurationError && /ACCESS_TOKEN_TTL_SECONDS/.test(error.message),
    );
  }
  for (const value of ['0', '91']) {
    assert.throws(
      () => parseConfig({ ...validEnv, REFRESH_TOKEN_TTL_DAYS: value }),
      (error) => error instanceof ConfigurationError && /REFRESH_TOKEN_TTL_DAYS/.test(error.message),
    );
  }
});

test('configuration errors never echo secret values', () => {
  const databaseUrl = 'postgresql://app:super-secret@localhost:5432/careerpilot';
  assert.throws(
    () => parseConfig({ ...validEnv, DATABASE_URL: databaseUrl, PORT: 'not-a-port' }),
    (error) => !error.message.includes('super-secret'),
  );
  assert.throws(
    () => parseConfig({ ...validEnv, ACCESS_TOKEN_SECRET: 'short-xyz-secret' }),
    (error) => !error.message.includes('short-xyz-secret'),
  );
});

test('rejects CORS entries that are not bare origins', () => {
  for (const value of ['not-a-url', 'http://localhost:5173/', 'http://localhost:5173/app']) {
    assert.throws(
      () => parseConfig({ ...validEnv, CORS_ORIGINS: value }),
      (error) => error instanceof ConfigurationError && /CORS_ORIGINS/.test(error.message),
    );
  }
});

test('empty CORS configuration disables cross-origin access', () => {
  assert.deepEqual(parseConfig({ ...validEnv, CORS_ORIGINS: '' }).corsOrigins, []);
});
