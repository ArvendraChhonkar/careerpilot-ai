import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreJob, computeConfidence } from '../../src/modules/matching/scoring/scoring.service.js';
import {
  ALGORITHM_VERSION,
  COMPONENT_WEIGHTS,
  bandForScore,
  MATCH_BANDS,
} from '../../src/modules/matching/scoring/scoring.config.js';
import { createEligibilityEvaluator } from '../../src/modules/matching/scoring/eligibility.service.js';
import { buildEvidenceIndex } from '../../src/modules/matching/skills/skill-matcher.js';

function profile(overrides = {}) {
  const base = {
    skills: [
      { id: 's1', name: 'Python' },
      { id: 's2', name: 'PyTorch' },
      { id: 's3', name: 'Docker' },
    ],
    projects: [{
      id: 'p1', name: 'MedicalPatchNet', status: 'COMPLETED',
      technologies: [{ name: 'PyTorch' }, { name: 'Python' }],
      contributions: [{ description: 'Built a CNN for medical imaging' }],
      achievements: [], shortDescription: 'Medical image classification',
    }],
    experience: [{
      id: 'e1', position: 'Research Intern', organization: 'AIIMS',
      technologies: ['Python'], responsibilities: ['Trained CNN models'], achievements: [],
      description: 'Research on medical imaging',
    }],
    education: [{ id: 'ed1', institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Mathematics and Computing', gradeType: 'CGPA' }],
    preferences: { workMode: 'REMOTE', engagementType: 'INTERNSHIP', preferredLocations: ['India'], preferredTechnologies: ['PyTorch'] },
    ...overrides,
  };
  return { ...base, evidenceIndex: buildEvidenceIndex(base) };
}

function requirements(overrides = {}) {
  return {
    requiredSkills: [{ name: 'Python', importance: 'REQUIRED' }, { name: 'PyTorch', importance: 'REQUIRED' }],
    preferredSkills: [{ name: 'Docker', importance: 'PREFERRED' }],
    educationRequirements: [{ degree: "Bachelor's", fields: ['Computer Science', 'Mathematics'], importance: 'REQUIRED' }],
    experienceRequirements: { minimumYears: null, researchExperience: true, internshipExperience: false },
    domainRequirements: ['Medical Imaging'],
    workMode: 'REMOTE',
    employmentType: 'INTERNSHIP',
    insufficientDescription: false,
    ...overrides,
  };
}

const job = {
  id: 'j1', title: 'CV Research Intern', location: 'Remote', workMode: 'REMOTE',
  employmentType: 'INTERNSHIP', description: 'x'.repeat(800),
};

// --- weights and constants ----------------------------------------------

test('component weights sum to exactly 1', () => {
  const sum = Object.values(COMPONENT_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.equal(Math.round(sum * 100) / 100, 1);
});

test('the algorithm is versioned', () => {
  assert.match(ALGORITHM_VERSION, /^v\d+$/);
});

test('bands cover the whole 0..100 range in order', () => {
  assert.equal(bandForScore(95), 'EXCELLENT');
  assert.equal(bandForScore(85), 'EXCELLENT');
  assert.equal(bandForScore(84), 'STRONG');
  assert.equal(bandForScore(70), 'STRONG');
  assert.equal(bandForScore(50), 'MODERATE');
  assert.equal(bandForScore(30), 'WEAK');
  assert.equal(bandForScore(0), 'UNSUITABLE');
  // Monotonic
  for (let i = 1; i < MATCH_BANDS.length; i += 1) {
    assert.ok(MATCH_BANDS[i - 1].min > MATCH_BANDS[i].min);
  }
});

// --- component maths ----------------------------------------------------

test('full skill coverage scores 100 on that component', () => {
  const result = scoreJob({ job, requirements: requirements({ preferredSkills: [], educationRequirements: [] }), profile: profile() });
  assert.equal(result.scoreBreakdown.components.requiredSkills.score, 1);
});

test('half coverage scores exactly 0.5', () => {
  const p = profile({ skills: [{ id: 's1', name: 'Python' }], projects: [], experience: [] });
  // PyTorch is only in the project, which this profile no longer has.
  const result = scoreJob({ job, requirements: requirements({ preferredSkills: [], educationRequirements: [] }), profile: p });
  assert.equal(result.scoreBreakdown.components.requiredSkills.score, 0.5);
});

test('a not-evidenced skill lowers the mean by its share', () => {
  const p = profile({ skills: [{ id: 's1', name: 'Python' }], projects: [], experience: [] });
  const result = scoreJob({
    job,
    requirements: requirements({ requiredSkills: [{ name: 'Python' }, { name: 'Rust' }, { name: 'Go' }, { name: 'Java' }], preferredSkills: [], educationRequirements: [] }),
    profile: p,
  });
  assert.equal(result.scoreBreakdown.components.requiredSkills.score, 0.25);
  assert.equal(result.notEvidencedSkills.length, 3);
});

test('project and experience components are capped at 1', () => {
  const p = profile({
    projects: Array.from({ length: 10 }, (_, index) => ({
      id: `p${index}`, name: `Project ${index}`, status: 'COMPLETED',
      technologies: [{ name: 'Python' }, { name: 'PyTorch' }],
      contributions: [], achievements: [], shortDescription: 'medical imaging',
    })),
  });
  const result = scoreJob({ job, requirements: requirements(), profile: p });
  const projects = result.scoreBreakdown.components.projects;
  assert.ok(projects.score <= 1, 'project score is bounded');
  assert.ok(projects.score >= 0);
});

test('a project with no overlap is not credited', () => {
  const p = profile({
    projects: [{ id: 'x1', name: 'Billing', status: 'COMPLETED', technologies: [{ name: 'PHP' }], contributions: [], achievements: [], shortDescription: 'Invoice generation' }],
    skills: [{ id: 's1', name: 'Python' }],
    experience: [],
  });
  const result = scoreJob({ job, requirements: requirements({ preferredSkills: [], educationRequirements: [] }), profile: p });
  assert.equal(result.relevantProjects.length, 0, 'an unrelated keyword must not create relevance');
});

// --- weight redistribution ----------------------------------------------

test('N/A components have their weight redistributed, not counted as zero', () => {
  // No preferred skills and no education requirement -> those components are N/A.
  const result = scoreJob({
    job,
    requirements: requirements({ preferredSkills: [], educationRequirements: [] }),
    profile: profile(),
  });

  const components = result.scoreBreakdown.components;
  assert.equal(components.preferredSkills.applicable, false);
  assert.equal(components.education.applicable, false);

  const expectedWeight = COMPONENT_WEIGHTS.requiredSkills + COMPONENT_WEIGHTS.projects
    + COMPONENT_WEIGHTS.experience + COMPONENT_WEIGHTS.preferences;
  assert.equal(result.scoreBreakdown.totalApplicableWeight, Math.round(expectedWeight * 1000) / 1000);

  // The score must not be depressed merely because a component was inapplicable.
  assert.ok(result.matchScore > 0);
});

test('an all-applicable profile uses the full weight of 1', () => {
  const result = scoreJob({ job, requirements: requirements(), profile: profile() });
  assert.equal(result.scoreBreakdown.totalApplicableWeight, 1);
});

// --- determinism and bounds ---------------------------------------------

test('identical inputs produce identical scores', () => {
  const run = () => scoreJob({ job, requirements: requirements(), profile: profile() });
  const first = run();
  const second = run();
  assert.equal(first.matchScore, second.matchScore);
  assert.deepEqual(first.scoreBreakdown, second.scoreBreakdown);
});

test('input ordering does not change the score', () => {
  const forward = profile();
  const reversed = profile({
    skills: [...profile().skills].reverse(),
    projects: [...profile().projects].reverse(),
    experience: [...profile().experience].reverse(),
  });
  const a = scoreJob({ job, requirements: requirements(), profile: forward });
  const b = scoreJob({ job, requirements: requirements(), profile: reversed });
  assert.equal(a.matchScore, b.matchScore);
});

test('the score is always an integer within 0..100', () => {
  for (const p of [profile(), profile({ skills: [], projects: [], experience: [], education: [], preferences: null })]) {
    const result = scoreJob({ job, requirements: requirements(), profile: p });
    if (result.matchScore !== null) {
      assert.equal(Number.isInteger(result.matchScore), true);
      assert.ok(result.matchScore >= 0 && result.matchScore <= 100);
    }
  }
});

// --- insufficient data --------------------------------------------------

test('an empty profile with no evidence returns insufficient data, not a fake score', () => {
  const empty = {
    skills: [], projects: [], experience: [], education: [], publications: [], certifications: [],
    githubRepositories: [], preferences: null, knownSkillNames: [],
    evidenceIndex: buildEvidenceIndex({ skills: [], projects: [], experience: [] }),
  };
  const result = scoreJob({ job, requirements: requirements({ domainRequirements: [] }), profile: empty });
  assert.equal(result.dataSufficient, false);
  assert.equal(result.matchScore, null);
  assert.equal(result.matchBand, null);
  assert.equal(result.matchedSkills.length, 0);
});

test('a job with no requirements returns insufficient data', () => {
  const result = scoreJob({ job, requirements: requirements({ requiredSkills: [], preferredSkills: [], domainRequirements: [] }), profile: profile() });
  // Projects and experience still apply, so this IS scoreable; but with a job
  // that specifies nothing at all and a bare profile there is nothing to score.
  const bare = { skills: [], projects: [], experience: [], education: [], preferences: null, knownSkillNames: [], evidenceIndex: new Map() };
  const none = scoreJob({ job, requirements: requirements({ requiredSkills: [], preferredSkills: [], educationRequirements: [], domainRequirements: [] }), profile: bare });
  assert.equal(none.dataSufficient, false);
  assert.equal(result.dataSufficient, true, 'projects and experience make it scoreable');
});

// --- confidence ---------------------------------------------------------

test('confidence is HIGH only with a rich description and profile', () => {
  // HIGH requires >=4 required skills, a long description, extraction
  // confidence >=60, >=5 profile skills and >=1 project.
  const fiveSkills = Array.from({ length: 5 }, (_, index) => ({ name: `Skill${index}` }));
  // profile() supplies 3 skills; HIGH also needs >=5, so add two more.
  const richProfile = profile({
    skills: [...profile().skills, { id: 's4', name: 'Rust' }, { id: 's5', name: 'Go' }],
  });
  const value = computeConfidence({
    job: { description: 'x'.repeat(900) },
    requirements: requirements({ requiredSkills: fiveSkills }),
    profile: richProfile,
    extractionConfidenceValue: 80,
  });
  assert.equal(value, 'HIGH');

  // Same profile, but the job lists too few requirements to be sure.
  const thinJob = computeConfidence({
    job: { description: 'x'.repeat(900) },
    requirements: requirements(),
    profile: profile(),
    extractionConfidenceValue: 80,
  });
  assert.equal(thinJob, 'MEDIUM');
});

test('confidence drops to LOW with a thin description', () => {
  const value = computeConfidence({
    job: { description: 'short' },
    requirements: requirements({ requiredSkills: [{ name: 'Python' }] }),
    profile: profile(),
    extractionConfidenceValue: 20,
  });
  assert.equal(value, 'LOW');
});

test('confidence reflects information quality, not the computed score', () => {
  const richRequirements = requirements({ requiredSkills: Array.from({ length: 5 }, (_, index) => ({ name: `Skill${index}` })) });
  const richJob = { description: 'x'.repeat(900) };

  // A well-populated profile: HIGH.
  const richProfile = profile({
    skills: [...profile().skills, { id: 's4', name: 'Rust' }, { id: 's5', name: 'Go' }],
  });
  const rich = computeConfidence({ job: richJob, requirements: richRequirements, profile: richProfile, extractionConfidenceValue: 80 });
  assert.equal(rich, 'HIGH');

  // The same job description against an empty profile: the score would be 0, and
  // confidence correctly drops because there is no evidence to judge against.
  const sparse = computeConfidence({
    job: richJob,
    requirements: richRequirements,
    profile: { skills: [], projects: [] },
    extractionConfidenceValue: 80,
  });
  assert.notEqual(sparse, 'HIGH', 'a sparse profile lowers confidence');
});

// --- eligibility --------------------------------------------------------

test('eligibility distinguishes the four states', () => {
  const e = createEligibilityEvaluator();
  const req = (o = {}) => requirements({ educationRequirements: [], experienceRequirements: {}, ...o });
  const noProfile = { education: [], experience: [], publications: [], preferences: null };

  assert.equal(e.evaluate({ job, requirements: req(), profile: noProfile }).status, 'UNKNOWN');
  assert.equal(e.evaluate({
    job,
    requirements: req({ educationRequirements: [{ degree: "Bachelor's", fields: [], importance: 'REQUIRED' }] }),
    profile: { ...noProfile, education: [{ degree: 'B.Tech' }] },
  }).status, 'ELIGIBLE');
  assert.equal(e.evaluate({
    job,
    requirements: req({ educationRequirements: [{ degree: "Master's", fields: [], importance: 'REQUIRED' }] }),
    profile: { ...noProfile, education: [{ degree: 'B.Tech' }] },
  }).status, 'NOT_ELIGIBLE');
  assert.equal(e.evaluate({
    job: { ...job, employmentType: 'FULL_TIME' },
    requirements: req(),
    profile: { ...noProfile, preferences: { engagementType: 'INTERNSHIP' } },
  }).status, 'POTENTIAL_ISSUE');
});

test('missing education is UNKNOWN, never NOT_ELIGIBLE', () => {
  const e = createEligibilityEvaluator();
  const result = e.evaluate({
    job,
    requirements: requirements({ educationRequirements: [{ degree: "Bachelor's", fields: [], importance: 'REQUIRED' }] }),
    profile: { education: [], experience: [], publications: [], preferences: null },
  });
  assert.equal(result.status, 'UNKNOWN');
  assert.match(result.checks[0].detail, /no education records/i);
});

test('every eligibility determination carries evidence', () => {
  const e = createEligibilityEvaluator();
  const result = e.evaluate({
    job,
    requirements: requirements({ educationRequirements: [{ degree: "Bachelor's", fields: ['Computer Science'], importance: 'REQUIRED' }] }),
    profile: { education: [{ degree: 'B.Tech' }], experience: [], publications: [], preferences: null },
  });
  for (const check of result.checks) {
    assert.ok(check.requirement, 'names the requirement');
    assert.ok(check.detail, 'explains the determination');
    assert.ok(check.outcome, 'records the outcome');
  }
});

// --- single-component scoring -------------------------------------------

test('a single well-evidenced component scores instead of reporting zero', () => {
  // A user with skills but no projects, experience, education or preferences:
  // only the required-skills component is applicable.
  const skillsOnly = {
    skills: [{ id: 's1', name: 'Python' }, { id: 's2', name: 'PyTorch' }],
    projects: [], experience: [], education: [], preferences: null,
    knownSkillNames: ['Python', 'PyTorch'],
    evidenceIndex: buildEvidenceIndex({
      skills: [{ id: 's1', name: 'Python' }, { id: 's2', name: 'PyTorch' }],
      projects: [], experience: [],
    }),
  };
  const result = scoreJob({
    job,
    requirements: requirements({ preferredSkills: [], educationRequirements: [], domainRequirements: [] }),
    profile: skillsOnly,
  });

  assert.equal(result.dataSufficient, true, 'skills alone are enough to score');
  assert.equal(result.matchScore, 100, 'both required skills are fully evidenced');
  assert.equal(result.matchConfidence, 'LOW', 'confidence reflects the thin profile');
});
