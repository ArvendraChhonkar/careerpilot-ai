import { canonicalSkillKey } from '../../matching/skills/skill-aliases.js';

// Deterministic project selection.
//
// Relevance comes from structured records — technology overlap and problem-domain
// text — not from vector similarity. RAG may add descriptive context elsewhere,
// but it never decides which projects are included.

const RELEVANCE_THRESHOLDS = Object.freeze({ HIGH: 0.6, MEDIUM: 0.3 });

// Related terms that make a project relevant even when the words differ.
// "Cancer Type Prediction" is relevant to a medical imaging role because it is
// healthcare ML, not because it shares a word. This is a small curated map, not
// a semantic model, so its behaviour is predictable and reviewable.
const DOMAIN_RELATIONS = Object.freeze({
  'medical imaging': ['medical', 'imaging', 'cancer', 'clinical', 'radiology', 'chexpert', 'healthcare', 'diagnosis', 'tumor', 'lesion'],
  'computer vision': ['vision', 'cnn', 'image', 'segmentation', 'classification', 'detection', 'convolutional', 'chexpert'],
  'machine learning': ['ml', 'deep learning', 'neural', 'model', 'training', 'pytorch', 'tensorflow', 'cnn', 'transformer'],
  'natural language processing': ['nlp', 'text', 'language model', 'token', 'embedding', 'rag'],
  'information retrieval': ['search', 'retrieval', 'ranking', 'index', 'rag', 'embedding'],
  'backend development': ['api', 'server', 'database', 'rest', 'sql', 'backend', 'microservice'],
  'data science': ['analytics', 'dataset', 'visualisation', 'visualization', 'pandas', 'statistics'],
  research: ['paper', 'publication', 'experiment', 'study', 'research'],
});

// Terms that count as evidence for a requested domain, including related ones.
export function expandDomainTerms(domainTerms) {
  const expanded = new Set();
  for (const term of domainTerms) {
    const key = String(term).toLowerCase();
    expanded.add(key);
    for (const related of DOMAIN_RELATIONS[key] ?? []) expanded.add(related);
  }
  return [...expanded];
}

function relevanceLabel(score) {
  if (score >= RELEVANCE_THRESHOLDS.HIGH) return 'HIGH';
  if (score >= RELEVANCE_THRESHOLDS.MEDIUM) return 'MEDIUM';
  return 'LOW';
}

function projectText(project) {
  return [
    project.name,
    project.shortDescription,
    project.detailedDescription,
    project.problemStatement,
    project.technicalApproach,
    project.measurableResults,
    ...(project.contributions ?? []).map((item) => item.description),
    ...(project.achievements ?? []).map((item) => item.title),
  ].filter(Boolean).join(' ').toLowerCase();
}

// Scores one project against the job's required and preferred skills plus its
// domain terms. Every component is inspectable, which is why the reason string
// can name exactly what matched.
export function scoreProject(project, requirements, domainTerms = []) {
  const requiredKeys = new Set(requirements.requiredSkills.map((skill) => canonicalSkillKey(skill.name)));
  const preferredKeys = new Set(requirements.preferredSkills.map((skill) => canonicalSkillKey(skill.name)));

  const technologies = (project.technologies ?? []).map((tech) => tech.name);
  const techKeys = technologies.map(canonicalSkillKey);

  const requiredHits = [...new Set(techKeys.filter((key) => requiredKeys.has(key)))];
  const preferredHits = [...new Set(techKeys.filter((key) => preferredKeys.has(key)))];

  const text = projectText(project);
  // Related terms count too, so a healthcare-ML project is recognised as
  // relevant to a medical imaging role without sharing a literal word.
  const domainHits = expandDomainTerms(domainTerms)
    .filter((term) => term && text.includes(String(term).toLowerCase()))
    .map((term) => trimTerm(term));

  // Weighting: a required technology outranks a preferred one, and a domain
  // mention (the medical imaging work) outranks a technology keyword, because
  // it is what makes a project relevant to the role rather than merely technical.
  const requiredScore = requiredKeys.size > 0 ? requiredHits.length / requiredKeys.size : 0;
  const preferredScore = preferredKeys.size > 0 ? preferredHits.length / preferredKeys.size : 0;
  const domainScore = domainTerms.length > 0 ? Math.min(1, domainHits.length / Math.min(3, domainTerms.length)) : 0;

  // The completion bonus applies only once something actually matched: an
  // unrelated project must score exactly zero, or it would be selected.
  const hasSignal = requiredHits.length > 0 || preferredHits.length > 0 || domainHits.length > 0;
  const completionBonus = hasSignal && project.status === 'COMPLETED' ? 0.05 : 0;

  const score = Math.min(1,
    requiredScore * 0.45
    + domainScore * 0.30
    + preferredScore * 0.20
    + completionBonus);

  return {
    score,
    relevance: relevanceLabel(score),
    matchedTechnologies: requiredHits.map((key) => technologies[techKeys.indexOf(key)]),
    matchedPreferred: preferredHits.map((key) => technologies[techKeys.indexOf(key)]),
    matchedDomains: domainHits,
  };
}

export function createProjectSelector() {
  return Object.freeze({
    // options: { maxProjects, pinnedProjectIds, excludedProjectIds }
    select({ projects, requirements, domainTerms, options = {} }) {
      const maxProjects = Math.max(1, options.maxProjects ?? 3);
      const pinned = new Set(options.pinnedProjectIds ?? []);
      const excluded = new Set(options.excludedProjectIds ?? []);

      const scored = (projects ?? [])
        .filter((project) => !excluded.has(project.id))
        .map((project) => {
          const result = scoreProject(project, requirements, domainTerms);
          return { project, ...result };
        });

      // Pinned projects are always included and always first, whatever their score.
      const pinnedProjects = scored.filter((entry) => pinned.has(entry.project.id));
      const ranked = scored
        .filter((entry) => !pinned.has(entry.project.id) && entry.score > 0)
        .sort((a, b) => b.score - a.score || String(a.project.name).localeCompare(String(b.project.name)));

      const selected = [...pinnedProjects, ...ranked].slice(0, maxProjects);

      return selected.map((entry) => ({
        projectId: entry.project.id,
        relevance: entry.relevance,
        score: Math.round(entry.score * 100) / 100,
        pinned: pinned.has(entry.project.id),
        reason: buildReason(entry),
        selectedTechnologies: entry.project.technologies?.map((tech) => tech.name) ?? [],
        selectedContributions: (entry.project.contributions ?? []).map((item) => item.description),
        selectedAchievements: (entry.project.achievements ?? []).map((item) => item.title),
      }));
    },
  });
}

// Keeps reason strings short: the first word of a related term is enough.
function trimTerm(term) {
  return String(term).split(' ')[0];
}

// A plain-English reason, built only from what actually matched.
function buildReason(entry) {
  const parts = [];
  if (entry.matchedDomains.length > 0) parts.push(`covers ${[...new Set(entry.matchedDomains)].slice(0, 3).join(', ')}`);
  if (entry.matchedTechnologies.length > 0) parts.push(`uses required ${entry.matchedTechnologies.join(', ')}`);
  if (entry.matchedPreferred.length > 0) parts.push(`uses preferred ${entry.matchedPreferred.join(', ')}`);
  if (parts.length === 0) return entry.pinned ? 'Included because you pinned it.' : 'Included for general technical relevance.';
  return `${parts.join('; ')}.`;
}

// Skills are grouped by the job's needs, then the user's own records.
export function selectSkills({ skills, requirements, projectTechnologies = [], experienceTechnologies = [] }) {
  const requiredKeys = new Set(requirements.requiredSkills.map((skill) => canonicalSkillKey(skill.name)));
  const preferredKeys = new Set(requirements.preferredSkills.map((skill) => canonicalSkillKey(skill.name)));
  const projectKeys = new Set(projectTechnologies.map(canonicalSkillKey));
  const experienceKeys = new Set(experienceTechnologies.map(canonicalSkillKey));

  // Only skills the user actually declared. A job requirement the user lacks is
  // never added — that would fabricate a qualification.
  const owned = (skills ?? []).map((skill) => ({
    skill,
    key: canonicalSkillKey(skill.name),
    required: requiredKeys.has(canonicalSkillKey(skill.name)),
    preferred: preferredKeys.has(canonicalSkillKey(skill.name)),
    inProject: projectKeys.has(canonicalSkillKey(skill.name)),
    inExperience: experienceKeys.has(canonicalSkillKey(skill.name)),
  }));

  const rank = (entry) => (
    (entry.required ? 4 : 0)
    + (entry.inExperience ? 3 : 0)
    + (entry.inProject ? 2 : 0)
    + (entry.preferred ? 1 : 0)
  );

  const sorted = owned
    .filter((entry) => rank(entry) > 0)
    .sort((a, b) => rank(b) - rank(a) || String(a.skill.name).localeCompare(String(b.skill.name)));

  // Group by the user's own category so the resume keeps their vocabulary.
  const groups = new Map();
  for (const entry of sorted) {
    const category = prettyCategory(entry.skill.category);
    const list = groups.get(category) ?? [];
    if (!list.includes(entry.skill.name)) list.push(entry.skill.name);
    groups.set(category, list);
  }

  return [...groups.entries()].map(([category, items]) => ({
    category,
    items,
    sourceReferences: (skills ?? [])
      .filter((skill) => items.includes(skill.name))
      .map((skill) => ({ sourceType: 'SKILL', sourceId: skill.id })),
  }));
}

const CATEGORY_LABELS = {
  PROGRAMMING_LANGUAGE: 'Programming Languages',
  FRAMEWORK: 'Frameworks',
  LIBRARY: 'Libraries',
  DATABASE: 'Databases',
  MACHINE_LEARNING: 'Machine Learning',
  MATHEMATICS: 'Mathematics',
  TOOL: 'Tools',
  SOFT_SKILL: 'Soft Skills',
  OTHER: 'Other',
};

export function prettyCategory(category) {
  return CATEGORY_LABELS[String(category ?? '').toUpperCase()] ?? 'Other';
}
