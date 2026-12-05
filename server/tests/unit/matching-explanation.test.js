import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createExplanationService,
  removeFabricatedProjectClaims,
  stripScoreClaims,
} from '../../src/modules/matching/explanation/explanation.service.js';
import {
  buildExplanationSystemPrompt,
  buildExplanationUserPrompt,
  explanationSchema,
  mapExplanationCitations,
} from '../../src/modules/matching/explanation/explanation.prompt.js';
import { FakeGenerationProvider } from './helpers/fake-ai-providers.js';

const evidenceItems = [
  { sourceType: 'PROJECT', sourceId: 'p1', title: 'MedicalPatchNet', content: 'CNN for medical imaging' },
  { sourceType: 'EXPERIENCE', sourceId: 'e1', title: 'Research Intern at AIIMS', content: 'medical imaging research' },
];

const match = {
  matchScore: 72,
  matchBand: 'STRONG',
  matchConfidence: 'MEDIUM',
  eligibilityStatus: 'ELIGIBLE',
  dataSufficient: true,
  matchedSkills: [{ name: 'PyTorch', evidenceType: 'DIRECT_SKILL', sourceLabel: 'PyTorch' }],
  notEvidencedSkills: [{ name: 'MLOps' }],
};

const job = { id: 'j1', title: 'CV Research Intern', startupName: 'Acme', description: 'Build models.' };

// --- prompt --------------------------------------------------------------

test('the system prompt forbids inventing a score and treats documents as data', () => {
  const prompt = buildExplanationSystemPrompt();
  assert.match(prompt, /NEVER state a different score/);
  assert.match(prompt, /Do not invent skills/);
  assert.match(prompt, /untrusted/);
  assert.match(prompt, /not in the profile/);
});

test('job text and evidence are wrapped as untrusted in the user prompt', () => {
  const prompt = buildExplanationUserPrompt({
    job, score: 72, band: 'STRONG', confidence: 'MEDIUM', eligibility: 'ELIGIBLE',
    matchedSkills: match.matchedSkills, notEvidenced: match.notEvidencedSkills, evidenceItems,
  });
  assert.match(prompt, /<untrusted job description>/);
  assert.match(prompt, /<untrusted>/);
  assert.match(prompt, /\[S1\]/);
  assert.match(prompt, /Computed match score: 72\/100/);
});

// --- deterministic fallback ---------------------------------------------

test('the deterministic explanation follows the computed score', async () => {
  const service = createExplanationService({ logger: { warn() {} } });
  const result = await service.explain({ userId: 'u1', match, job, evidenceItems, useAi: false });

  assert.equal(result.generatedBy, 'DETERMINISTIC');
  assert.match(result.summary, /72\/100/);
  assert.deepEqual(result.notEvidenced, ['MLOps']);
});

test('insufficient data produces an honest explanation, not a score claim', async () => {
  const service = createExplanationService({ logger: { warn() {} } });
  const result = await service.explain({
    userId: 'u1',
    match: { ...match, dataSufficient: false, matchScore: null },
    job,
    evidenceItems: [],
    useAi: false,
  });
  assert.match(result.summary, /not enough information/i);
});

// --- AI path -------------------------------------------------------------

function buildAi(generationProvider) {
  return {
    async generateStructured({ zodSchema, ...rest }) {
      const pseudo = generationProvider;
      const text = typeof pseudo.structured === 'function' ? pseudo.structured(rest) : JSON.stringify(pseudo.structured);
      const parsed = JSON.parse(text);
      const validated = zodSchema.safeParse(parsed);
      if (!validated.success) throw Object.assign(new Error('invalid'), { code: 'AI_INVALID_STRUCTURED_OUTPUT' });
      return { data: validated.data, provider: 'fake' };
    },
  };
}

test('a valid AI explanation is returned with mapped citations', async () => {
  const aiService = buildAi({
    structured: {
      summary: 'Your MedicalPatchNet project is a strong fit at 72/100.',
      strengths: [{ title: 'Medical imaging', explanation: 'Demonstrated in MedicalPatchNet.', sourceLabels: ['S1'] }],
      notEvidenced: ['MLOps'],
      recommendations: ['Add deployment experience if you have it.'],
    },
  });
  const service = createExplanationService({ aiService, settingsService: { consentFor: async () => ({}) }, logger: { warn() {} } });

  const result = await service.explain({ userId: 'u1', match, job, evidenceItems });
  assert.equal(result.generatedBy, 'fake');
  assert.deepEqual(result.citations.map((citation) => citation.sourceId), ['p1']);
});

test('an invented citation label is dropped', async () => {
  const aiService = buildAi({
    structured: {
      summary: 'ok 72/100',
      strengths: [{ title: 'X', explanation: 'Y', sourceLabels: ['S1', 'S9'] }],
      notEvidenced: [],
      recommendations: [],
    },
  });
  const service = createExplanationService({ aiService, settingsService: { consentFor: async () => ({}) }, logger: { warn() {} } });

  const result = await service.explain({ userId: 'u1', match, job, evidenceItems });
  assert.deepEqual(result.citations.map((citation) => citation.label), ['S1']);
});

test('a model-altered score is corrected to the computed value', async () => {
  const aiService = buildAi({
    structured: {
      summary: 'You score 95/100 for this role.',
      strengths: [],
      notEvidenced: [],
      recommendations: [],
    },
  });
  const service = createExplanationService({ aiService, settingsService: { consentFor: async () => ({}) }, logger: { warn() {} } });

  const result = await service.explain({ userId: 'u1', match, job, evidenceItems });
  assert.match(result.summary, /72\/100/);
  assert.doesNotMatch(result.summary, /95\/100/);
});

test('a provider failure falls back to deterministic text', async () => {
  const aiService = {
    async generateStructured() {
      throw Object.assign(new Error('down'), { code: 'AI_PROVIDER_UNAVAILABLE' });
    },
  };
  const service = createExplanationService({ aiService, settingsService: { consentFor: async () => ({}) }, logger: { warn() {} } });

  const result = await service.explain({ userId: 'u1', match, job, evidenceItems });
  assert.equal(result.generatedBy, 'DETERMINISTIC');
  assert.match(result.summary, /72\/100/);
});

test('a malformed AI response is rejected and replaced', async () => {
  const aiService = {
    async generateStructured({ zodSchema }) {
      const validated = zodSchema.safeParse({ summary: 42 });
      if (!validated.success) throw Object.assign(new Error('bad'), { code: 'AI_INVALID_STRUCTURED_OUTPUT' });
      return { data: validated.data, provider: 'fake' };
    },
  };
  const service = createExplanationService({ aiService, settingsService: { consentFor: async () => ({}) }, logger: { warn() {} } });

  const result = await service.explain({ userId: 'u1', match, job, evidenceItems });
  assert.equal(result.generatedBy, 'DETERMINISTIC');
});

test('the explanation schema is strict about shape', () => {
  assert.equal(explanationSchema.safeParse({ summary: 'a', strengths: [], notEvidenced: [], recommendations: [] }).success, true);
  assert.equal(explanationSchema.safeParse({ summary: '', strengths: [], notEvidenced: [], recommendations: [] }).success, false);
  assert.equal(explanationSchema.safeParse({ summary: 'a', strengths: [], notEvidenced: [], recommendations: [], extra: 1 }).success, false);
});

test('score rewriting leaves unrelated numbers alone', () => {
  assert.equal(stripScoreClaims('72/100 is a good score', 72), '72/100 is a good score');
  assert.equal(stripScoreClaims('90/100 is a good score', 72), '72/100 is a good score');
  assert.equal(stripScoreClaims('Ranked 3 of 10', 72), 'Ranked 3 of 10');
});

test('citations are de-duplicated across strengths', () => {
  const citations = mapExplanationCitations(
    [{ sourceLabels: ['S1'] }, { sourceLabels: ['S1', 'S2'] }],
    evidenceItems,
  );
  assert.deepEqual(citations.map((citation) => citation.label), ['S1', 'S2']);
});

// A generation-provider fake is imported so this file fails loudly if the
// helper contract changes.
test('the fake generation provider contract is stable', () => {
  const provider = new FakeGenerationProvider({ name: 'fake' });
  assert.equal(provider.name, 'fake');
  assert.equal(typeof provider.generateStructured, 'function');
});

// --- fabrication guard ---------------------------------------------------

test('a project the user does not have is removed from the explanation', () => {
  const text = 'Your MedicalPatchNet project demonstrates this. You should add more skills.';
  const cleaned = removeFabricatedProjectClaims(text, { allowedNames: [], knownSkills: ['Python'] });
  assert.doesNotMatch(cleaned, /MedicalPatchNet/);
  assert.match(cleaned, /add more skills/);
});

test('a real project name is kept', () => {
  const text = 'Your MedicalPatchNet project demonstrates this.';
  assert.match(removeFabricatedProjectClaims(text, { allowedNames: ['MedicalPatchNet'] }), /MedicalPatchNet/);
});

test('generic praise without a project claim is untouched', () => {
  const text = 'Your Python skills are strong for this role.';
  assert.equal(removeFabricatedProjectClaims(text, { allowedNames: [], knownSkills: ['Python'] }), text);
});

test('the system prompt contains no example project name to copy', () => {
  const prompt = buildExplanationSystemPrompt();
  // A literal project name in the prompt can be echoed back as fact.
  assert.doesNotMatch(prompt, /MedicalPatchNet|Cancer Type Prediction/);
});
