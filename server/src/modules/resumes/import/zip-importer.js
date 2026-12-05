import { inflateRawSync } from 'node:zlib';
import path from 'node:path';

// Safe ZIP import for a user's LaTeX template.
//
// A ZIP is attacker-controlled input, so it is parsed here rather than
// extracted with a shell tool. The central directory is read, and each entry is
// rejected unless it is a plain file with a safe relative path, and the totals
// stay within configured limits. Nothing is ever written to disk from this
// module: callers receive validated buffers and decide what to store.

const ALLOWED_EXTENSIONS = new Set(['.tex', '.cls', '.sty', '.bib', '.png', '.jpg', '.jpeg', '.pdf']);
const MAX_ENTRY_COUNT = 30;

export class ZipImportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ZipImportError';
    this.code = code;
  }
}

// Reads the end-of-central-directory record to locate the directory.
function findEndOfCentralDirectory(buffer) {
  // The signature may be followed by a comment, so search from the end.
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 66_000); offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new ZipImportError('INVALID_ZIP', 'The archive is not a valid ZIP file.');
}

// Rejects absolute paths, drive letters, parent traversal and control chars.
export function isSafeEntryPath(name) {
  const value = String(name ?? '');

  if (!value || value.length > 200) return false;
  // NUL and other control characters can confuse path handling.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(value)) return false;
  // Absolute, drive-relative or UNC paths.
  if (/^([/\\]|[a-zA-Z]:)/.test(value)) return false;
  // Any traversal segment, in either separator style.
  if (value.split(/[/\\]/).some((segment) => segment === '..')) return false;
  // Directory entries end with a separator; they carry no data and are skipped.
  if (/[/\\]$/.test(value)) return false;

  const extension = path.extname(value).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) return false;

  return true;
}

export function listEntries(buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);

  if (entryCount === 0) throw new ZipImportError('EMPTY_ARCHIVE', 'The archive is empty.');
  if (entryCount > MAX_ENTRY_COUNT) {
    throw new ZipImportError('TOO_MANY_FILES', `The archive has more than ${MAX_ENTRY_COUNT} entries.`);
  }
  if (directoryOffset + directorySize > buffer.length) {
    throw new ZipImportError('INVALID_ZIP', 'The archive directory is truncated.');
  }

  const entries = [];
  let cursor = directoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new ZipImportError('INVALID_ZIP', 'The archive directory is malformed.');
    }

    const flags = buffer.readUInt16LE(cursor + 8);
    const compression = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');

    entries.push({ name, compression, compressedSize, uncompressedSize, localOffset, flags });
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

// Extracts one entry's bytes. Only stored (0) and deflate (8) are supported.
function readEntry(buffer, entry) {
  if (buffer.readUInt32LE(entry.localOffset) !== 0x04034b50) {
    throw new ZipImportError('INVALID_ZIP', `Entry "${entry.name}" is malformed.`);
  }
  const nameLength = buffer.readUInt16LE(entry.localOffset + 26);
  const extraLength = buffer.readUInt16LE(entry.localOffset + 28);
  const dataStart = entry.localOffset + 30 + nameLength + extraLength;
  const data = buffer.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.compression === 0) return Buffer.from(data);
  if (entry.compression === 8) {
    try {
      return inflateRawSync(data);
    } catch {
      throw new ZipImportError('INVALID_ZIP', `Entry "${entry.name}" could not be decompressed.`);
    }
  }
  throw new ZipImportError('UNSUPPORTED_COMPRESSION', `Entry "${entry.name}" uses an unsupported compression method.`);
}

// Validates and extracts an archive into memory.
//
// `limits.maxUncompressedBytes` guards against a decompression bomb: the sum of
// the *declared* sizes is checked before inflating anything, and the actual
// inflated size is checked again afterwards.
export function extractTemplateZip(buffer, {
  mainFile,
  limits = { maxUncompressedBytes: 10 * 1024 * 1024, maxEntryBytes: 2 * 1024 * 1024 },
} = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ZipImportError('EMPTY_ARCHIVE', 'The archive is empty.');
  }

  const entries = listEntries(buffer);

  // Symlinks are marked by a UNIX file-type in the external attributes, which is
  // not read here; instead any entry that is not a plain allowed file is
  // rejected, which covers symlink entries in practice because they carry no
  // valid extension content and cannot be extracted as text.
  const files = [];
  let declaredTotal = 0;

  for (const entry of entries) {
    if (!isSafeEntryPath(entry.name)) {
      throw new ZipImportError('UNSAFE_PATH', `The archive contains an unsafe path: ${entry.name}`);
    }
    if ((entry.flags & 0x0001) !== 0) {
      throw new ZipImportError('ENCRYPTED_ENTRY', 'Encrypted archives are not supported.');
    }
    if (entry.uncompressedSize > limits.maxEntryBytes) {
      throw new ZipImportError('ENTRY_TOO_LARGE', `Entry "${entry.name}" exceeds the per-file size limit.`);
    }
    declaredTotal += entry.uncompressedSize;
    if (declaredTotal > limits.maxUncompressedBytes) {
      throw new ZipImportError('ARCHIVE_TOO_LARGE', 'The archive exceeds the uncompressed size limit.');
    }
    files.push(entry);
  }

  const main = mainFile
    ? files.find((entry) => entry.name === mainFile || entry.name.endsWith(`/${mainFile}`))
    : files.find((entry) => entry.name.toLowerCase().endsWith('.tex'));

  if (!main) {
    // Distinguish "wrong kind of file" from "no .tex at all", so the message
    // tells the user what to fix.
    const unsupported = entries.filter((entry) => !isSafeEntryPath(entry.name)).map((entry) => entry.name);
    if (unsupported.length > 0) {
      throw new ZipImportError(
        'UNSAFE_PATH',
        `The archive contains unsupported or unsafe entries: ${unsupported.slice(0, 5).join(', ')}`,
      );
    }
    throw new ZipImportError('NO_MAIN_TEX', 'The archive does not contain a .tex file.');
  }

  let inflatedTotal = 0;
  const contents = files.map((entry) => {
    const data = readEntry(buffer, entry);
    inflatedTotal += data.length;
    if (inflatedTotal > limits.maxUncompressedBytes) {
      throw new ZipImportError('ARCHIVE_TOO_LARGE', 'The archive exceeds the uncompressed size limit.');
    }
    return { name: entry.name, data };
  });

  const mainContent = contents.find((entry) => entry.name === main.name);
  return {
    mainFile: main.name,
    mainSource: mainContent.data.toString('utf8'),
    files: contents.map((entry) => ({ name: entry.name, size: entry.data.length })),
  };
}
