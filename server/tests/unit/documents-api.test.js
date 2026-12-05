import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { buildKnowledgeTestApp, seedUser, bearerFor } from './helpers/knowledge-test-app.js';
import { createFakeKnowledgePrisma } from './helpers/fake-knowledge-prisma.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function setup() {
  const harness = buildKnowledgeTestApp();
  const alice = await seedUser(harness.prisma, { email: 'alice-docs@example.test' });
  const bob = await seedUser(harness.prisma, { email: 'bob-docs@example.test' });
  return { ...harness, aliceAuth: bearerFor(alice), bobAuth: bearerFor(bob) };
}

test('uploading a PDF stores it, extracts text and returns no storage path', async () => {
  const { app, storage, aliceAuth } = await setup();

  const response = await request(app)
    .post('/api/documents')
    .set('Authorization', aliceAuth)
    .field('kind', 'RESUME')
    .attach('file', path.join(fixtures, 'resume.pdf'));

  assert.equal(response.status, 201);
  assert.equal(response.body.data.kind, 'RESUME');
  assert.equal(response.body.data.status, 'PROCESSED');
  assert.equal(response.body.data.originalName, 'resume.pdf');
  assert.equal('storageKey' in response.body.data, false, 'storage key is never exposed');
  assert.equal('extractedText' in response.body.data, false, 'text is not in list responses');
  assert.doesNotMatch(JSON.stringify(response.body), /fixtures|\/home\/|storageKey/);
  assert.equal(storage._objects.size, 1);
});

test('uploading a DOCX works too', async () => {
  const { app, aliceAuth } = await setup();
  const response = await request(app)
    .post('/api/documents')
    .set('Authorization', aliceAuth)
    .field('kind', 'RESUME')
    .attach('file', path.join(fixtures, 'resume.docx'));

  assert.equal(response.status, 201);
  assert.equal(response.body.data.status, 'PROCESSED');
});

test('invalid extension is rejected with a controlled error', async () => {
  const { app, storage, aliceAuth } = await setup();
  const response = await request(app)
    .post('/api/documents')
    .set('Authorization', aliceAuth)
    .attach('file', path.join(fixtures, 'notes.txt'), { contentType: 'text/plain' });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_DOCUMENT');
  assert.equal(storage._objects.size, 0, 'nothing is stored for a rejected upload');
});

test('a file whose content does not match its extension is rejected', async () => {
  const { app, aliceAuth } = await setup();
  const response = await request(app)
    .post('/api/documents')
    .set('Authorization', aliceAuth)
    .attach('file', path.join(fixtures, 'not-really.pdf'), { contentType: PDF_MIME });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_DOCUMENT');
});

test('an upload without a file is rejected', async () => {
  const { app, aliceAuth } = await setup();
  const response = await request(app).post('/api/documents').set('Authorization', aliceAuth).field('kind', 'RESUME');
  assert.equal(response.status, 400);
});

test('download returns the original bytes with safe headers', async () => {
  const { app, aliceAuth } = await setup();
  const uploaded = await request(app).post('/api/documents').set('Authorization', aliceAuth)
    .attach('file', path.join(fixtures, 'resume.pdf'));
  const original = await readFile(path.join(fixtures, 'resume.pdf'));

  const response = await request(app).get(`/api/documents/${uploaded.body.data.id}/download`).set('Authorization', aliceAuth);

  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], PDF_MIME);
  assert.match(response.headers['content-disposition'], /^attachment;/);
  assert.match(response.headers['cache-control'], /private/);
  assert.deepEqual(response.body, original);
});

test('another user cannot download, read or delete a document', async () => {
  const { app, aliceAuth, bobAuth, storage } = await setup();
  const uploaded = await request(app).post('/api/documents').set('Authorization', aliceAuth)
    .attach('file', path.join(fixtures, 'resume.pdf'));
  const id = uploaded.body.data.id;

  for (const attempt of [
    request(app).get(`/api/documents/${id}/download`).set('Authorization', bobAuth),
    request(app).get(`/api/documents/${id}`).set('Authorization', bobAuth),
    request(app).delete(`/api/documents/${id}`).set('Authorization', bobAuth),
  ]) {
    const response = await attempt;
    assert.equal(response.status, 404);
  }
  assert.equal(storage._objects.size, 1, 'the file is untouched');
});

test('listing filters by kind and only returns the caller\'s documents', async () => {
  const { app, aliceAuth, bobAuth } = await setup();
  await request(app).post('/api/documents').set('Authorization', aliceAuth)
    .field('kind', 'RESUME').attach('file', path.join(fixtures, 'resume.pdf'));
  await request(app).post('/api/documents').set('Authorization', aliceAuth)
    .field('kind', 'CERTIFICATE').attach('file', path.join(fixtures, 'resume.docx'));
  await request(app).post('/api/documents').set('Authorization', bobAuth)
    .attach('file', path.join(fixtures, 'resume.pdf'));

  const all = await request(app).get('/api/documents').set('Authorization', aliceAuth);
  assert.equal(all.body.data.length, 2);

  const resumes = await request(app).get('/api/documents?kind=RESUME').set('Authorization', aliceAuth);
  assert.equal(resumes.body.data.length, 1);
  assert.equal(resumes.body.data[0].kind, 'RESUME');

  const bobList = await request(app).get('/api/documents').set('Authorization', bobAuth);
  assert.equal(bobList.body.data.length, 1);
});

test('deleting a document removes both the row and the stored file', async () => {
  const { app, prisma, storage, aliceAuth } = await setup();
  const uploaded = await request(app).post('/api/documents').set('Authorization', aliceAuth)
    .attach('file', path.join(fixtures, 'resume.pdf'));
  assert.equal(storage._objects.size, 1);

  const response = await request(app).delete(`/api/documents/${uploaded.body.data.id}`).set('Authorization', aliceAuth);
  assert.equal(response.status, 204);
  assert.equal(storage._objects.size, 0);
  assert.equal(prisma._rows('document').length, 0);
});

test('upload validates the document kind', async () => {
  const { app, aliceAuth } = await setup();
  const response = await request(app).post('/api/documents').set('Authorization', aliceAuth)
    .field('kind', 'NOT_A_KIND').attach('file', path.join(fixtures, 'resume.pdf'));
  assert.equal(response.status, 400);
});
