import { StorageProvider } from '../../../src/providers/storage/storage-provider.js';

// In-memory storage for tests: same interface and key rules as the local
// provider, but nothing touches the disk.
export function createMemoryStorage() {
  const objects = new Map();
  let counter = 0;

  const provider = new StorageProvider();
  provider.upload = async (buffer, { extension = 'pdf' } = {}) => {
    counter += 1;
    const storageKey = `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}.${extension}`;
    objects.set(storageKey, Buffer.from(buffer));
    return { storageKey };
  };
  provider.download = async (storageKey) => {
    if (!objects.has(storageKey)) throw new Error('Missing object');
    return objects.get(storageKey);
  };
  provider.delete = async (storageKey) => {
    objects.delete(storageKey);
  };
  provider.exists = async (storageKey) => objects.has(storageKey);
  provider._objects = objects;
  return provider;
}
