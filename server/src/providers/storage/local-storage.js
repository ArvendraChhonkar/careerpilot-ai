import { mkdir, writeFile, readFile, unlink, access } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { StorageProvider } from './storage-provider.js';

// A key is a generated UUID plus an optional lowercase extension. Anything else
// (slashes, dots, user-supplied text) is rejected before a path is built.
const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]{1,8})?$/;

// Files live under a configured root outside `src` and are addressed by a random
// UUID plus a validated extension. Nothing about the original filename reaches
// the filesystem, which removes path-traversal and collision concerns.
export class LocalStorageProvider extends StorageProvider {
  constructor({ rootDirectory }) {
    super();
    if (!rootDirectory) throw new TypeError('LocalStorageProvider requires rootDirectory');
    this.root = path.resolve(rootDirectory);
  }

  // Keys are opaque, but they still arrive from the database or a request in
  // some code paths, so they are re-validated before touching the filesystem.
  keyToPath(storageKey) {
    if (!KEY_PATTERN.test(storageKey)) {
      throw new Error('Invalid storage key');
    }
    const target = path.join(this.root, storageKey);
    const rootWithSeparator = this.root.endsWith(path.sep) ? this.root : `${this.root}${path.sep}`;
    if (!path.resolve(target).startsWith(rootWithSeparator)) {
      throw new Error('Invalid storage key');
    }
    return target;
  }

  async upload(buffer, { extension = '' } = {}) {
    const suffix = extension ? `.${extension.replace(/[^a-z0-9]/gi, '').toLowerCase()}` : '';
    const storageKey = `${randomUUID()}${suffix}`;
    const target = this.keyToPath(storageKey);

    await mkdir(this.root, { recursive: true, mode: 0o750 });
    await writeFile(target, buffer, { mode: 0o640, flag: 'wx' });
    return { storageKey };
  }

  async download(storageKey) {
    return readFile(this.keyToPath(storageKey));
  }

  async delete(storageKey) {
    try {
      await unlink(this.keyToPath(storageKey));
    } catch (error) {
      // Deleting an already-missing object is not an error for callers.
      if (error.code !== 'ENOENT') throw error;
    }
  }

  async exists(storageKey) {
    try {
      await access(this.keyToPath(storageKey));
      return true;
    } catch {
      return false;
    }
  }
}
