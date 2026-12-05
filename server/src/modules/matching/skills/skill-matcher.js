import { canonicalSkillKey, displayNameFor } from './skill-aliases.js';

// Evidence strength constants. These express how much confidence a given kind of
// record gives that the user actually has a skill. They are configuration, not
// universals, and live in one place so scoring stays reproducible.
export const EVIDENCE_STRENGTH = Object.freeze({
  DIRECT_SKILL: 1.0,
  EXPERIENCE_TECHNOLOGY: 0.9,
  CERTIFICATION: 0.9,
  PROJECT_TECHNOLOGY: 0.85,
  EXPERIENCE_RESPONSIBILITY: 0.8,
  PROJECT_CONTRIBUTION: 0.8,
  PUBLICATION: 0.75,
  USER_CONFIRMED_GITHUB: 0.75,
  EDUCATION: 0.7,
  // Imported repository metadata is never treated as proof of the user's own
  // work, so it contributes nothing to a skill score.
  UNCONFIRMED_IMPORTED_DATA: 0,
});

export const EVIDENCE_TYPES = Object.freeze(Object.keys(EVIDENCE_STRENGTH));

// A single piece of evidence tying a user record to a requested skill.
function evidence({ type, skillName, sourceType, sourceId, sourceLabel, excerpt }) {
  return {
    type,
    skillName: displayNameFor(skillName),
    strength: EVIDENCE_STRENGTH[type] ?? 0,
    sourceType,
    sourceId,
    sourceLabel: sourceLabel ?? null,
    excerpt: excerpt ? String(excerpt).slice(0, 300) : null,
  };
}

// Builds an index of the user's skills, keyed by canonical skill name, from the
// aggregated profile. Each key holds the evidence for that skill, strongest first.
export function buildEvidenceIndex(profile) {
  const index = new Map();

  const add = (ev) => {
    if (!ev) return;
    const key = canonicalSkillKey(ev.skillName);
    if (!key || ev.strength <= 0) return;
    const list = index.get(key) ?? [];
    list.push(ev);
    index.set(key, list);
  };

  // Directly declared skills are the strongest signal.
  for (const skill of profile.skills ?? []) {
    add(evidence({
      type: 'DIRECT_SKILL',
      skillName: skill.name,
      sourceType: 'SKILL',
      sourceId: skill.id,
      sourceLabel: skill.name,
      excerpt: skill.description,
    }));
  }

  for (const project of profile.projects ?? []) {
    for (const tech of project.technologies ?? []) {
      add(evidence({
        type: 'PROJECT_TECHNOLOGY',
        skillName: tech.name,
        sourceType: 'PROJECT',
        sourceId: project.id,
        sourceLabel: project.name,
        excerpt: project.shortDescription,
      }));
    }
    for (const contribution of project.contributions ?? []) {
      for (const skill of extractSkillMentions(contribution.description, profile.knownSkillNames)) {
        add(evidence({
          type: 'PROJECT_CONTRIBUTION',
          skillName: skill,
          sourceType: 'PROJECT',
          sourceId: project.id,
          sourceLabel: project.name,
          excerpt: contribution.description,
        }));
      }
    }
  }

  for (const role of profile.experience ?? []) {
    for (const tech of role.technologies ?? []) {
      add(evidence({
        type: 'EXPERIENCE_TECHNOLOGY',
        skillName: tech,
        sourceType: 'EXPERIENCE',
        sourceId: role.id,
        sourceLabel: `${role.position} at ${role.organization}`,
        excerpt: role.description,
      }));
    }
    for (const responsibility of role.responsibilities ?? []) {
      for (const skill of extractSkillMentions(responsibility, profile.knownSkillNames)) {
        add(evidence({
          type: 'EXPERIENCE_RESPONSIBILITY',
          skillName: skill,
          sourceType: 'EXPERIENCE',
          sourceId: role.id,
          sourceLabel: `${role.position} at ${role.organization}`,
          excerpt: responsibility,
        }));
      }
    }
  }

  for (const cert of profile.certifications ?? []) {
    for (const skill of extractSkillMentions(`${cert.name} ${cert.issuingOrganization ?? ''}`, profile.knownSkillNames)) {
      add(evidence({
        type: 'CERTIFICATION',
        skillName: skill,
        sourceType: 'CERTIFICATION',
        sourceId: cert.id,
        sourceLabel: cert.name,
      }));
    }
  }

  for (const publication of profile.publications ?? []) {
    for (const skill of extractSkillMentions(`${publication.title} ${publication.abstract ?? ''}`, profile.knownSkillNames)) {
      add(evidence({
        type: 'PUBLICATION',
        skillName: skill,
        sourceType: 'PUBLICATION',
        sourceId: publication.id,
        sourceLabel: publication.title,
      }));
    }
  }

  // Confirmed GitHub repositories only; unconfirmed imports are excluded.
  for (const repo of profile.githubRepositories ?? []) {
    if (!repo.userConfirmedAt) continue;
    for (const language of repo.languages ?? []) {
      add(evidence({
        type: 'USER_CONFIRMED_GITHUB',
        skillName: language,
        sourceType: 'GITHUB_REPOSITORY',
        sourceId: repo.id,
        sourceLabel: repo.fullName,
      }));
    }
  }

  // Sort each skill's evidence strongest first so callers can take the best.
  for (const [key, list] of index) {
    list.sort((a, b) => b.strength - a.strength);
    index.set(key, list);
  }
  return index;
}

// Finds known skill names mentioned in free text. Matching is on whole words
// bounded by non-alphanumerics, so "Rust" does not match "trust" and "Go" does
// not match "Googling". Only names the user already recorded are considered,
// which keeps this deterministic and avoids a skills taxonomy dependency.
export function extractSkillMentions(text, knownSkillNames = []) {
  const haystack = String(text ?? '').toLowerCase();
  if (!haystack) return [];

  const found = new Set();
  for (const name of knownSkillNames) {
    const needle = String(name ?? '').toLowerCase().trim();
    if (needle.length < 2) continue;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Boundaries: not part of a longer alphanumeric token on either side.
    const pattern = new RegExp(`(^|[^a-z0-9+#])${escaped}([^a-z0-9+#]|$)`, 'i');
    if (pattern.test(haystack)) found.add(name);
  }
  return [...found];
}

// Domain concepts a job asks for ("Computer Vision", "medical imaging") are not
// skills the user declares, so they are evidenced by the user's own project,
// experience and publication text. Strength is lower than a declared skill
// because it is inferred from prose rather than a structured field.
export const CONCEPT_EVIDENCE_STRENGTH = 0.7;

// Concept tokens: the full phrase plus each significant word. A multi-word
// concept like "CNN architectures" is often written as just "CNN", and
// "Computer Vision" as "vision models", so requiring the whole phrase would
// miss genuine evidence.
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'of', 'in', 'on', 'a', 'an', 'to']);

export function conceptTokens(name) {
  const normalized = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9+#\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length < 3) return [];

  const words = normalized.split(' ').filter((word) => word.length >= 3 && !STOPWORDS.has(word));
  // A concept made only of stopwords ("the of and") yields nothing to search for.
  if (words.length === 0) return [];

  const tokens = new Set([normalized]);

  for (const word of words) {
    tokens.add(word);
    // Plural folding: "cnns" -> "cnn", "architectures" -> "architecture".
    if (word.endsWith('s') && word.length > 4) tokens.add(word.slice(0, -1));
  }
  return [...tokens];
}

const GENERIC_CONCEPT_WORDS = new Set(['architectures', 'architecture', 'programming', 'development', 'engineering', 'systems', 'system']);

// How much of a concept a record must cover to count as evidence. Whole-phrase
// hits and a single distinctive word (e.g. "cnn") are enough; two generic words
// are not.
function conceptCoverage(concept, haystack) {
  const normalized = String(concept ?? '').toLowerCase().replace(/[^a-z0-9+#\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return 0;
  if (haystack.includes(normalized)) return 1;

  const words = normalized.split(' ').filter((word) => word.length >= 3 && !STOPWORDS.has(word));
  if (words.length === 0) return 0;

  const matchedWords = words.filter((word) => {
    const stem = word.endsWith('s') && word.length > 4 ? word.slice(0, -1) : word;
    return haystack.includes(word) || haystack.includes(stem);
  });

  if (matchedWords.length === 0) return 0;
  // A distinctive single word (not a generic noun) is sufficient.
  const distinctive = matchedWords.filter((word) => !GENERIC_CONCEPT_WORDS.has(word));
  if (distinctive.length > 0) return Math.max(0.6, distinctive.length / words.length);
  // Only generic words ("architectures") also need the head concept present.
  return distinctive.length === 0 && matchedWords.length >= 2 ? 0.5 : 0;
}

// Scans the user's text records for a requested concept. Returns the strongest
// matching record, or null.
export function findConceptEvidence(concept, profile) {
  const corpora = [];

  for (const project of profile.projects ?? []) {
    corpora.push({
      sourceType: 'PROJECT',
      sourceId: project.id,
      sourceLabel: project.name,
      text: [
        project.name, project.shortDescription, project.detailedDescription,
        project.problemStatement, project.technicalApproach, project.measurableResults,
        ...(project.technologies ?? []).map((tech) => tech.name),
        ...(project.contributions ?? []).map((item) => item.description),
        ...(project.achievements ?? []).map((item) => item.title),
      ].filter(Boolean).join(' '),
      excerpt: project.shortDescription ?? project.detailedDescription,
    });
  }

  for (const role of profile.experience ?? []) {
    corpora.push({
      sourceType: 'EXPERIENCE',
      sourceId: role.id,
      sourceLabel: `${role.position} at ${role.organization}`,
      text: [
        role.position, role.organization, role.description,
        ...(role.responsibilities ?? []),
        ...(role.achievements ?? []),
        ...(role.technologies ?? []),
      ].filter(Boolean).join(' '),
      excerpt: role.description,
    });
  }

  for (const publication of profile.publications ?? []) {
    corpora.push({
      sourceType: 'PUBLICATION',
      sourceId: publication.id,
      sourceLabel: publication.title,
      text: `${publication.title} ${publication.abstract ?? ''} ${publication.venue ?? ''}`,
      excerpt: publication.abstract,
    });
  }

  for (const entry of profile.education ?? []) {
    corpora.push({
      sourceType: 'EDUCATION',
      sourceId: entry.id,
      sourceLabel: `${entry.degree} at ${entry.institution}`,
      text: `${entry.degree} ${entry.fieldOfStudy ?? ''} ${entry.specialization ?? ''} ${entry.description ?? ''}`,
      excerpt: entry.fieldOfStudy,
    });
  }

  let best = null;
  for (const corpus of corpora) {
    const haystack = String(corpus.text ?? '').toLowerCase();
    if (!haystack) continue;
    const coverage = conceptCoverage(concept, haystack);
    if (coverage <= 0) continue;
    if (!best || coverage > best.coverage) {
      best = {
        type: 'PROJECT_CONTRIBUTION',
        // Coverage scales the strength: a partial match counts for less.
        strength: CONCEPT_EVIDENCE_STRENGTH * Math.min(1, 0.8 + coverage * 0.2),
        coverage,
        sourceType: corpus.sourceType,
        sourceId: corpus.sourceId,
        sourceLabel: corpus.sourceLabel,
        excerpt: String(corpus.excerpt ?? '').slice(0, 300),
        concept: true,
      };
    }
  }
  return best;
}
