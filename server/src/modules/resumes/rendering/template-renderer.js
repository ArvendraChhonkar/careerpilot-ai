import { assertNoForbiddenCommands, escapeLatex, renderLink, isSafeUrl } from './latex-escaping.js';

// Placeholders a template may use. A template chooses which it needs; an
// unknown placeholder in the template is rejected rather than left visible.
export const TEMPLATE_PLACEHOLDERS = Object.freeze([
  'NAME', 'EMAIL', 'PHONE', 'LOCATION', 'LINKEDIN', 'GITHUB', 'WEBSITE', 'PORTFOLIO',
  // Pre-joined lines: only present values appear, with no stray separators.
  'CONTACT_LINE', 'LINK_LINE',
  'SUMMARY',
  'EDUCATION_SECTION', 'SKILLS_SECTION', 'PROJECTS_SECTION', 'EXPERIENCE_SECTION',
  'CERTIFICATIONS_SECTION', 'PUBLICATIONS_SECTION', 'ACHIEVEMENTS_SECTION',
]);

const PLACEHOLDER_PATTERN = /\{\{([A-Z_]+)\}\}/g;

// Extracts placeholders in order, flagging unknown names and duplicates so a
// broken template fails at validation time rather than at compile time.
export function analyzeTemplate(template) {
  const found = [];
  const unknown = [];
  for (const match of String(template ?? '').matchAll(PLACEHOLDER_PATTERN)) {
    const name = match[1];
    if (!TEMPLATE_PLACEHOLDERS.includes(name)) unknown.push(name);
    else found.push(name);
  }

  const counts = found.reduce((acc, name) => ({ ...acc, [name]: (acc[name] ?? 0) + 1 }), {});
  // A duplicated section placeholder would render the same section twice.
  const duplicatedSections = Object.entries(counts)
    .filter(([name, count]) => count > 1 && name !== 'NAME' && name.endsWith('_SECTION'))
    .map(([name]) => name);

  return {
    placeholders: [...new Set(found)],
    unknown: [...new Set(unknown)],
    duplicatedSections,
    valid: unknown.length === 0 && duplicatedSections.length === 0,
  };
}

export function validateTemplate(template) {
  const analysis = analyzeTemplate(template);
  if (analysis.unknown.length > 0) {
    throw Object.assign(new Error(`Unknown placeholder(s): ${analysis.unknown.join(', ')}`), {
      code: 'TEMPLATE_UNKNOWN_PLACEHOLDER',
      details: analysis.unknown,
    });
  }
  if (analysis.duplicatedSections.length > 0) {
    throw Object.assign(new Error(`Duplicated section placeholder(s): ${analysis.duplicatedSections.join(', ')}`), {
      code: 'TEMPLATE_DUPLICATED_PLACEHOLDER',
      details: analysis.duplicatedSections,
    });
  }
  assertNoForbiddenCommands(template);
  return analysis;
}

// Substitutes placeholders with already-escaped values.
//
// Values arrive from section renderers and the header; they are trusted at this
// point because every piece of user text inside them was escaped by its
// renderer. Template structure is never escaped.
export function renderTemplate(template, values) {
  const source = String(template ?? '');
  // Build the map first so the same template cannot be substituted twice.
  const resolved = { ...values };

  return source.replace(PLACEHOLDER_PATTERN, (match, name) => {
    if (!(name in resolved)) {
      // An unreferenced placeholder renders empty rather than showing "{{X}}".
      return '';
    }
    return String(resolved[name] ?? '');
  });
}

// Header block shared by built-in templates.
export function renderContactLine(profile) {
  const parts = [];
  if (profile?.email) parts.push(escapeLatex(profile.email));
  if (profile?.phone) parts.push(escapeLatex(profile.phone));
  if (profile?.location) parts.push(escapeLatex(profile.location));

  const links = [];
  if (isSafeUrl(profile?.linkedinUrl)) links.push(renderLink('LinkedIn', profile.linkedinUrl));
  if (isSafeUrl(profile?.githubUrl)) links.push(renderLink('GitHub', profile.githubUrl));
  if (isSafeUrl(profile?.websiteUrl)) links.push(renderLink('Website', profile.websiteUrl));
  else if (isSafeUrl(profile?.portfolioUrl)) links.push(renderLink('Portfolio', profile.portfolioUrl));

  return [...parts, ...links].join(' \\textbullet{} ');
}
