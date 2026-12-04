import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServerLifecycle } from '../../src/server.js';

function buildLifecycle() {
  const calls = [];
  const fakeServer = {
    listening: true,
    once() {},
    close(callback) {
      calls.push('http.close');
      this.listening = false;
      callback();
    },
  };
  const fakePrisma = {
    async $connect() { calls.push('prisma.connect'); },
    async $disconnect() { calls.push('prisma.disconnect'); },
  };
  const fakeApp = {
    listen(_port, callback) {
      calls.push('http.listen');
      setImmediate(callback);
      return fakeServer;
    },
  };
  const logger = { info() {}, error() {} };
  const lifecycle = createServerLifecycle({ app: fakeApp, prisma: fakePrisma, port: 0, logger });
  return { lifecycle, calls };
}

test('start connects the database before listening', async () => {
  const { lifecycle, calls } = buildLifecycle();

  await lifecycle.start();

  assert.deepEqual(calls, ['prisma.connect', 'http.listen']);
});

test('shutdown closes HTTP before disconnecting Prisma', async () => {
  const { lifecycle, calls } = buildLifecycle();
  await lifecycle.start();
  calls.length = 0;

  await lifecycle.shutdown('SIGTERM');

  assert.deepEqual(calls, ['http.close', 'prisma.disconnect']);
});

test('repeated shutdown requests share one execution', async () => {
  const { lifecycle, calls } = buildLifecycle();
  await lifecycle.start();
  calls.length = 0;

  await Promise.all([lifecycle.shutdown('SIGINT'), lifecycle.shutdown('SIGTERM')]);

  assert.deepEqual(calls, ['http.close', 'prisma.disconnect']);
});

test('Prisma is disconnected even when closing HTTP fails', async () => {
  const calls = [];
  const failingApp = {
    listen(_port, callback) {
      setImmediate(callback);
      return {
        listening: true,
        once() {},
        close(callback) { callback(new Error('close failed')); },
      };
    },
  };
  const failingPrisma = {
    async $connect() {},
    async $disconnect() { calls.push('prisma.disconnect'); },
  };
  const failingLifecycle = createServerLifecycle({
    app: failingApp,
    prisma: failingPrisma,
    port: 0,
    logger: { info() {}, error() {} },
  });
  await failingLifecycle.start();

  await assert.rejects(failingLifecycle.shutdown('SIGTERM'), /close failed/);
  assert.deepEqual(calls, ['prisma.disconnect']);
});
