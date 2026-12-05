import { z } from 'zod';

// Version of the extraction rules. Bumping this invalidates cached profiles so
// requirements are re-derived when the parser intentionally changes.
export const REQUIREMENT_PARSER_VERSION = 'v1';

export const requirementImportance = ['REQUIRED', 'PREFERRED'];

export const extractedSkillSchema = z.object({
  name: z.string().trim().min(1).max(80),
  importance: z.enum(requirementImportance),
  // The sentence the requirement came from. Validated against the source text.
  evidenceExcerpt: z.string().trim().max(400).nullable().default(null),
});

export const jobRequirementsSchema = z.object({
  requiredSkills: z.array(extractedSkillSchema).max(60).default([]),
  preferredSkills: z.array(extractedSkillSchema).max(60).default([]),
  educationRequirements: z.array(z.object({
    degree: z.string().trim().max(120).nullable().default(null),
    fields: z.array(z.string().trim().max(120)).max(10).default([]),
    importance: z.enum(requirementImportance).default('REQUIRED'),
  })).max(10).default([]),
  experienceRequirements: z.object({
    minimumYears: z.number().int().min(0).max(50).nullable().default(null),
    researchExperience: z.boolean().default(false),
    internshipExperience: z.boolean().default(false),
  }).default({}),
  domainRequirements: z.array(z.string().trim().max(120)).max(20).default([]),
  workMode: z.enum(['REMOTE', 'HYBRID', 'ONSITE', 'UNKNOWN']).default('UNKNOWN'),
  employmentType: z.enum(['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'RESEARCH', 'TEMPORARY', 'UNKNOWN']).default('UNKNOWN'),
  // True when the description carried too little text to derive anything.
  insufficientDescription: z.boolean().default(false),
});

// Normalises text for evidence checking: lowercase, punctuation to spaces.
export function normalizeForEvidence(text) {
  return String(text ?? '').toLowerCase().replace(/[^a-z0-9+#.\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// An excerpt is only accepted when its words actually appear in the source.
// This is what stops a model from inventing a requirement and quoting itself.
export function evidenceAppearsInSource(excerpt, sourceText) {
  const needle = normalizeForEvidence(excerpt);
  if (!needle || needle.length < 3) return false;
  const haystack = normalizeForEvidence(sourceText);
  if (!haystack) return false;
  if (haystack.includes(needle)) return true;

  // Allow for light summarising: require most significant words to be present.
  const words = needle.split(' ').filter((word) => word.length > 3);
  if (words.length === 0) return false;
  const present = words.filter((word) => haystack.includes(word)).length;
  return present / words.length >= 0.8;
}

// Drops any extracted skill whose evidence cannot be found in the description.
// Items without an excerpt are kept only if the skill name itself appears.
export function validateSkillEvidence(skills, sourceText) {
  const accepted = [];
  const rejected = [];

  for (const skill of skills) {
    const evidenceOk = skill.evidenceExcerpt
      ? evidenceAppearsInSource(skill.evidenceExcerpt, sourceText)
      : normalizeForEvidence(sourceText).includes(normalizeForEvidence(skill.name));

    if (evidenceOk) accepted.push(skill);
    else rejected.push({ name: skill.name, reason: 'EVIDENCE_NOT_FOUND' });
  }

  return { accepted, rejected };
}
