import { inflateSync } from 'node:zlib';

// PDF validation. A compiled file is only stored if it is actually a PDF and
// contains at least one page; "the compiler exited 0" is not proof of a usable
// document.
//
// Tectonic (xdvipdfmx) writes page dictionaries inside compressed object
// streams, so a naive text search finds nothing. The streams are inflated
// first, then the page objects are counted.

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');

// Inflates every FlateDecode stream and returns the decoded text alongside the
// original bytes, so page dictionaries are visible either way.
function decodedContent(buffer) {
  const original = buffer.toString('latin1');
  const parts = [original];

  const streamPattern = /stream\r?\n/g;
  let match;
  while ((match = streamPattern.exec(original)) !== null) {
    const start = match.index + match[0].length;
    const end = original.indexOf('endstream', start);
    if (end === -1) continue;
    // The exact byte range in the original buffer, not the latin1 copy.
    const slice = buffer.subarray(start, end);
    try {
      parts.push(inflateSync(slice).toString('latin1'));
    } catch {
      // Not a Flate stream (fonts, images); its pages are not here.
    }
  }
  return parts.join('\n');
}

// Counts page objects across both plain and compressed content. `/Type /Pages`
// is the tree node, so it must not be counted as a page.
function countPages(buffer) {
  const text = decodedContent(buffer);
  const patterns = [
    /\/Type\s*\/Page(?![s])/g,
    // Object streams may drop whitespace: "/Type/Page"
    /\/Type\/Page(?![s])/g,
  ];

  let best = 0;
  for (const pattern of patterns) {
    const matches = text.match(pattern);
    if (matches) best = Math.max(best, matches.length);
  }

  // Fall back to the page tree's /Count when individual objects are split
  // across streams.
  if (best === 0) {
    const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map((entry) => Number(entry[1]));
    if (counts.length > 0) best = Math.max(...counts);
  }
  return best;
}

export function checkPdf(buffer) {
  if (!Buffer.isBuffer(buffer)) return { valid: false, reason: 'NOT_A_BUFFER' };
  if (buffer.length === 0) return { valid: false, reason: 'EMPTY' };

  // The header may appear within the first 1 KB (some generators prepend bytes).
  const head = buffer.subarray(0, 1024);
  if (!head.includes(PDF_MAGIC)) return { valid: false, reason: 'BAD_SIGNATURE' };

  // A truncated file lacks the trailer; treat that as corrupt.
  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
  if (!/%%EOF/.test(tail)) return { valid: false, reason: 'TRUNCATED' };

  const pageCount = countPages(buffer);
  if (pageCount === 0) return { valid: false, reason: 'NO_PAGES' };

  return { valid: true, pageCount };
}
