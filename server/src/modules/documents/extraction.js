import mammoth from 'mammoth';
import { resolveUploadPolicy } from './upload-policy.js';

// Text extraction only. It deliberately does not attempt to parse skills,
// experience or any structured claim: extracted text is shown to the user,
// who decides what to copy into verified records. Parsing is a later phase.
async function extractPdf(buffer) {
  // Loaded lazily so the PDF engine is only initialised when a PDF is uploaded.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: true,
  }).promise;

  const pages = [];
  // Page cap protects memory on small machines against a hostile document.
  const pageLimit = Math.min(document.numPages, 50);
  for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => item.str).join(' '));
    page.cleanup();
  }
  await document.destroy();
  return pages.join('\n\n');
}

async function extractDocx(buffer) {
  const result = await mammoth.extractRawText({ buffer });
  return result.value;
}

// Never throws: a failed extraction is recorded as FAILED with a short reason,
// because a stored document remains useful even if its text cannot be read.
export async function extractDocumentText({ originalName, mimeType, buffer }) {
  const { policy, error } = resolveUploadPolicy({ originalName, mimeType, buffer });
  if (error) return { status: 'FAILED', text: null, error };

  try {
    const text = policy.extension === 'pdf' ? await extractPdf(buffer) : await extractDocx(buffer);
    const normalized = text.replace(/\r\n/g, '\n').trim();
    if (!normalized) {
      return { status: 'FAILED', text: null, error: 'No readable text was found in the document.' };
    }
    // Stored length is bounded so a large document cannot bloat the row.
    return { status: 'PROCESSED', text: normalized.slice(0, 200_000), error: null };
  } catch {
    // The underlying parser message can contain file contents; keep it generic.
    return { status: 'FAILED', text: null, error: 'Text could not be extracted from this document.' };
  }
}
