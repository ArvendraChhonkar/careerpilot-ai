// Character-based chunking with sentence-aware boundaries.
//
// Character counts are a deliberate approximation: exact tokeniser counts would
// tie the indexer to one embedding model, and these limits only need to keep a
// chunk comfortably inside the model's context window.
const SENTENCE_BOUNDARY = /(?<=[.!?])\s+/;

// Collapses whitespace and removes control characters. Content stays exactly
// what the user stored; nothing is summarised or reinterpreted here.
export function normalizeText(text) {
  return String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Splits on sentence endings, re-joining pieces so each boundary lands near the
// requested size. Avoids cutting a sentence in half when one fits.
function splitSentences(text, maxLength) {
  const sentences = [];
  let current = '';

  for (const part of text.split(SENTENCE_BOUNDARY)) {
    if (part.length > maxLength) {
      // A single enormous "sentence" (no punctuation, e.g. a code dump) is split
      // on whitespace instead, which still preserves readable boundaries.
      if (current) { sentences.push(current); current = ''; }
      for (const word of part.split(/\s+/)) {
        if ((current + ' ' + word).trim().length > maxLength && current) {
          sentences.push(current);
          current = word;
        } else {
          current = current ? `${current} ${word}` : word;
        }
      }
      if (current) { sentences.push(current); current = ''; }
      continue;
    }

    if ((current + ' ' + part).trim().length > maxLength && current) {
      sentences.push(current);
      current = part;
    } else {
      current = current ? `${current} ${part}` : part;
    }
  }

  if (current) sentences.push(current);
  return sentences;
}

// Returns [] for empty content so callers can skip a source without special cases.
export function chunkText(text, { chunkSize = 1500, overlap = 200 } = {}) {
  if (!Number.isInteger(chunkSize) || chunkSize < 100) throw new TypeError('chunkSize must be an integer >= 100');
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= chunkSize) {
    throw new TypeError('overlap must be an integer >= 0 and smaller than chunkSize');
  }

  const normalized = normalizeText(text);
  if (!normalized) return [];
  if (normalized.length <= chunkSize) return [normalized];

  const sentences = splitSentences(normalized, chunkSize);
  const chunks = [];
  let buffer = '';

  for (const sentence of sentences) {
    if (buffer && (buffer + ' ' + sentence).length > chunkSize) {
      chunks.push(buffer.trim());
      // Overlap is taken from the tail of the emitted chunk, then the new
      // sentence is appended, so context is not lost across the boundary.
      const tail = overlap > 0 ? buffer.slice(Math.max(0, buffer.length - overlap)) : '';
      buffer = tail ? `${tail} ${sentence}` : sentence;
    } else {
      buffer = buffer ? `${buffer} ${sentence}` : sentence;
    }
  }

  if (buffer.trim()) chunks.push(buffer.trim());

  // Guard against pathological inputs producing an oversized final chunk.
  return chunks.flatMap((chunk) => {
    if (chunk.length <= chunkSize * 2) return [chunk];
    const pieces = [];
    for (let index = 0; index < chunk.length; index += chunkSize) {
      pieces.push(chunk.slice(index, index + chunkSize));
    }
    return pieces;
  });
}
