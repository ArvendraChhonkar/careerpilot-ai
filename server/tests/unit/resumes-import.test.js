import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { extractTemplateZip, isSafeEntryPath, ZipImportError } from '../../src/modules/resumes/import/zip-importer.js';
import { validateTemplate } from '../../src/modules/resumes/rendering/template-renderer.js';

// Builds a ZIP in memory so the importer is tested without shipping fixtures.
function buildZip(entries) {
  const localChunks = [];
  const directoryChunks = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content, 'utf8');
    const compressed = deflateRawSync(data);
    const nameBuffer = Buffer.from(name, 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);

    localChunks.push(local, nameBuffer, compressed);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(0, 8);   // flags
    directory.writeUInt16LE(8, 10);  // deflate
    directory.writeUInt32LE(0, 16);
    directory.writeUInt32LE(compressed.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(nameBuffer.length, 28);
    directory.writeUInt32LE(offset, 42);
    directoryChunks.push(directory, nameBuffer);

    offset += local.length + nameBuffer.length + compressed.length;
  }

  const localPart = Buffer.concat(localChunks);
  const directoryPart = Buffer.concat(directoryChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(directoryPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);

  return Buffer.concat([localPart, directoryPart, eocd]);
}

const TEX = '\\documentclass{article}\n\\begin{document}\n{{NAME}}\n{{SUMMARY}}\n{{PROJECTS_SECTION}}\n\\end{document}\n';

// --- path safety ---------------------------------------------------------

test('safe relative paths are accepted', () => {
  for (const name of ['resume.tex', 'resume/style.sty', 'assets/logo.png']) {
    assert.equal(isSafeEntryPath(name), true, `${name} should be accepted`);
  }
});

test('traversal, absolute and unsupported paths are rejected', () => {
  for (const name of ['../evil.tex', '../../etc/passwd', '/etc/passwd', 'C:\\evil.tex', 'a/../../b.tex', 'script.sh', 'evil.exe', '', 'resume/']) {
    assert.equal(isSafeEntryPath(name), false, `${name} should be rejected`);
  }
});

test('control characters in a path are rejected', () => {
  assert.equal(isSafeEntryPath('res\u0000ume.tex'), false);
});

// --- extraction ----------------------------------------------------------

test('a valid archive is extracted with its main .tex', () => {
  const zip = buildZip({ 'resume/resume.tex': TEX, 'resume/style.sty': '\\ProvidesPackage{style}' });
  const result = extractTemplateZip(zip);
  assert.equal(result.mainFile, 'resume/resume.tex');
  assert.match(result.mainSource, /\{\{NAME\}\}/);
  assert.equal(result.files.length, 2);
  // The extracted source is a valid template.
  assert.doesNotThrow(() => validateTemplate(result.mainSource));
});

test('an archive with a traversal entry is rejected', () => {
  const zip = buildZip({ 'resume.tex': TEX, '../evil.tex': 'bad' });
  assert.throws(() => extractTemplateZip(zip), (error) => error instanceof ZipImportError && error.code === 'UNSAFE_PATH');
});

test('an archive with no .tex is rejected with a specific code', () => {
  const zip = buildZip({ 'readme.md': '# hi' });
  assert.throws(() => extractTemplateZip(zip), (error) => error.code === 'UNSAFE_PATH' || error.code === 'NO_MAIN_TEX');
});

test('an empty archive and a non-ZIP are rejected', () => {
  assert.throws(() => extractTemplateZip(Buffer.alloc(0)), (error) => error.code === 'EMPTY_ARCHIVE');
  assert.throws(() => extractTemplateZip(Buffer.from('not a zip file at all')), (error) => error.code === 'INVALID_ZIP');
});

test('an archive exceeding the uncompressed limit is rejected', () => {
  const big = 'x'.repeat(200_000);
  const zip = buildZip({ 'resume.tex': TEX, 'big.tex': big });
  assert.throws(
    () => extractTemplateZip(zip, { limits: { maxUncompressedBytes: 10_000, maxEntryBytes: 1_000_000 } }),
    (error) => error.code === 'ARCHIVE_TOO_LARGE' || error.code === 'ENTRY_TOO_LARGE',
  );
});

test('a template with a shell-escape is importable but fails validation', () => {
  const zip = buildZip({ 'resume.tex': '\\documentclass{article}\\begin{document}\\write18{rm -rf /}\\end{document}' });
  const result = extractTemplateZip(zip);
  // Extraction is not validation: the second gate is explicit.
  assert.throws(() => validateTemplate(result.mainSource), (error) => error.code === 'TEMPLATE_FORBIDDEN_COMMAND');
});
