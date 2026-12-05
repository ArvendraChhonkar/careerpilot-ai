import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { createTectonicCompiler, CompilationError, createCompilationLimiter } from '../../src/modules/resumes/compilation/tectonic-compiler.js';
import { checkPdf } from '../../src/modules/resumes/compilation/pdf-validation.js';

// A tiny valid PDF, built by hand so PDF validation is tested without Tectonic.
function minimalPdf({ pages = 1, eof = true } = {}) {
  const pageObjects = Array.from({ length: pages }, (_, index) => `${index + 3} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n`).join('');
  return Buffer.from(
    `%PDF-1.5\n1 0 obj\n<< /Type /Catalog >>\nendobj\n2 0 obj\n<< /Type /Pages /Count ${pages} >>\nendobj\n`
    + pageObjects
    + `trailer\n<< /Root 1 0 R >>\n${eof ? '%%EOF\n' : ''}`,
    'latin1',
  );
}

// --- PDF validation ------------------------------------------------------

test('a well-formed PDF passes with its page count', () => {
  const result = checkPdf(minimalPdf({ pages: 2 }));
  assert.equal(result.valid, true);
  assert.equal(result.pageCount, 2);
});

test('empty, non-PDF and truncated files are rejected', () => {
  assert.equal(checkPdf(Buffer.alloc(0)).reason, 'EMPTY');
  assert.equal(checkPdf(Buffer.from('not a pdf at all')).reason, 'BAD_SIGNATURE');
  assert.equal(checkPdf(minimalPdf({ eof: false })).reason, 'TRUNCATED');
  assert.equal(checkPdf('a string').reason, 'NOT_A_BUFFER');
});

test('a PDF with no page objects is rejected', () => {
  const noPages = Buffer.from('%PDF-1.5\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1');
  assert.equal(checkPdf(noPages).reason, 'NO_PAGES');
});

// --- compiler scaffolding ------------------------------------------------

test('compilation is serialised by the limiter', async () => {
  const limiter = createCompilationLimiter(1);
  let peak = 0;
  let active = 0;

  await Promise.all([1, 2, 3].map(() => limiter.run(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active -= 1;
  })));

  assert.equal(peak, 1, 'never more than one compilation at a time');
});

test('a missing compiler is reported as unavailable, not as a failure', async () => {
  const compiler = createTectonicCompiler({ executable: path.join(os.tmpdir(), 'definitely-not-tectonic') });
  assert.equal(await compiler.isAvailable(), false);

  await assert.rejects(
    () => compiler.compile('\\documentclass{article}\\begin{document}x\\end{document}'),
    (error) => error instanceof CompilationError && error.code === 'COMPILER_UNAVAILABLE',
  );
});

test('empty source is rejected before the compiler runs', async () => {
  const compiler = createTectonicCompiler({ executable: 'tectonic' });
  await assert.rejects(() => compiler.compile('   '), (error) => error.code === 'EMPTY_DOCUMENT');
});

test('oversized source is rejected before the compiler runs', async () => {
  const compiler = createTectonicCompiler({ executable: 'tectonic', maxOutputBytes: 100 });
  await assert.rejects(() => compiler.compile('x'.repeat(500)), (error) => error.code === 'DOCUMENT_TOO_LARGE');
});

// --- fake spawn: timeouts and output bounds ------------------------------

import { EventEmitter } from 'node:events';

// A spawn stand-in that never finishes, so the timeout path is exercised.
function hangingSpawn() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  return child;
}

test('a compile that exceeds its timeout is killed and reported', async () => {
  const child = hangingSpawn();
  const compiler = createTectonicCompiler({
    executable: 'tectonic',
    timeoutMs: 60,
    spawnImpl: () => child,
  });

  await assert.rejects(
    () => compiler.compile('\\documentclass{article}\\begin{document}x\\end{document}'),
    (error) => error.code === 'COMPILATION_TIMEOUT',
  );
  assert.equal(child.killed, true, 'the process is killed, not left running');
});

test('a non-zero compiler exit is a compilation failure', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  // Emitting on a later tick ensures the compiler has attached its listeners;
  // emitting synchronously would be lost and the compile would time out.
  setTimeout(() => {
    child.stderr.emit('data', Buffer.from('! Undefined control sequence.'));
    child.emit('close', 1);
  }, 20);

  const compiler = createTectonicCompiler({ executable: 'tectonic', spawnImpl: () => child });
  await assert.rejects(
    () => compiler.compile('\\documentclass{article}\\begin{document}\\bogus\\end{document}'),
    (error) => error.code === 'COMPILATION_FAILED' && /Undefined control sequence/.test(String(error.details)),
  );
});
