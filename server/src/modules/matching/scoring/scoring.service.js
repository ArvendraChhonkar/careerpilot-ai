import { canonicalSkillKey, displayNameFor } from '../skills/skill-aliases.js';
import { findConceptEvidence } from '../skills/skill-matcher.js';
import {
  COMPONENT_WEIGHTS,
  CONFIDENCE_RULES,
  MATCH_BANDS,
  MIN_MEANINGFUL_COMPONENTS,
  bandForScore,
} from './scoring.config.js';

// Deterministic scoring engine.
//
// Everything here is pure: the same job, requirements and profile produce the
// same numbers, in the same order, with no randomness, clock or AI involved.
// Component scores are 0..1; the final score is 0..100.

// Scores one list of required/preferred skills against the evidence index.
//
// Two sources of evidence are consulted, in order of strength:
//  1. the structured index (declared skills, project technologies, experience…),
//  2. domain-concept evidence mined from the user's own project/experience text,
//     which is how "Computer Vision" is evidenced when the user never listed it
//     as a discrete skill.
// Returns the mean evidence strength, per-skill detail, and applicability.
function scoreSkills(skillList, evidenceIndex, importance, profile) {
  if (!skillList || skillList.length === 0) {
    return { applicable: false, score: 0, matched: [], notEvidenced: [] };
  }

  const matched = [];
  const notEvidenced = [];
  let total = 0;

  for (const skill of skillList) {
    const key = canonicalSkillKey(skill.name);
    const evidence = key ? evidenceIndex.get(key) : undefined;
    let best = evidence?.[0] ?? null;

    // Fall back to concept evidence only when there is no structured match.
    if (!best && profile) {
      const concept = findConceptEvidence(skill.name, profile);
      if (concept) best = concept;
    }

    if (best) {
      total += best.strength;
      matched.push({
        name: displayNameFor(skill.name),
        requestedAs: skill.name,
        importance,
        strength: best.strength,
        evidenceType: best.type,
        // True when the evidence came from matching the concept in prose rather
        // than from a structured skill record.
        inferred: Boolean(best.concept),
        sourceType: best.sourceType,
        sourceId: best.sourceId,
        sourceLabel: best.sourceLabel,
        excerpt: best.excerpt,
      });
    } else {
      // Deliberately worded: the profile does not evidence this skill. That is
      // not the same as the user lacking it.
      notEvidenced.push({ name: displayNameFor(skill.name), importance });
    }
  }

  return {
    applicable: true,
    score: total / skillList.length,
    matched,
    notEvidenced,
  };
}

// Project relevance: the share of projects that touch a requested skill or
// domain. A project counts once no matter how many of its technologies match,
// so one sprawling project cannot dominate the component.
function scoreProjects(projects, requirements, evidenceIndex, domainTokens) {
  if (!projects || projects.length === 0) {
    return { applicable: false, score: 0, relevant: [] };
  }

  const relevantSkills = new Set([
    ...requirements.requiredSkills.map((skill) => canonicalSkillKey(skill.name)),
    ...requirements.preferredSkills.map((skill) => canonicalSkillKey(skill.name)),
  ]);

  const scored = projects.map((project) => {
    const projectTechKeys = new Set((project.technologies ?? []).map((tech) => canonicalSkillKey(tech.name)));
    const projectText = [
      project.name, project.shortDescription, project.detailedDescription,
      project.problemStatement, project.technicalApproach, project.measurableResults,
      ...(project.contributions ?? []).map((item) => item.description),
      ...(project.achievements ?? []).map((item) => item.title),
    ].filter(Boolean).join(' ').toLowerCase();

    const skillHits = [...relevantSkills].filter((key) => key && projectTechKeys.has(key));
    // Text mentions count only when the phrase appears as a domain term.
    const domainHits = domainTokens.filter((token) => projectText.includes(token));

    // A project is relevant only if it actually evidences something requested.
    const relevant = skillHits.length > 0 || domainHits.length > 0;
    // Strength rewards overlap, capped at 1 for a well-covered project.
    const strength = Math.min(1, (skillHits.length * 0.6) + (domainHits.length * 0.4));

    return {
      id: project.id,
      name: project.name,
      relevance: strength,
      matchedSkills: skillHits.map((key) => displayNameFor(key)),
      matchedDomains: domainHits,
      relevant,
      status: project.status,
    };
  });

  const relevantProjects = scored
    .filter((project) => project.relevant)
    .sort((a, b) => b.relevance - a.relevance || String(a.name).localeCompare(String(b.name)));

  return {
    applicable: true,
    score: relevantProjects.length === 0 ? 0 : Math.min(1, relevantProjects.reduce((sum, project) => sum + project.relevance, 0) / Math.max(3, relevantProjects.length)),
    relevant: relevantProjects,
  };
}

// Experience relevance: technology overlap, domain overlap and research fit.
function scoreExperience(experience, requirements, domainTokens) {
  if (!experience || experience.length === 0) {
    return { applicable: false, score: 0, relevant: [] };
  }

  const requestedKeys = new Set([
    ...requirements.requiredSkills.map((skill) => canonicalSkillKey(skill.name)),
    ...requirements.preferredSkills.map((skill) => canonicalSkillKey(skill.name)),
  ]);

  const scored = experience.map((role) => {
    const techHits = (role.technologies ?? []).filter((tech) => requestedKeys.has(canonicalSkillKey(tech)));
    const text = [
      role.position, role.organization, role.description,
      ...(role.responsibilities ?? []),
      ...(role.achievements ?? []),
    ].filter(Boolean).join(' ').toLowerCase();
    const domainHits = domainTokens.filter((token) => text.includes(token));

    const isResearch = /\bresearch\b/i.test(`${role.position} ${role.organization} ${role.description ?? ''}`);
    const researchFit = requirements.experienceRequirements.researchExperience && isResearch ? 1 : 0;

    const relevant = techHits.length > 0 || domainHits.length > 0 || researchFit > 0;
    const strength = Math.min(1, (techHits.length * 0.4) + (domainHits.length * 0.3) + (researchFit * 0.3));

    return {
      id: role.id,
      position: role.position,
      organization: role.organization,
      relevance: strength,
      matchedTechnologies: techHits.map((tech) => displayNameFor(tech)),
      matchedDomains: domainHits,
      research: isResearch,
      relevant,
    };
  });

  const relevantExperience = scored.filter((role) => role.relevant).sort((a, b) => b.relevance - a.relevance);

  return {
    applicable: true,
    score: relevantExperience.length === 0 ? 0 : Math.min(1, relevantExperience.reduce((sum, role) => sum + role.relevance, 0) / Math.max(2, relevantExperience.length)),
    relevant: relevantExperience,
  };
}

const DEGREE_LEVELS = [
  { pattern: /ph\.?d|doctorate/i, rank: 4 },
  { pattern: /master|m\.?tech|m\.?sc/i, rank: 3 },
  { pattern: /bachelor|b\.?tech|b\.?e\.?|b\.?sc|undergraduate/i, rank: 2 },
  { pattern: /diploma/i, rank: 1 },
];

function degreeRank(text) {
  return DEGREE_LEVELS.find((entry) => entry.pattern.test(String(text ?? '')))?.rank ?? 0;
}

// Education alignment: degree level meets the requirement and the field matches.
function scoreEducation(education, requirements) {
  const requirementsList = requirements.educationRequirements ?? [];
  if (!education || education.length === 0) {
    // No education recorded is "not applicable", not a zero: an empty profile
    // field must not be punished as if the user failed the requirement.
    return { applicable: false, score: 0, evidence: [], reason: 'NO_EDUCATION_RECORDED' };
  }
  if (requirementsList.length === 0) {
    return { applicable: false, score: 0, evidence: [], reason: 'NO_EDUCATION_REQUIREMENT' };
  }

  const evidence = [];
  let best = 0;

  for (const requirement of requirementsList) {
    const requiredRank = degreeRank(requirement.degree) || 2;
    const requirementFields = (requirement.fields ?? []).map((field) => field.toLowerCase());

    for (const entry of education) {
      const userRank = Math.max(degreeRank(entry.degree), degreeRank(entry.gradeType ? '' : ''));
      const meetsDegree = userRank >= requiredRank;

      const userField = `${entry.fieldOfStudy ?? ''} ${entry.specialization ?? ''} ${entry.degree ?? ''}`.toLowerCase();
      const fieldMatch = requirementFields.length === 0
        ? (userField.length > 0 ? 0.8 : 0)
        : requirementFields.some((field) => userField.includes(field.split(' ')[0])) ? 1 : 0;

      const score = (meetsDegree ? 0.7 : 0.2) * (requirementFields.length === 0 ? 1 : Math.max(0.3, fieldMatch));
      if (score > best) {
        best = score;
        evidence.length = 0;
        evidence.push({
          educationId: entry.id,
          degree: entry.degree,
          fieldOfStudy: entry.fieldOfStudy,
          specialization: entry.specialization,
          institution: entry.institution,
          meetsDegree,
          fieldMatched: fieldMatch > 0,
        });
      }
    }
  }

  return { applicable: true, score: best, evidence };
}

// Preference alignment. Soft preferences nudge the score; they never disqualify.
function scorePreferences(preferences, job) {
  if (!preferences) {
    return { applicable: false, score: 0, alignment: [], reason: 'NO_PREFERENCES' };
  }

  const alignment = [];
  let earned = 0;
  let possible = 0;

  const check = (label, matches, detail) => {
    possible += 1;
    if (matches) earned += 1;
    alignment.push({ label, aligned: matches, detail });
  };

  if (preferences.workMode && preferences.workMode !== 'FLEXIBLE') {
    const same = job.workMode && preferences.workMode === job.workMode;
    const compatible = same || preferences.workMode === 'REMOTE' && job.workMode === 'HYBRID';
    check('Work mode', compatible, `${preferences.workMode} preference vs ${job.workMode ?? 'unknown'} role`);
  }

  if (preferences.engagementType && preferences.engagementType !== 'EITHER') {
    const jobType = job.employmentType;
    const matches = preferences.engagementType === jobType
      || (preferences.engagementType === 'INTERNSHIP' && jobType === 'INTERNSHIP');
    check('Job type', matches, `${preferences.engagementType} preference vs ${jobType ?? 'unknown'} role`);
  }

  if (preferences.preferredLocations?.length && job.location) {
    const locationText = job.location.toLowerCase();
    const matches = preferences.preferredLocations.some((location) => locationText.includes(location.toLowerCase()))
      // A remote role satisfies any location preference.
      || job.workMode === 'REMOTE';
    check('Location', matches, `${preferences.preferredLocations.join(', ')} vs ${job.location}`);
  }

  if (preferences.preferredTechnologies?.length) {
    const jobText = `${job.title ?? ''} ${job.department ?? ''} ${job.description ?? ''}`.toLowerCase();
    const hits = preferences.preferredTechnologies.filter((tech) => jobText.includes(tech.toLowerCase()));
    check('Preferred technologies', hits.length > 0, hits.length > 0 ? hits.join(', ') : 'None mentioned');
  }

  if (possible === 0) {
    return { applicable: false, score: 0, alignment, reason: 'NO_COMPARABLE_PREFERENCES' };
  }

  return { applicable: true, score: earned / possible, alignment };
}

// Confidence: how much information the score rests on. Purely deterministic.
export function computeConfidence({ job, requirements, profile, extractionConfidenceValue }) {
  const descriptionLength = String(job.description ?? '').length;
  const requiredSkillCount = requirements.requiredSkills.length;
  const profileSkills = profile.skills?.length ?? 0;
  const profileProjects = profile.projects?.length ?? 0;

  const high = CONFIDENCE_RULES.high;
  if (descriptionLength >= high.minJobDescriptionChars
    && requiredSkillCount >= high.minRequiredSkills
    && (extractionConfidenceValue ?? 0) >= high.minExtractionConfidence
    && profileSkills >= high.minProfileSkills
    && profileProjects >= high.minProfileProjects) {
    return 'HIGH';
  }

  const medium = CONFIDENCE_RULES.medium;
  if (descriptionLength >= medium.minJobDescriptionChars
    && requiredSkillCount >= medium.minRequiredSkills
    && profileSkills >= medium.minProfileSkills) {
    // A profile with only skills and no projects, experience or education
    // gives a thin basis for judging fit, so it cannot claim MEDIUM confidence
    // however good the description is.
    const hasSubstance = (profile.projects?.length ?? 0) > 0
      || (profile.experience?.length ?? 0) > 0
      || (profile.education?.length ?? 0) > 0;
    return hasSubstance ? 'MEDIUM' : 'LOW';
  }

  return 'LOW';
}

// The main entry point. Pure and synchronous: no I/O, no AI, no clock.
export function scoreJob({ job, requirements, profile, domainTokens = [], extractionConfidenceValue = 0 }) {
  const required = scoreSkills(requirements.requiredSkills, profile.evidenceIndex, 'REQUIRED', profile);
  const preferred = scoreSkills(requirements.preferredSkills, profile.evidenceIndex, 'PREFERRED', profile);
  const projects = scoreProjects(profile.projects, requirements, profile.evidenceIndex, domainTokens);
  const experience = scoreExperience(profile.experience, requirements, domainTokens);
  const education = scoreEducation(profile.education, requirements);
  const preferences = scorePreferences(profile.preferences, job);

  const components = {
    requiredSkills: { weight: COMPONENT_WEIGHTS.requiredSkills, ...required },
    preferredSkills: { weight: COMPONENT_WEIGHTS.preferredSkills, ...preferred },
    projects: { weight: COMPONENT_WEIGHTS.projects, ...projects },
    experience: { weight: COMPONENT_WEIGHTS.experience, ...experience },
    education: { weight: COMPONENT_WEIGHTS.education, ...education },
    preferences: { weight: COMPONENT_WEIGHTS.preferences, ...preferences },
  };

  const applicable = Object.entries(components).filter(([, component]) => component.applicable);

  // Every piece of user-side evidence for the requested skills is missing. In
  // that case a score of 0 would read as "you match poorly", when the truth is
  // "nothing in the profile addresses this job". That is insufficient data.
  const hasUserEvidence = required.matched.length > 0
    || preferred.matched.length > 0
    || (experience.relevant?.length ?? 0) > 0
    || (projects.relevant?.length ?? 0) > 0
    || (education.evidence?.length ?? 0) > 0;

  // A single component is enough to score when it is the required-skills
  // component and it has real evidence: that is the strongest signal available
  // and reporting 0 instead would be actively misleading. Anything weaker needs
  // at least MIN_MEANINGFUL_COMPONENTS so the number is not built on one metric.
  const dataSufficient = applicable.length >= 1
    && hasUserEvidence
    && (required.applicable || projects.applicable || experience.applicable)
    && (applicable.length >= MIN_MEANINGFUL_COMPONENTS || required.applicable);

  if (!dataSufficient) {
    return {
      dataSufficient: false,
      matchScore: null,
      matchBand: null,
      matchConfidence: 'LOW',
      scoreBreakdown: buildBreakdown(components, {}),
      matchedSkills: required.matched,
      notEvidencedSkills: required.notEvidenced,
      preferredNotEvidenced: preferred.notEvidenced,
      relevantProjects: projects.relevant ?? [],
      relevantExperience: experience.relevant ?? [],
      educationEvidence: education.evidence ?? [],
      preferenceAlignment: preferences.alignment ?? [],
    };
  }

  // Weighted mean over applicable components only: their weights are
  // redistributed in proportion, then scaled to 0..100.
  const totalApplicableWeight = applicable.reduce((sum, [, component]) => sum + component.weight, 0);
  const weighted = applicable.reduce((sum, [, component]) => sum + component.weight * component.score, 0);
  const normalized = weighted / totalApplicableWeight;

  // Clamp defensively; every input is bounded, so this should be a no-op.
  const matchScore = Math.max(0, Math.min(100, Math.round(normalized * 100)));

  return {
    dataSufficient: true,
    matchScore,
    matchBand: bandForScore(matchScore),
    matchConfidence: computeConfidence({
      job, requirements, profile, extractionConfidenceValue,
    }),
    scoreBreakdown: buildBreakdown(components, { totalApplicableWeight, weighted, normalized }),
    matchedSkills: required.matched,
    notEvidencedSkills: required.notEvidenced,
    preferredNotEvidenced: preferred.notEvidenced,
    relevantProjects: projects.relevant ?? [],
    relevantExperience: experience.relevant ?? [],
    educationEvidence: education.evidence ?? [],
    preferenceAlignment: preferences.alignment ?? [],
  };
}

function buildBreakdown(components, context) {
  return {
    components: Object.fromEntries(Object.entries(components).map(([name, component]) => [name, {
      weight: component.weight,
      applicable: component.applicable,
      score: component.applicable ? Math.round(component.score * 1000) / 1000 : null,
      reason: component.reason ?? null,
    }])),
    bands: MATCH_BANDS,
    ...(context.totalApplicableWeight !== undefined ? {
      totalApplicableWeight: Math.round(context.totalApplicableWeight * 1000) / 1000,
      weightedTotal: Math.round(context.weighted * 1000) / 1000,
      normalized: Math.round(context.normalized * 10000) / 10000,
    } : {}),
  };
}
