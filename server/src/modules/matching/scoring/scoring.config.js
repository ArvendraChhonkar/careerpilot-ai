// Scoring configuration. Weights live here and nowhere else, so a change is a
// single, reviewable, versioned edit.
//
// Bumping ALGORITHM_VERSION invalidates the meaning of stored scores: the
// version is written onto every JobMatch so old results are never compared to
// new ones as if they were computed the same way.
export const ALGORITHM_VERSION = 'v1';

export const COMPONENT_WEIGHTS = Object.freeze({
  requiredSkills: 0.35,
  preferredSkills: 0.10,
  projects: 0.20,
  experience: 0.15,
  education: 0.10,
  preferences: 0.10,
});

// A component is only scored when it can be evaluated. Weight is redistributed
// across the rest rather than being silently counted as zero.
export const MIN_MEANINGFUL_COMPONENTS = 2;

// Match bands derived from the score, for display only.
export const MATCH_BANDS = Object.freeze([
  { min: 85, band: 'EXCELLENT' },
  { min: 70, band: 'STRONG' },
  { min: 50, band: 'MODERATE' },
  { min: 30, band: 'WEAK' },
  { min: 0, band: 'UNSUITABLE' },
]);

export function bandForScore(score) {
  return MATCH_BANDS.find((entry) => score >= entry.min)?.band ?? 'UNSUITABLE';
}

// Confidence thresholds. Confidence describes how much information the score
// rests on, never how good the match is.
export const CONFIDENCE_RULES = Object.freeze({
  high: {
    minJobDescriptionChars: 600,
    minRequiredSkills: 4,
    minExtractionConfidence: 60,
    minProfileSkills: 5,
    minProfileProjects: 1,
  },
  medium: {
    minJobDescriptionChars: 250,
    minRequiredSkills: 2,
    minProfileSkills: 2,
  },
});
