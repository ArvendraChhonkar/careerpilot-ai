// Upload policy: extension and MIME type must both be on the allowlist, and the
// file's magic bytes must agree. The extension alone is never trusted.
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_UPLOADS = Object.freeze({
  pdf: {
    extension: 'pdf',
    mimeTypes: ['application/pdf'],
    magic: (buffer) => buffer.subarray(0, 5).toString('latin1') === '%PDF-',
  },
  docx: {
    extension: 'docx',
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    // DOCX is a ZIP container; "PK\x03\x04" is the local file header signature.
    magic: (buffer) => buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
  },
});

export function extensionOf(filename) {
  const base = String(filename ?? '').split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

// Returns the matching policy entry or throws a message safe to show the user.
export function resolveUploadPolicy({ originalName, mimeType, buffer }) {
  const extension = extensionOf(originalName);
  const policy = ALLOWED_UPLOADS[extension];

  if (!policy) {
    return { error: `Only ${Object.keys(ALLOWED_UPLOADS).join(' and ')} files are supported.` };
  }
  if (!policy.mimeTypes.includes(String(mimeType ?? '').toLowerCase())) {
    return { error: 'The file content type does not match its extension.' };
  }
  if (!buffer || buffer.length === 0) {
    return { error: 'The uploaded file is empty.' };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { error: 'The uploaded file is too large.' };
  }
  if (!policy.magic(buffer)) {
    return { error: 'The file content does not match its extension.' };
  }
  return { policy };
}

// Kept short and display-only: the stored name is sanitised again on output.
export function safeOriginalName(name) {
  const base = String(name ?? '').split(/[\\/]/).pop() ?? 'document';
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').trim();
  return (cleaned || 'document').slice(0, 200);
}
