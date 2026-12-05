// Eligibility is evaluated separately from the match score. A low score means
// "not a strong fit"; it does not mean "not eligible". Only explicit job facts
// can produce NOT_ELIGIBLE, and anything unknown stays UNKNOWN rather than
// being guessed.
//
// Personal attributes that are never inferred: visa status, work authorisation,
// citizenship, age, gender, disability, or graduation year beyond what the user
// recorded.

const CERTAINTY = Object.freeze({
  // The job states a hard requirement and the profile provably contradicts it.
  EXCLUDES: 'EXCLUDES',
  // The job states a requirement the profile does not address.
  UNKNOWN: 'UNKNOWN',
  // The job states a requirement the profile satisfies.
  SATISFIES: 'SATISFIES',
  // A soft preference differs; this never disqualifies.
  SOFT_MISMATCH: 'SOFT_MISMATCH',
});

const DEGREE_RANKS = [
  [/ph\.?d|doctorate/i, 4],
  [/master|m\.?tech|m\.?sc/i, 3],
  [/bachelor|b\.?tech|b\.?e\.?|b\.?sc|undergraduate/i, 2],
  [/diploma/i, 1],
];

function rankOfDegree(text) {
  for (const [pattern, rank] of DEGREE_RANKS) if (pattern.test(String(text ?? ''))) return rank;
  return 0;
}

export function createEligibilityEvaluator() {
  return Object.freeze({
    // Returns { status, checks: [...] }. `checks` always explains itself, with
    // the evidence field naming what in the profile (or job) decided it.
    evaluate({ job, requirements, profile }) {
      const checks = [];

      // --- education ----------------------------------------------------
      const educationRequirements = requirements.educationRequirements ?? [];
      if (educationRequirements.length > 0) {
        const highest = Math.max(0, ...(profile.education ?? []).map((entry) => rankOfDegree(`${entry.degree} ${entry.specialization ?? ''}`)));

        if ((profile.education ?? []).length === 0) {
          // No education recorded is missing information, not a failure.
          checks.push({
            requirement: 'Education',
            outcome: CERTAINTY.UNKNOWN,
            detail: 'The job lists an education requirement; your profile has no education records.',
            importance: 'REQUIRED',
          });
        } else {
          const required = educationRequirements.filter((entry) => entry.importance === 'REQUIRED');
          const target = required.length > 0 ? required : educationRequirements;
          const requiredRank = Math.max(0, ...target.map((entry) => rankOfDegree(entry.degree)));

          if (requiredRank > 0 && highest >= requiredRank) {
            checks.push({
              requirement: 'Education',
              outcome: CERTAINTY.SATISFIES,
              detail: `Your recorded degree meets the stated level.`,
              importance: required.length > 0 ? 'REQUIRED' : 'PREFERRED',
            });
          } else if (requiredRank > 0 && highest === 0) {
            checks.push({
              requirement: 'Education',
              outcome: CERTAINTY.UNKNOWN,
              detail: 'The job states a degree level; your recorded degree could not be compared.',
              importance: 'REQUIRED',
            });
          } else if (requiredRank > 0) {
            // Demonstrably below the stated level.
            checks.push({
              requirement: 'Education',
              outcome: CERTAINTY.EXCLUDES,
              detail: 'The job requires a higher degree level than your profile records.',
              importance: 'REQUIRED',
            });
          }
        }
      }

      // --- explicit years of experience ---------------------------------
      const minimumYears = requirements.experienceRequirements?.minimumYears ?? null;
      if (minimumYears !== null) {
        const stated = (profile.experience ?? []).filter((role) => typeof role.startDate !== 'undefined');
        if (stated.length === 0) {
          checks.push({
            requirement: 'Years of experience',
            outcome: CERTAINTY.UNKNOWN,
            detail: `The job asks for ${minimumYears}+ years; your profile has no dated experience.`,
            importance: 'REQUIRED',
          });
        } else {
          // Only add up ranges that are actually known; never extrapolate.
          const totalMonths = stated.reduce((sum, role) => {
            if (!role.startDate) return sum;
            const end = role.endDate ? new Date(role.endDate) : new Date();
            const start = new Date(role.startDate);
            const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
            return sum + Math.max(0, months);
          }, 0);
          const years = Math.floor(totalMonths / 12);
          checks.push({
            requirement: 'Years of experience',
            outcome: years >= minimumYears ? CERTAINTY.SATISFIES : CERTAINTY.UNKNOWN,
            detail: `Your dated experience totals about ${years} year(s); the job asks for ${minimumYears}+.`,
            importance: 'REQUIRED',
          });
        }
      }

      // --- research requirement -----------------------------------------
      if (requirements.experienceRequirements?.researchExperience) {
        const hasResearch = (profile.experience ?? []).some((role) => /\bresearch\b/i.test(`${role.position} ${role.organization} ${role.description ?? ''}`))
          || (profile.publications ?? []).length > 0;
        checks.push({
          requirement: 'Research experience',
          outcome: hasResearch ? CERTAINTY.SATISFIES : CERTAINTY.UNKNOWN,
          detail: hasResearch
            ? 'Your profile records research work or publications.'
            : 'The job prefers research experience; none is recorded in your profile.',
          importance: 'PREFERRED',
        });
      }

      // --- employment type as a soft signal ------------------------------
      if (job.employmentType && job.employmentType !== 'UNKNOWN' && profile.preferences?.engagementType
        && profile.preferences.engagementType !== 'EITHER'
        && profile.preferences.engagementType !== job.employmentType) {
        checks.push({
          requirement: 'Employment type preference',
          outcome: CERTAINTY.SOFT_MISMATCH,
          detail: `You prefer ${profile.preferences.engagementType}; this role is ${job.employmentType}.`,
          importance: 'PREFERRED',
        });
      }

      // --- aggregate ----------------------------------------------------
      const hardExclusion = checks.some((check) => check.outcome === CERTAINTY.EXCLUDES && check.importance === 'REQUIRED');
      const unknowns = checks.filter((check) => check.outcome === CERTAINTY.UNKNOWN);
      const softMismatch = checks.some((check) => check.outcome === CERTAINTY.SOFT_MISMATCH);

      let status;
      if (hardExclusion) status = 'NOT_ELIGIBLE';
      else if (unknowns.length > 0) status = 'UNKNOWN';
      else if (softMismatch) status = 'POTENTIAL_ISSUE';
      else status = checks.length === 0 ? 'UNKNOWN' : 'ELIGIBLE';

      return { status, checks };
    },
  });
}

export { CERTAINTY };
