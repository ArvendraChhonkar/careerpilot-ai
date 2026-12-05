// Storage abstraction. The document module only ever calls this interface, so
// replacing local disk with S3-compatible storage later does not touch routes,
// services or the database shape.
//
// A provider stores blobs by an opaque `storageKey` it generates itself. Keys
// are never returned to clients and never contain user-supplied text.

export class StorageProvider {
  // eslint-disable-next-line no-unused-vars
  async upload(buffer, metadata) {
    throw new Error('Not implemented');
  }

  // eslint-disable-next-line no-unused-vars
  async download(storageKey) {
    throw new Error('Not implemented');
  }

  // eslint-disable-next-line no-unused-vars
  async delete(storageKey) {
    throw new Error('Not implemented');
  }
}
