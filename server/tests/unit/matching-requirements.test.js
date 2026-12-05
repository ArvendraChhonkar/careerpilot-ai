import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractRequirements,
  extractionConfidence,
} from '../../src/modules/matching/requirements/requirement-extractor.js';
import {
  evidenceAppearsInSource,
  jobRequirementsSchema,
  REQUIREMENT_PARSER_VERSION,
  validateSkillEvidence,
} from '../../src/modules/matching/requirements/requirement.schema.js';
import {
  createRequirementRepository,
  createRequirementService,
  hashJobDescription,
} from '../../src/modules/matching/requirements/requirement.repository.js';

const FULL_TEXT = `Computer Vision Research Intern

Requirements:
- Strong Python programming.
- Experience with PyTorch.
- Knowledge of Computer Vision.
- Understanding of CNN architectures.
- Familiarity with medical imaging.
- Bachelor's degree in Computer Science, Mathematics or a related discipline.

Preferred:
- Experience with Docker.
- Familiarity with MLOps.
- Research experience.

Benefits:
- Free lunch.
`;

function extract(overrides = {}) {
  return extractRequirements({
    description: FULL_TEXT,
    title: 'Computer Vision Research Intern',
    workMode: 'REMOTE',
    employmentType: 'INTERNSHIP',
    ...overrides,
  });
}

// --- extraction ---------------------------------------------------------

test('required and preferred skills are separated by heading', () => {
  const result = extract();
  const required = result.requiredSkills.map((skill) => skill.name);
  const preferred = result.preferredSkills.map((skill) => skill.name);

  assert.ok(required.includes('Python'));
  assert.ok(required.includes('PyTorch'));
  assert.ok(required.includes('Computer Vision'));
  assert.ok(preferred.includes('Docker'));
  assert.ok(preferred.includes('MLOps'));
  assert.equal(required.includes('Docker'), false, 'preferred items are not required');
});

test('the benefits section is not mined for skills', () => {
  const result = extract();
  const all = [...result.requiredSkills, ...result.preferredSkills].map((skill) => skill.name.toLowerCase());
  assert.equal(all.some((name) => name.includes('lunch')), false);
});

test('every extracted skill carries a source line as evidence', () => {
  const result = extract();
  for (const skill of [...result.requiredSkills, ...result.preferredSkills]) {
    assert.ok(skill.evidenceExcerpt, `${skill.name} has an excerpt`);
  }
});

test('education requirements are detected with fields', () => {
  const result = extract();
  assert.equal(result.educationRequirements.length, 1);
  assert.match(result.educationRequirements[0].degree, /bachelor/i);
  assert.ok(result.educationRequirements[0].fields.includes('Computer Science'));
  assert.ok(result.educationRequirements[0].fields.includes('Mathematics'));
});

test('domain requirements are recognised', () => {
  const result = extract();
  assert.ok(result.domainRequirements.includes('Computer Vision'));
  assert.ok(result.domainRequirements.includes('Medical Imaging'));
});

test('research experience is detected', () => {
  assert.equal(extract().experienceRequirements.researchExperience, true);
});

test('employment type and work mode come from structured fields first', () => {
  const result = extract({ employmentType: 'INTERNSHIP', workMode: 'REMOTE' });
  assert.equal(result.employmentType, 'INTERNSHIP');
  assert.equal(result.workMode, 'REMOTE');
});

test('a thin description is flagged and lowers confidence', () => {
  const result = extract({ description: 'Hiring.' });
  assert.equal(result.insufficientDescription, true);
  assert.ok(extractionConfidence(result) <= 20);
});

test('a description with no requirements produces empty arrays, not errors', () => {
  const result = extract({ description: `${'We are a friendly team. '.repeat(30)}` });
  assert.deepEqual(result.requiredSkills, []);
  assert.deepEqual(result.preferredSkills, []);
  assert.equal(jobRequirementsSchema.safeParse(result).success, true);
});

test('output always satisfies the Zod schema', () => {
  for (const text of [FULL_TEXT, '', 'Requirements:\n- Python', 'x'.repeat(500)]) {
    const result = extract({ description: text });
    assert.equal(jobRequirementsSchema.safeParse(result).success, true);
  }
});

// --- evidence validation ------------------------------------------------

test('an excerpt present in the text is accepted', () => {
  assert.equal(evidenceAppearsInSource('Experience with PyTorch', FULL_TEXT), true);
});

test('an excerpt absent from the text is rejected', () => {
  assert.equal(evidenceAppearsInSource('Experience with Kubernetes', FULL_TEXT), false);
});

test('a fabricated skill is dropped by evidence validation', () => {
  const fabricated = [
    { name: 'Kubernetes', evidenceExcerpt: 'Experience with Kubernetes clusters' },
    { name: 'Python', evidenceExcerpt: 'Strong Python programming' },
  ];
  const { accepted, rejected } = validateSkillEvidence(fabricated, FULL_TEXT);
  assert.deepEqual(accepted.map((skill) => skill.name), ['Python']);
  assert.deepEqual(rejected.map((entry) => entry.reason), ['EVIDENCE_NOT_FOUND']);
});

test('partial paraphrasing is judged on significant words', () => {
  // A summarised excerpt still referencing real terms is accepted.
  assert.equal(evidenceAppearsInSource('Python and PyTorch experience', FULL_TEXT), true);
});

// --- caching ------------------------------------------------------------

function buildCacheHarness() {
  const store = new Map();
  // A minimal Prisma delegate: the real repository's save() supplies the
  // defaults, so caching behaviour is tested rather than a stub's copy of it.
  const prisma = {
    jobRequirementProfile: {
      async findUnique({ where }) { return store.get(where.jobId) ?? null; },
      async upsert({ where, create }) {
        const row = { id: 'r1', ...create };
        store.set(where.jobId, row);
        return row;
      },
    },
  };
  return { repository: createRequirementRepository({ prisma }), store };
}

const job = { id: 'j1', title: 'CV Intern', description: FULL_TEXT, requirements: [], responsibilities: [], employmentType: 'INTERNSHIP', workMode: 'REMOTE' };

test('requirements are extracted once and then served from cache', async () => {
  const { repository, store } = buildCacheHarness();
  const service = createRequirementService({ repository });

  const first = await service.getOrExtract(job);
  assert.equal(first.cached, false);
  assert.equal(store.size, 1);

  const second = await service.getOrExtract(job);
  assert.equal(second.cached, true);
  assert.deepEqual(second.requirements, first.requirements);
});

test('changing the description invalidates the cache', async () => {
  const { repository } = buildCacheHarness();
  const service = createRequirementService({ repository });

  await service.getOrExtract(job);
  // Append inside the Requirements section: a line after "Benefits" would
  // correctly be ignored, which is not what this test is about.
  const changedDescription = FULL_TEXT.replace(
    '- Understanding of CNN architectures.',
    '- Understanding of CNN architectures.\n- Experience with Rust.',
  );
  const changed = await service.getOrExtract({ ...job, description: changedDescription });

  assert.equal(changed.cached, false, 'a changed description is re-extracted');
  assert.ok(changed.requirements.requiredSkills.some((skill) => skill.name === 'Rust'));
});

test('a different parser version invalidates the cache', async () => {
  const { repository, store } = buildCacheHarness();
  const service = createRequirementService({ repository });
  await service.getOrExtract(job);

  // Simulate a stale row written by an older parser.
  store.get('j1').parserVersion = 'v0';
  const result = await service.getOrExtract(job);
  assert.equal(result.cached, false);
  assert.equal(store.get('j1').parserVersion, REQUIREMENT_PARSER_VERSION);
});

test('identical text hashes identically, altered text does not', () => {
  assert.equal(hashJobDescription(job), hashJobDescription({ ...job }));
  assert.notEqual(hashJobDescription(job), hashJobDescription({ ...job, description: 'other' }));
});

test('a failing AI extractor does not break extraction', async () => {
  const { repository } = buildCacheHarness();
  const service = createRequirementService({
    repository,
    aiExtractor: async () => { throw Object.assign(new Error('down'), { code: 'AI_UNAVAILABLE' }); },
    logger: { warn() {} },
  });

  // A thin description would trigger the AI path; it fails, and the
  // deterministic result is still returned.
  const result = await service.getOrExtract({ ...job, description: 'Requirements:\n- Python' });
  assert.ok(result.requirements);
  assert.equal(result.method, 'DETERMINISTIC');
});
