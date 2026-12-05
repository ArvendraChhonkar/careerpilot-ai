import { isSafeUrl } from '../rendering/latex-escaping.js';
import { extractNumericClaims } from './evidence-validator.js';

// Deterministic resume quality checks.
//
// These are validity, formatting and content checks plus a *keyword coverage*
// figure derived from the job's required skills. It is deliberately not called
// an "ATS score": no such score can be computed from a PDF, and claiming one
// would be fabricated precision.

const MAX_SUMMARY_CHARS = 500;
const MAX_BULLET_CHARS = 320;

export function runQualityChecks({ content, requirements, corpus }) {
  const bullets = [
    ...(content.projects ?? []).flatMap((project) => project.bullets.map((bullet) => bullet.content)),
    ...(content.experience ?? []).flatMap((role) => role.bullets.map((bullet) => bullet.content)),
  ];

  // --- validity ----------------------------------------------------------
  const contactInformation = Boolean(content.professionalSummary?.content);

  // --- formatting --------------------------------------------------------
  const emptyProjects = (content.projects ?? []).filter((project) => project.bullets.length === 0).length;
  const emptyExperience = (content.experience ?? []).filter((role) => role.bullets.length === 0).length;
  const longBullets = bullets.filter((bullet) => bullet.length > MAX_BULLET_CHARS).length;

  const normalized = bullets.map((bullet) => bullet.toLowerCase().replace(/\s+/g, ' ').trim());
  const duplicateBullets = normalized.length - new Set(normalized).size;

  // --- content -----------------------------------------------------------
  const unsupportedNumbers = bullets
    .flatMap((bullet) => extractNumericClaims(bullet))
    .filter((claim) => {
      const compact = claim.toLowerCase().replace(/\s+/g, '');
      return !corpus.replace(/\s+/g, '').includes(compact);
    });

  const brokenUrls = [...(content.publications ?? []), ...(content.certifications ?? [])]
    .map((item) => item.doiOrUrl ?? item.credentialUrl)
    .filter(Boolean)
    .filter((url) => !isSafeUrl(url)).length;

  // --- job keyword coverage (deterministic) ------------------------------
  const required = (requirements.requiredSkills ?? []).map((skill) => skill.name.toLowerCase());
  const text = [
    content.professionalSummary?.content,
    ...(content.skills ?? []).flatMap((group) => group.items),
    ...(content.skills ?? []).map((group) => group.category),
    // Project titles and technologies also count: a skill can appear only there.
    ...(content.projects ?? []).flatMap((project) => [project.title, ...(project.technologies ?? [])]),
    ...(content.experience ?? []).flatMap((role) => [role.position, role.organization]),
    ...bullets,
  ].filter(Boolean).join(' ').toLowerCase();

  const covered = required.filter((skill) => text.includes(skill));
  const keywordCoverage = required.length === 0 ? null : Math.round((covered.length / required.length) * 100);

  return {
    // Grouped so a reader can see what failed and why.
    validity: {
      contactInformation,
      education: (content.education ?? []).length > 0,
      skills: (content.skills ?? []).length > 0,
      projects: (content.projects ?? []).length > 0,
    },
    formatting: {
      emptyProjects,
      emptyExperience,
      duplicateBullets,
      longBullets,
      summaryTooLong: (content.professionalSummary?.content ?? '').length > MAX_SUMMARY_CHARS,
    },
    content: {
      unsupportedClaims: unsupportedNumbers.length,
      brokenUrls,
      // Numeric claims found in the text, for the reviewer to inspect.
      numericClaims: extractNumericClaims(bullets.join(' ')),
    },
    jobCoverage: {
      // Explicitly keyword coverage, not an ATS compatibility score.
      label: 'keyword_coverage',
      percentage: keywordCoverage,
      requiredSkills: required,
      coveredSkills: covered,
      missingSkills: required.filter((skill) => !covered.includes(skill)),
    },
    pageCount: null,
  };
}

// Which checks would block a compile. Warnings are advisory.
export function qualityBlockers(report) {
  const blockers = [];
  if (!report.validity.contactInformation) blockers.push('MISSING_SUMMARY');
  if (!report.formatting || report.formatting.emptyProjects > 0) blockers.push('EMPTY_PROJECTS');
  return blockers;
}
