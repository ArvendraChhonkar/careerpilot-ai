// Deterministic, transparent scoring. Each section contributes a fixed weight
// and is only ever "complete" or "incomplete"; there is no LLM involved.
// The weights below sum to 100 so the percentage is directly interpretable.
export const COMPLETION_SECTIONS = Object.freeze([
  { key: 'personalInformation', label: 'Personal Information', weight: 20 },
  { key: 'education', label: 'Education', weight: 10 },
  { key: 'skills', label: 'Skills', weight: 15 },
  { key: 'projects', label: 'Projects', weight: 20 },
  { key: 'experience', label: 'Experience', weight: 15 },
  { key: 'careerPreferences', label: 'Career Preferences', weight: 10 },
  { key: 'resume', label: 'Resume', weight: 10 },
]);

// Each predicate receives the counts gathered for one user. Rules are inline so
// the UI can explain exactly why a section is incomplete.
const RULES = Object.freeze({
  personalInformation: (s) => Boolean(s.hasProfile) && Boolean(s.headline) && Boolean(s.location),
  education: (s) => s.educationCount >= 1,
  skills: (s) => s.skillCount >= 3,
  projects: (s) => s.projectCount >= 1,
  experience: (s) => s.experienceCount >= 1,
  careerPreferences: (s) => Boolean(s.hasPreferences) && s.desiredRoleCount >= 1 && s.preferredTechnologyCount >= 1,
  resume: (s) => s.resumeDocumentCount >= 1,
});

export function computeProfileCompletion(snapshot) {
  const sections = COMPLETION_SECTIONS.map(({ key, label, weight }) => ({
    key,
    label,
    weight,
    complete: Boolean(RULES[key](snapshot)),
  }));

  const earned = sections.filter((section) => section.complete).reduce((sum, section) => sum + section.weight, 0);
  const total = COMPLETION_SECTIONS.reduce((sum, section) => sum + section.weight, 0);

  return {
    percentage: Math.round((earned / total) * 100),
    sections,
    completedSections: sections.filter((section) => section.complete).length,
    totalSections: sections.length,
  };
}
