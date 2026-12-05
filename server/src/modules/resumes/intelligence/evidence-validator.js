import { NUMERIC_CLAIM_PATTERN } from '../resumes.validation.js';

// Evidence validation.
//
// Everything the model writes is checked against records the user actually
// owns. A passing JSON schema proves the shape is right; it proves nothing
// about whether the claim is true, so this layer is separate and mandatory.

// Collects every id in the user's profile into a set keyed by type, so an
// ownership check is a set lookup rather than a database round trip per claim.
export function buildOwnershipIndex(profile) {
  return {
    PROJECT: new Set((profile.projects ?? []).map((item) => item.id)),
    PROJECT_CONTRIBUTION: new Set((profile.projects ?? []).flatMap((project) => (project.contributions ?? []).map((c) => c.id))),
    PROJECT_ACHIEVEMENT: new Set((profile.projects ?? []).flatMap((project) => (project.achievements ?? []).map((a) => a.id))),
    EXPERIENCE: new Set((profile.experience ?? []).map((item) => item.id)),
    EDUCATION: new Set((profile.education ?? []).map((item) => item.id)),
    SKILL: new Set((profile.skills ?? []).map((item) => item.id)),
    CERTIFICATION: new Set((profile.certifications ?? []).map((item) => item.id)),
    PUBLICATION: new Set((profile.publications ?? []).map((item) => item.id)),
    ACHIEVEMENT: new Set((profile.achievements ?? []).map((item) => item.id)),
    USER_PROFILE: new Set(profile.profile?.id ? [profile.profile.id] : []),
  };
}

// All text the user's records actually contain, for numeric-claim checking.
export function buildOwnedTextCorpus(profile) {
  const parts = [
    profile.profile?.headline, profile.profile?.bio, profile.profile?.location,
    ...(profile.education ?? []).flatMap((entry) => [entry.degree, entry.fieldOfStudy, entry.specialization, entry.gradeValue, entry.description]),
    ...(profile.skills ?? []).flatMap((skill) => [skill.name, skill.description]),
    ...(profile.projects ?? []).flatMap((project) => [
      project.name, project.shortDescription, project.detailedDescription,
      project.problemStatement, project.technicalApproach, project.measurableResults,
      ...(project.technologies ?? []).map((tech) => tech.name),
      ...(project.contributions ?? []).map((item) => item.description),
      ...(project.achievements ?? []).flatMap((item) => [item.title, item.description]),
    ]),
    ...(profile.experience ?? []).flatMap((role) => [
      role.position, role.organization, role.description,
      ...(role.responsibilities ?? []),
      ...(role.achievements ?? []),
      ...(role.technologies ?? []),
    ]),
    ...(profile.certifications ?? []).map((cert) => `${cert.name} ${cert.issuingOrganization ?? ''}`),
    ...(profile.publications ?? []).flatMap((pub) => [pub.title, pub.abstract, pub.venue]),
    ...(profile.achievements ?? []).flatMap((item) => [item.title, item.description, item.issuingOrganization]),
  ].filter(Boolean);

  return parts.join(' ').toLowerCase();
}

// True when the claim's source references exist and belong to the user.
export function referencesOwned(references = [], ownership) {
  if (!references || references.length === 0) return false;
  return references.every((reference) => ownership[reference.sourceType]?.has(reference.sourceId));
}

// Extracts numeric claims (percentages, magnitudes, figures) from text.
export function extractNumericClaims(text) {
  return [...String(text ?? '').matchAll(NUMERIC_CLAIM_PATTERN)].map((match) => match[0].trim());
}

// Each numeric figure must appear in the user's own records. This is what stops
// "improved accuracy by 12%" appearing when no record says so.
export function numbersAreSupported(text, corpus) {
  const claims = extractNumericClaims(text);
  if (claims.length === 0) return { supported: true, unsupported: [] };

  const unsupported = claims.filter((claim) => {
    const normalized = claim.toLowerCase().replace(/\s+/g, '');
    const corpusCompact = corpus.replace(/\s+/g, '');
    return !corpusCompact.includes(normalized);
  });

  return { supported: unsupported.length === 0, unsupported };
}

// Organisation names in a claim must exist in the corpus. Only explicit
// employer/institution phrasing is checked ("at X", "interned at X"), because
// "with PyTorch" names a technology, not an employer, and would be a false
// positive that discards a legitimate bullet.
export function organisationsAreSupported(text, corpus) {
  const matches = [...String(text ?? '').matchAll(
    /\b(?:at|interned at|worked at|joined|at the)\s+([A-Z][\w&.-]*(?:\s+[A-Z][\w&.-]*){0,3})/g,
  )]
    .map((match) => match[1].replace(/[.,;:!?]+$/, '').trim())
    .filter(Boolean);

  const unsupported = matches.filter((name) => !corpus.includes(name.toLowerCase()));
  return { supported: unsupported.length === 0, unsupported };
}

// Validates a full generated content object against the user's records.
// Returns the content with unsupported bullets removed, plus a report.
export function validateGeneratedContent(generated, { profile, ownership, corpus }) {
  const issues = [];
  const rejected = [];

  // --- project bullets ---------------------------------------------------
  const ownedProjectIds = ownership.PROJECT;
  const validatedProjects = [];
  for (const entry of generated.projectBullets ?? []) {
    if (!ownedProjectIds.has(entry.projectId)) {
      // A project id the user does not own is discarded outright.
      issues.push({ type: 'UNOWNED_PROJECT', projectId: entry.projectId });
      continue;
    }

    const project = (profile.projects ?? []).find((item) => item.id === entry.projectId);
    const projectText = [project?.shortDescription, project?.detailedDescription, project?.problemStatement, project?.technicalApproach, project?.measurableResults]
      .filter(Boolean).join(' ').toLowerCase();

    const kept = [];
    for (const bullet of entry.bullets ?? []) {
      const numeric = numbersAreSupported(bullet, corpus);
      if (!numeric.supported) {
        issues.push({ type: 'UNSUPPORTED_NUMBER', value: numeric.unsupported, bullet });
        rejected.push(bullet);
        continue;
      }
      const orgs = organisationsAreSupported(bullet, corpus);
      if (!orgs.supported) {
        issues.push({ type: 'UNSUPPORTED_ORGANISATION', value: orgs.unsupported, bullet });
        rejected.push(bullet);
        continue;
      }
      kept.push({ content: bullet, sourceReferences: [{ sourceType: 'PROJECT', sourceId: project.id }] });
    }

    if (kept.length > 0) validatedProjects.push({ projectId: entry.projectId, bullets: kept });
    void projectText;
  }

  // --- experience bullets -------------------------------------------------
  const validatedExperience = [];
  for (const entry of generated.experienceBullets ?? []) {
    if (!ownership.EXPERIENCE.has(entry.experienceId)) {
      issues.push({ type: 'UNOWNED_EXPERIENCE', experienceId: entry.experienceId });
      continue;
    }
    const kept = [];
    for (const bullet of entry.bullets ?? []) {
      const numeric = numbersAreSupported(bullet, corpus);
      if (!numeric.supported) {
        issues.push({ type: 'UNSUPPORTED_NUMBER', value: numeric.unsupported, bullet });
        rejected.push(bullet);
        continue;
      }
      kept.push({ content: bullet, sourceReferences: [{ sourceType: 'EXPERIENCE', sourceId: entry.experienceId }] });
    }
    if (kept.length > 0) validatedExperience.push({ experienceId: entry.experienceId, bullets: kept });
  }

  // --- summary ------------------------------------------------------------
  const summaryNumeric = numbersAreSupported(generated.professionalSummary ?? '', corpus);
  if (!summaryNumeric.supported) {
    issues.push({ type: 'UNSUPPORTED_NUMBER_IN_SUMMARY', value: summaryNumeric.unsupported });
  }

  // --- skills -------------------------------------------------------------
  // Only skills the user declared are kept; a job keyword is never added.
  const ownedSkillNames = new Set((profile.skills ?? []).map((skill) => skill.name.toLowerCase()));
  const validatedSkills = (generated.skillCategories ?? []).map((group) => ({
    category: group.category,
    items: (group.items ?? []).filter((item) => ownedSkillNames.has(String(item).toLowerCase())),
  })).filter((group) => group.items.length > 0);

  const droppedSkills = (generated.skillCategories ?? [])
    .flatMap((group) => group.items ?? [])
    .filter((item) => !ownedSkillNames.has(String(item).toLowerCase()));
  if (droppedSkills.length > 0) {
    issues.push({ type: 'UNOWNED_SKILL', value: droppedSkills });
  }

  return {
    summary: summaryNumeric.supported ? generated.professionalSummary : null,
    projects: validatedProjects,
    experience: validatedExperience,
    skills: validatedSkills,
    issues,
    rejected,
    // Everything the user must look at before approving.
    needsReview: issues.length > 0,
  };
}
