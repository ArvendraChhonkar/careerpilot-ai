import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/utils/logger.js';
import request from 'supertest';

const databaseUrl = process.env.DATABASE_URL;
const config = databaseUrl ? {
  nodeEnv: 'test',
  corsOrigins: [],
  databaseUrl,
} : undefined;

test('readiness reports ready against the Compose PostgreSQL database', { skip: !config && 'Set server/.env to run the database integration test' }, async () => {
  const prisma = new PrismaClient();
  const logger = createLogger({ level: 'silent' });
  const app = createApp({
    config,
    logger,
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
  });

  try {
    await prisma.$connect();
    const response = await request(app).get('/api/ready');
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { success: true, data: { status: 'ready' } });
  } finally {
    await prisma.$disconnect();
  }
});
