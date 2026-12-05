import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { LocalStorageProvider } from '../../src/providers/storage/local-storage.js';
import { resolveUploadPolicy, extensionOf, safeOriginalName, MAX_UPLOAD_BYTES } from '../../src/modules/documents/upload-policy.js';
import { extractDocumentText } from '../../src/modules/documents/extraction.js';
import { StorageProvider } from '../../src/providers/storage/storage-provider.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const resumePdf = await readFile(path.join(fixtures, 'resume.pdf'));
const resumeDocx = await readFile(path.join(fixtures, 'resume.docx'));
const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

test('the storage interface is abstract and cannot be used directly', async () => {
  const provider = new StorageProvider();
  await assert.rejects(() => provider.upload(Buffer.from('x')), /Not implemented/);
});

test('local storage writes, reads and deletes a blob under a generated key', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cp-storage-'));
  try {
    const provider = new LocalStorageProvider({ rootDirectory: root });
    const { storageKey } = await provider.upload(resumePdf, { extension: 'pdf' });

    assert.match(storageKey, /^[0-9a-f-]{36}\.pdf$/);
    assert.deepEqual(await provider.download(storageKey), resumePdf);
    assert.equal(await provider.exists(storageKey), true);

    await provider.delete(storageKey);
    assert.equal(await provider.exists(storageKey), false);
    await provider.delete(storageKey); // idempotent
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local storage generated names never reuse the uploaded filename', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cp-storage-'));
  try {
    const provider = new LocalStorageProvider({ rootDirectory: root });
    const a = await provider.upload(resumePdf, { extension: 'pdf' });
    const b = await provider.upload(resumePdf, { extension: 'pdf' });
    assert.notEqual(a.storageKey, b.storageKey);
    assert.equal((await readdir(root)).length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('storage rejects traversal-style keys and never escapes the root', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cp-storage-'));
  try {
    const provider = new LocalStorageProvider({ rootDirectory: root });
    for (const key of ['../etc/passwd', '/etc/passwd', '..%2fescape', 'a/b', '']) {
      await assert.rejects(() => provider.download(key), /Invalid storage key/, `expected ${JSON.stringify(key)} to be rejected`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('filename helpers handle windows separators and hostile characters', () => {
  assert.equal(extensionOf('C:\\Users\\x\\resume.PDF'), 'pdf');
  assert.equal(extensionOf('../../etc/passwd'), '');
  assert.equal(safeOriginalName('../../evil name.pdf'), 'evil name.pdf');
  assert.equal(safeOriginalName('a".pdf'), 'a_.pdf');
  assert.equal(safeOriginalName(''), 'document');
});

test('upload policy accepts genuine PDF and DOCX content', () => {
  assert.ok(resolveUploadPolicy({ originalName: 'resume.pdf', mimeType: PDF_MIME, buffer: resumePdf }).policy);
  assert.ok(resolveUploadPolicy({ originalName: 'resume.docx', mimeType: DOCX_MIME, buffer: resumeDocx }).policy);
});

test('upload policy rejects bad extension, mismatched MIME and disguised content', () => {
  assert.match(resolveUploadPolicy({ originalName: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }).error, /Only pdf and docx/);
  assert.match(resolveUploadPolicy({ originalName: 'resume.pdf', mimeType: DOCX_MIME, buffer: resumePdf }).error, /content type/);
  // .pdf extension with text content must fail the magic-byte check.
  assert.match(resolveUploadPolicy({ originalName: 'fake.pdf', mimeType: PDF_MIME, buffer: Buffer.from('not a pdf') }).error, /content does not match/);
  assert.match(resolveUploadPolicy({ originalName: 'empty.pdf', mimeType: PDF_MIME, buffer: Buffer.alloc(0) }).error, /empty/);
});

test('upload policy rejects files above the size limit', () => {
  const oversized = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(MAX_UPLOAD_BYTES)]);
  assert.match(resolveUploadPolicy({ originalName: 'big.pdf', mimeType: PDF_MIME, buffer: oversized }).error, /too large/);
});

test('PDF text extraction returns readable content', async () => {
  const result = await extractDocumentText({ originalName: 'resume.pdf', mimeType: PDF_MIME, buffer: resumePdf });
  assert.equal(result.status, 'PROCESSED');
  assert.match(result.text, /Alex Example/);
  assert.match(result.text, /Node\.js/);
});

test('DOCX text extraction returns readable content', async () => {
  const result = await extractDocumentText({ originalName: 'resume.docx', mimeType: DOCX_MIME, buffer: resumeDocx });
  assert.equal(result.status, 'PROCESSED');
  assert.match(result.text, /Alex Example/);
});

test('extraction failure is reported, never thrown', async () => {
  const result = await extractDocumentText({ originalName: 'fake.pdf', mimeType: PDF_MIME, buffer: Buffer.from('not a pdf') });
  assert.equal(result.status, 'FAILED');
  assert.equal(result.text, null);
  assert.equal(typeof result.error, 'string');
  assert.doesNotMatch(result.error, /at\s+\w+/, 'no stack frames in the message');
});
