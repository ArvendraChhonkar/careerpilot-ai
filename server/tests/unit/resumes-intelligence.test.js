import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProjectSelector, selectSkills, scoreProject } from '../../src/modules/resumes/intelligence/project-selector.js';
import {
  buildOwnershipIndex,
  buildOwnedTextCorpus,
  validateGeneratedContent,
  numbersAreSupported,
  organisationsAreSupported,
  referencesOwned,
} from '../../src/modules/resumes/intelligence/evidence-validator.js';
import { assembleResumeContent } from '../../src/modules/resumes/intelligence/resume-content.service.js';
import { buildModelContext } from '../../src/modules/resumes/intelligence/model-context.js';
import { runQualityChecks } from '../../src/modules/resumes/intelligence/resume-quality.js';

const PROJECTS = [
  { id: 'p-vc', name: 'VCPlayer', status: 'COMPLETED', technologies: [{ name: 'C++' }, { name: 'FFmpeg' }], contributions: [], achievements: [], shortDescription: 'Video player' },
  { id: 'p-med', name: 'MedicalPatchNet', status: 'COMPLETED', technologies: [{ name: 'PyTorch' }, { name: 'Python' }], contributions: [{ id: 'c1', description: 'Medical imaging classification on CheXpert' }], achievements: [] },
  { id: 'p-can', name: 'Cancer Type Prediction', status: 'COMPLETED', technologies: [{ name: 'TensorFlow' }, { name: 'CNN' }], contributions: [{ id: 'c2', description: 'CNN classifier for cancer types' }], achievements: [] },
  { id: 'p-sma', name: 'SMA', status: 'COMPLETED', technologies: [{ name: 'C' }], contributions: [{ id: 'c3', description: 'Memory allocator' }], achievements: [] },
  { id: 'p-chat', name: 'Chat Application', status: 'COMPLETED', technologies: [{ name: 'Python' }, { name: 'PyQt5' }], contributions: [{ id: 'c4', description: 'Sockets UI' }], achievements: [] },
];

const REQUIREMENTS = {
  requiredSkills: [{ name: 'Python' }, { name: 'PyTorch' }, { name: 'Computer Vision' }],
  preferredSkills: [{ name: 'Docker' }],
};
const DOMAIN_TERMS = ['medical imaging', 'computer vision'];

// --- project selection ---------------------------------------------------

test('the two medical projects outrank unrelated ones, per the spec example', () => {
  const selected = createProjectSelector().select({ projects: PROJECTS, requirements: REQUIREMENTS, domainTerms: DOMAIN_TERMS, options: { maxProjects: 2 } });
  const names = selected.map((entry) => PROJECTS.find((project) => project.id === entry.projectId).name);
  assert.deepEqual(names, ['MedicalPatchNet', 'Cancer Type Prediction']);
});

test('the project limit is respected', () => {
  const selected = createProjectSelector().select({ projects: PROJECTS, requirements: REQUIREMENTS, domainTerms: DOMAIN_TERMS, options: { maxProjects: 1 } });
  assert.equal(selected.length, 1);
});

test('a pinned project is always included and first', () => {
  const selected = createProjectSelector().select({
    projects: PROJECTS,
    requirements: REQUIREMENTS,
    domainTerms: DOMAIN_TERMS,
    options: { maxProjects: 1, pinnedProjectIds: ['p-vc'] },
  });
  assert.equal(selected[0].projectId, 'p-vc');
  assert.equal(selected[0].pinned, true);
});

test('an excluded project is never selected', () => {
  const selected = createProjectSelector().select({
    projects: PROJECTS,
    requirements: REQUIREMENTS,
    domainTerms: DOMAIN_TERMS,
    options: { maxProjects: 5, excludedProjectIds: ['p-med'] },
  });
  assert.equal(selected.some((entry) => entry.projectId === 'p-med'), false);
});

test('a project with no relevant signal scores zero', () => {
  const unrelated = { id: 'x', name: 'Billing', status: 'COMPLETED', technologies: [{ name: 'PHP' }], contributions: [], achievements: [] };
  const result = scoreProject(unrelated, REQUIREMENTS, DOMAIN_TERMS);
  assert.equal(result.score, 0);
});

// --- skill selection -----------------------------------------------------

test('only declared skills are grouped, and job-required ones rank first', () => {
  const skills = [
    { id: 's1', name: 'Python', category: 'PROGRAMMING_LANGUAGE' },
    { id: 's2', name: 'PyTorch', category: 'FRAMEWORK' },
    { id: 's3', name: 'Rust', category: 'PROGRAMMING_LANGUAGE' },
  ];
  const groups = selectSkills({ skills, requirements: REQUIREMENTS, projectTechnologies: ['PyTorch'], experienceTechnologies: ['Python'] });
  const flat = groups.flatMap((group) => group.items);
  assert.ok(flat.includes('Python'));
  assert.ok(flat.includes('PyTorch'));
  assert.equal(flat.includes('Rust'), false, 'an unrelated skill is not forced in');
  assert.equal(groups.find((group) => group.category === 'Frameworks').items[0], 'PyTorch');
});

// --- evidence validation -------------------------------------------------

const PROFILE = {
  profile: { id: 'prof-1', headline: 'ML engineer', bio: 'Medical imaging work' },
  skills: [{ id: 's1', name: 'Python' }, { id: 's2', name: 'PyTorch' }],
  projects: [{ id: 'p-med', name: 'MedicalPatchNet', shortDescription: 'Classified CheXpert images', technologies: [{ name: 'PyTorch' }], contributions: [{ id: 'c1', description: 'Built the training loop' }], achievements: [] }],
  experience: [{ id: 'e1', position: 'Research Intern', organization: 'AIIMS', technologies: [], responsibilities: [], achievements: [], description: 'Radiology models' }],
  education: [], certifications: [], publications: [], achievements: [],
};

test('ownership checks reject ids the user does not own', () => {
  const ownership = buildOwnershipIndex(PROFILE);
  assert.equal(referencesOwned([{ sourceType: 'PROJECT', sourceId: 'p-med' }], ownership), true);
  assert.equal(referencesOwned([{ sourceType: 'PROJECT', sourceId: 'someone-else' }], ownership), false);
  assert.equal(referencesOwned([], ownership), false);
});

test('a metric absent from the records is unsupported', () => {
  const corpus = buildOwnedTextCorpus(PROFILE);
  assert.deepEqual(numbersAreSupported('Improved accuracy by 92%', corpus).unsupported, ['92%']);
  assert.equal(numbersAreSupported('Built a classifier', corpus).supported, true);
});

test('an invented employer is unsupported while a real one passes', () => {
  const corpus = buildOwnedTextCorpus(PROFILE);
  assert.equal(organisationsAreSupported('Worked at AIIMS on radiology', corpus).supported, true);
  assert.equal(organisationsAreSupported('Led a team at Google DeepMind', corpus).supported, false);
  // A technology after "with" is not an organisation and must not be flagged.
  assert.equal(organisationsAreSupported('Classified images with PyTorch', corpus).supported, true);
});

test('a fabricated project id is dropped and reported', () => {
  const result = validateGeneratedContent({
    professionalSummary: 'ML engineer.',
    projectBullets: [
      { projectId: 'p-med', bullets: ['Classified CheXpert images with PyTorch.'] },
      { projectId: 'not-mine', bullets: ['Invented project.'] },
    ],
    experienceBullets: [],
    skillCategories: [],
  }, { profile: PROFILE, ownership: buildOwnershipIndex(PROFILE), corpus: buildOwnedTextCorpus(PROFILE) });

  assert.equal(result.projects.length, 1);
  assert.equal(result.issues.some((issue) => issue.type === 'UNOWNED_PROJECT'), true);
});

test('a skill the user does not have is stripped from the resume', () => {
  const result = validateGeneratedContent({
    professionalSummary: 'Engineer.',
    projectBullets: [],
    experienceBullets: [],
    skillCategories: [{ category: 'Programming', items: ['Python', 'Kubernetes'] }],
  }, { profile: PROFILE, ownership: buildOwnershipIndex(PROFILE), corpus: buildOwnedTextCorpus(PROFILE) });

  assert.deepEqual(result.skills[0].items, ['Python']);
  assert.equal(result.issues.some((issue) => issue.type === 'UNOWNED_SKILL'), true);
});

test('a fabricated metric is removed from a bullet', () => {
  const result = validateGeneratedContent({
    professionalSummary: 'Engineer.',
    projectBullets: [{ projectId: 'p-med', bullets: ['Cut latency by 40%.', 'Used CheXpert images.'] }],
    experienceBullets: [],
    skillCategories: [],
  }, { profile: PROFILE, ownership: buildOwnershipIndex(PROFILE), corpus: buildOwnedTextCorpus(PROFILE) });

  const kept = result.projects[0].bullets.map((bullet) => bullet.content);
  assert.deepEqual(kept, ['Used CheXpert images.']);
});

// --- assembly: facts come from records, not the model --------------------

test('dates, institutions and employers are taken from records', () => {
  const context = {
    chosenProjects: [{ id: 'p-med', name: 'MedicalPatchNet', technologies: [{ name: 'PyTorch' }], contributions: [], achievements: [] }],
    selectedProjects: [{ projectId: 'p-med', selectedTechnologies: ['PyTorch'] }],
    selectedExperience: [{ id: 'e1', position: 'Research Intern', organization: 'AIIMS', startDate: '2024-06-01', endDate: '2024-08-01' }],
    education: [{ id: 'ed1', institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Maths', gradeType: 'CGPA', gradeValue: '8.7', startDate: '2021-08-01', endDate: '2025-05-01' }],
    certifications: [], publications: [], achievements: [],
    skillGroups: [], profile: PROFILE, job: { title: 'CV Intern' },
  };
  const content = assembleResumeContent({
    context,
    validated: {
      summary: 'Engineer.',
      projects: [{ projectId: 'p-med', bullets: [{ content: 'Built a classifier.' }] }],
      experience: [{ experienceId: 'e1', bullets: [{ content: 'Trained models.' }] }],
      skills: [], issues: [], rejected: [], needsReview: false,
    },
  });

  assert.equal(content.education[0].institution, 'IIT Delhi');
  assert.equal(content.education[0].startDate, '2021-08-01');
  assert.equal(content.experience[0].organization, 'AIIMS');
  assert.equal(content.experience[0].startDate, '2024-06-01');
});

test('the model context exposes no other user data and no unrelated ids', () => {
  const context = {
    job: { title: 'CV Intern', employmentType: 'INTERNSHIP', location: 'Remote', description: 'x' },
    requirements: REQUIREMENTS,
    chosenProjects: [{ id: 'p-med', name: 'M', shortDescription: 'd', technologies: [], contributions: [], achievements: [] }],
    selectedExperience: [],
    skillGroups: [],
    profile: { profile: { headline: 'h' }, displayName: 'Alex', email: 'a@b.test' },
    education: [],
  };
  const model = buildModelContext(context);
  const serialised = JSON.stringify(model);
  assert.doesNotMatch(serialised, /a@b\.test/, 'the email is not sent to the model');
  assert.equal(model.projects.length, 1);
});

// --- quality -------------------------------------------------------------

test('quality checks report coverage as keyword coverage, not an ATS score', () => {
  const content = {
    professionalSummary: { content: 'Python and PyTorch engineer.' },
    skills: [{ category: 'ML', items: ['PyTorch', 'Python'] }],
    projects: [{ projectId: 'p', title: 'M', bullets: [{ content: 'Built classifiers with PyTorch.' }] }],
    experience: [], education: [{ educationId: 'e' }], certifications: [], publications: [], achievements: [],
  };
  const report = runQualityChecks({ content, requirements: REQUIREMENTS, corpus: buildOwnedTextCorpus(PROFILE) });
  assert.equal(report.jobCoverage.label, 'keyword_coverage');
  assert.equal(report.jobCoverage.percentage, 67, 'two of three required skills appear');
  assert.deepEqual(report.jobCoverage.missingSkills, ['computer vision']);
  assert.equal('atsScore' in report, false);
});

test('quality checks flag duplicates and long bullets', () => {
  const report = runQualityChecks({
    content: {
      professionalSummary: { content: 'x' },
      skills: [], projects: [{ projectId: 'p', title: 'M', bullets: [{ content: 'Same.' }, { content: 'Same.' }] }],
      experience: [], education: [], certifications: [], publications: [], achievements: [],
    },
    requirements: REQUIREMENTS,
    corpus: '',
  });
  assert.equal(report.formatting.duplicateBullets, 1);
  assert.equal(report.validity.projects, true);
});
