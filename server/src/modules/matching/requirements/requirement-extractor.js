import {
  evidenceAppearsInSource,
  jobRequirementsSchema,
  normalizeForEvidence,
  validateSkillEvidence,
} from './requirement.schema.js';

// Deterministic extraction of job requirements from description text.
//
// No AI is used here. Every requirement is anchored to a line (or sentence) of
// the description that is stored as its evidence, so the result can be checked.
// Headings in the description decide importance: text under "Requirements"
// is REQUIRED, text under "Preferred"/"Nice to have" is PREFERRED.

const SECTION_HEADINGS = {
  required: /^(?:minimum |basic |required |essential )?(?:requirements?|qualifications?|what (?:we|you)(?:'re| are)? look(?:ing)? for|must[- ]have|skills?(?: and experience)?)\b/i,
  preferred: /^(?:preferred|nice[- ]to[- ]have|bonus|desirable|good[- ]to[- ]have|plus(?:es)?)\b/i,
  stop: /^(?:benefits?|perks?|about (?:us|the team)|compensation|salary|how to apply|equal opportunity|what we offer|responsibilities|about the role|job description)\b/i,
};

const DEGREE_PATTERN = /\b(bachelor'?s?|b\.?\s?tech|b\.?e\.?|b\.?sc|master'?s?|m\.?\s?tech|m\.?sc|ph\.?d|doctorate|undergraduate|graduate|diploma)\b/i;
const FIELD_PATTERN = /\b(computer science|mathematics|statistics|physics|electrical engineering|electronics|information technology|data science|artificial intelligence|machine learning|engineering)\b/gi;

const DOMAIN_PATTERNS = [
  [/computer vision/i, 'Computer Vision'],
  [/medical imaging|radiology|healthcare ai|clinical/i, 'Medical Imaging'],
  [/natural language processing|\bnlp\b/i, 'NLP'],
  [/information retrieval|\bsearch\b/i, 'Information Retrieval'],
  [/reinforcement learning/i, 'Reinforcement Learning'],
  [/machine learning|deep learning/i, 'Machine Learning'],
  [/data science|data analysis|analytics/i, 'Data Science'],
  [/backend|server[- ]side|api development/i, 'Backend Development'],
  [/frontend|client[- ]side|react/i, 'Frontend Development'],
  [/research engineering|research scientist|research intern/i, 'Research'],
  [/devops|infrastructure|cloud platform/i, 'DevOps'],
  [/embedded|firmware|robotics/i, 'Embedded Systems'],
  [/bioinformatics|computational biology/i, 'Bioinformatics'],
];

// Splits a description into sections, remembering which heading each line
// belongs to. Headings are short lines without a trailing period.
function splitSections(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const sections = [];
  let current = { kind: 'other', lines: [] };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const isHeading = line.length <= 60 && !/[.!?]$/.test(line);
    if (isHeading && SECTION_HEADINGS.required.test(line)) {
      sections.push(current); current = { kind: 'required', heading: line, lines: [] }; continue;
    }
    if (isHeading && SECTION_HEADINGS.preferred.test(line)) {
      sections.push(current); current = { kind: 'preferred', heading: line, lines: [] }; continue;
    }
    if (isHeading && SECTION_HEADINGS.stop.test(line)) {
      sections.push(current); current = { kind: 'stop', heading: line, lines: [] }; continue;
    }
    current.lines.push(line);
  }
  sections.push(current);
  return sections.filter((section) => section.lines.length > 0 || section.heading);
}

// Candidate skill phrases from a bullet line: "Experience with PyTorch" ->
// "PyTorch". Conservative: keeps capitalised/acronym tokens and a few patterns.
const SKILL_LEAD_IN = new RegExp(
  '^(?:strong|solid|good|deep|sound|basic|working|practical|proven|demonstrated'
  + '|(?:experience|proficiency|knowledge|familiarity|understanding|exposure|command|expertise|background|competency)'
  + '(?:\\s+(?:with|in|of))?'
  + '|(?:hands[- ]on|working)(?:\\s+experience)?(?:\\s+with)?)\\s+',
  'i',
);

function extractSkillPhrase(line) {
  let text = line.replace(/^[-*••\d.)\s]+/, '').trim();
  // Cut trailing explanations: "Python; ideally with ML experience".
  text = text.split(/[;:,(]|\s+-\s+/)[0].trim();
  // Remove a generic lead-in.
  for (let i = 0; i < 3 && SKILL_LEAD_IN.test(text); i += 1) text = text.replace(SKILL_LEAD_IN, '').trim();
  // "Python and PyTorch" -> two phrases.
  const parts = text.split(/\s+and\s+|\s*\/\s*/i).map((part) => part.trim()).filter(Boolean);

  return parts
    .map((part) => part.replace(/\.$/, '').trim())
    // "Python programming" names the skill "Python".
    .map((part) => part.replace(/\s+(?:programming|experience|skills?|knowledge|expertise|development|proficiency)$/i, '').trim())
    .filter((part) => part.length >= 2 && part.length <= 60)
    // A sentence is not a skill name.
    .filter((part) => part.split(/\s+/).length <= 5)
    .filter((part) => !/^(?:a|an|the|you|we|our|this|that)\b/i.test(part));
}

export function extractRequirements({ description, title, department, requirements, responsibilities, employmentType, workMode, knownSkillNames = [] }) {
  const text = [description ?? '', ...(requirements ?? []), ...(responsibilities ?? [])].join('\n');
  const sections = splitSections(text);

  const requiredSkills = [];
  const preferredSkills = [];
  const seen = new Set();

  const pushSkill = (name, importance, excerpt) => {
    const key = normalizeForEvidence(name);
    if (!key || seen.has(`${key}|${importance}`)) return;
    seen.add(`${key}|${importance}`);
    const entry = { name: name.trim().slice(0, 80), importance, evidenceExcerpt: excerpt ? excerpt.slice(0, 400) : null };
    if (importance === 'REQUIRED') requiredSkills.push(entry);
    else preferredSkills.push(entry);
  };

  for (const section of sections) {
    if (section.kind === 'stop' || section.kind === 'other') continue;
    const importance = section.kind === 'required' ? 'REQUIRED' : 'PREFERRED';

    for (const line of section.lines) {
      // A line about years of experience is handled separately.
      if (/\b\d+\+?\s*years?\b/i.test(line) && /\bexperience\b/i.test(line)) continue;

      for (const phrase of extractSkillPhrase(line)) {
        // Only accept a phrase that mentions a technology-like token: capitalised
        // word, acronym, or a word also in the user's known skills.
        // A capitalised single word under a "Requirements" heading is treated as
        // a technology ("Rust", "PyTorch"); lowercase prose is not. Acronyms and
        // mixed-case names are accepted regardless of case.
        const looksTechnical = /[A-Z]{2,}|\b[A-Z][a-z]+[A-Z]|\+{2}|#/.test(phrase)
          || /^[A-Z][A-Za-z0-9.+#-]{1,30}$/.test(phrase)
          || /computer vision|medical imaging|machine learning|deep learning|natural language|information retrieval|reinforcement|data science|devops|embedded|robotics|bioinformatics|research/i.test(phrase)
          || knownSkillNames.some((known) => normalizeForEvidence(phrase).includes(normalizeForEvidence(known)))
          || /\b(python|java|sql|docker|kubernetes|git|linux|api|ml|ai|nlp|aws|cloud|pytorch|tensorflow|opencv)\b/i.test(phrase);
        if (!looksTechnical) continue;
        pushSkill(phrase, importance, line);
      }
    }
  }

  // Education: degree name plus any listed fields.
  const educationRequirements = [];
  for (const line of text.split(/\r?\n/)) {
    if (!DEGREE_PATTERN.test(line)) continue;
    const fields = [...line.matchAll(FIELD_PATTERN)].map((match) => match[0]);
    educationRequirements.push({
      degree: (line.match(DEGREE_PATTERN)?.[0] ?? '').trim() || null,
      fields: [...new Set(fields.map((field) => field.replace(/\b\w/g, (char) => char.toUpperCase())))],
      importance: /preferred|nice|plus|desirable/i.test(line) ? 'PREFERRED' : 'REQUIRED',
    });
    if (educationRequirements.length >= 3) break;
  }

  // Years of experience, only when explicitly stated.
  const yearsMatch = text.match(/\b(\d{1,2})\+?\s*years?\b[^.\n]{0,40}\bexperience\b/i)
    ?? text.match(/\b(\d{1,2})\+?\s*years?\b/i);

  const domainRequirements = [...new Set(
    DOMAIN_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, label]) => label),
  )];

  // Evidence for every extracted item is checked against the source text.
  const requiredChecked = validateSkillEvidence(requiredSkills, text);
  const preferredChecked = validateSkillEvidence(preferredSkills, text);

  const candidate = {
    requiredSkills: requiredChecked.accepted,
    preferredSkills: preferredChecked.accepted,
    educationRequirements,
    experienceRequirements: {
      minimumYears: yearsMatch ? Number(yearsMatch[1]) : null,
      researchExperience: /\bresearch (?:experience|background|assistant)\b/i.test(text),
      internshipExperience: /\binternship\b/i.test(text),
    },
    domainRequirements,
    workMode: workMode ?? 'UNKNOWN',
    employmentType: employmentType ?? 'UNKNOWN',
    insufficientDescription: normalizeForEvidence(text).length < 120,
  };

  // Titles and department metadata supplement the description.
  if (candidate.employmentType === 'UNKNOWN') {
    if (/\bintern\b/i.test(`${title ?? ''} ${department ?? ''}`)) candidate.employmentType = 'INTERNSHIP';
    else if (/\bresearch\b/i.test(title ?? '')) candidate.employmentType = 'RESEARCH';
  }

  const parsed = jobRequirementsSchema.parse(candidate);
  return { ...parsed, rejectedEvidence: [...requiredChecked.rejected, ...preferredChecked.rejected] };
}

// Confidence in the extraction, not in the match. Based on how much was found
// and whether the description was complete enough to trust.
export function extractionConfidence(requirements) {
  if (requirements.insufficientDescription) return 20;
  const skills = requirements.requiredSkills.length + requirements.preferredSkills.length;
  let score = 0;
  if (requirements.requiredSkills.length >= 3) score += 40;
  else if (requirements.requiredSkills.length > 0) score += 25;
  if (requirements.preferredSkills.length > 0) score += 10;
  if (requirements.educationRequirements.length > 0) score += 10;
  if (requirements.domainRequirements.length > 0) score += 10;
  if (skills >= 6) score += 10;
  return Math.min(100, score);
}

export { evidenceAppearsInSource };
