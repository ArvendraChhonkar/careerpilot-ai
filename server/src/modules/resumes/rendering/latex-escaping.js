// LaTeX escaping for text that reaches a rendered document.
//
// Two rules that must never be broken:
//  1. Untrusted or generated text is ALWAYS escaped before insertion.
//  2. Template structure is NEVER escaped — only the values substituted into it.

// Order matters: backslash first, or it would re-escape the escapes.
const ESCAPES = [
  ['\\', '\\textbackslash{}'],
  ['&', '\\&'],
  ['%', '\\%'],
  ['$', '\\$'],
  ['#', '\\#'],
  ['_', '\\_'],
  ['{', '\\{'],
  ['}', '\\}'],
  ['~', '\\textasciitilde{}'],
  ['^', '\\textasciicircum{}'],
];

// Escapes plain text for insertion into normal (non-verbatim) LaTeX.
export function escapeLatex(value) {
  let text = String(value ?? '');
  if (!text) return '';

  // Characters LaTeX cannot render cleanly are normalised rather than dropped.
  text = text
    .replace(/\r\n?/g, '\n')
    // Control characters would break the document or smuggle content.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // LaTeX expects UTF-8, but angle quotes and the ellipsis in some fonts fail.
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/–/g, '--')
    .replace(/—/g, '---');

  // The ellipsis becomes a real command, so it is substituted AFTER escaping;
  // doing it before would escape the backslash it introduces.
  for (const [from, to] of ESCAPES) {
    text = text.split(from).join(to);
  }
  return text.replace(/…/g, '\\ldots{}');
}

// A newline in a bullet is rendered as a paragraph break, not raw whitespace.
export function escapeLatexMultiline(value) {
  return String(value ?? '')
    .split('\n')
    .map((line) => escapeLatex(line))
    .join('\n\n');
}

// URLs inside \href{...} need a narrower escape set: braces and backslashes are
// dangerous, but & and % are legitimate URL characters.
export function escapeLatexUrl(value) {
  const url = String(value ?? '').trim();
  if (!url) return '';
  if (!isSafeUrl(url)) return '';
  return url
    .replace(/\\/g, '%5C')
    .replace(/[{}]/g, (match) => (match === '{' ? '%7B' : '%7D'))
    .replace(/#/g, '%23');
}

// Link targets are restricted to http/https. javascript:, data: and file: are
// rejected, as are relative paths that would resolve inside the build tree.
export function isSafeUrl(value) {
  try {
    const url = new URL(String(value ?? ''));
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// A link with no safe target renders as plain text rather than a broken href.
export function renderLink(text, url) {
  const label = escapeLatex(text);
  if (!isSafeUrl(url)) return label;
  return `\\href{${escapeLatexUrl(url)}}{${label}}`;
}

// LaTeX commands that can read files, run programs or write outside the build
// directory. A template containing any of these is rejected outright.
const FORBIDDEN_COMMANDS = [
  /\\write18\b/i,
  /\\shellescape\b/i,
  /\\immediate\s*\\write/i,
  // TeX accepts a control sequence straight after the name: \openout1, \read0.
  // \b would miss those, so an optional digit run is allowed.
  /\\openout\d*/i,
  /\\read\d+/i,
  /\\readline\b/i,
  /\\input\b/i,
  /\\include\b/i,
  /\\includeonly\b/i,
  /\\lstinputlisting\b/i,
  /\\verbatiminput\b/i,
  /\\catcode\s*`?\s*\\/i,
  /\\usepackage\s*\{[^}]*\bminted\b[^}]*\}/i,
  /\\documentclass\s*\[[^\]]*shell-escape/i,
];

// Returns the offending constructs, empty when the template is acceptable.
export function findForbiddenCommands(template) {
  const text = String(template ?? '');
  return FORBIDDEN_COMMANDS
    .filter((pattern) => pattern.test(text))
    .map((pattern) => pattern.source);
}

export function assertNoForbiddenCommands(template) {
  const found = findForbiddenCommands(template);
  if (found.length > 0) {
    throw Object.assign(
      new Error(`Template contains forbidden commands: ${found.join(', ')}`),
      { code: 'TEMPLATE_FORBIDDEN_COMMAND' },
    );
  }
}
