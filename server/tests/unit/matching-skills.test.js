import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canonicalSkillKey,
  normalizeSkillKey,
  sameSkill,
  displayNameFor,
  aliasesFor,
} from '../../src/modules/matching/skills/skill-aliases.js';
import {
  EVIDENCE_STRENGTH,
  buildEvidenceIndex,
  extractSkillMentions,
  findConceptEvidence,
  conceptTokens,
} from '../../src/modules/matching/skills/skill-matcher.js';

// --- normalisation -------------------------------------------------------

test('case, whitespace and punctuation are normalised', () => {
  assert.equal(normalizeSkillKey('  PyTorch  '), 'pytorch');
  assert.equal(normalizeSkillKey('Node.JS'), 'node js');
  assert.equal(canonicalSkillKey('Node.js'), canonicalSkillKey('nodejs'));
  assert.equal(canonicalSkillKey('PostgreSQL'), canonicalSkillKey('postgres'));
});

test('genuinely equivalent aliases resolve to one key', () => {
  assert.equal(sameSkill('Kubernetes', 'k8s'), true);
  assert.equal(sameSkill('PyTorch', 'torch'), true);
  assert.equal(sameSkill('scikit-learn', 'sklearn'), true);
  assert.equal(sameSkill('C++', 'cpp'), true);
  assert.equal(sameSkill('Natural Language Processing', 'NLP'), true);
});

test('similar but distinct technologies are never treated as equal', () => {
  const distinctPairs = [
    ['Python', 'Java'],
    ['React', 'React Native'],
    ['TensorFlow', 'PyTorch'],
    ['PostgreSQL', 'MongoDB'],
    ['Java', 'JavaScript'],
    ['C', 'C++'],
    ['AWS', 'Azure'],
    ['Docker', 'Kubernetes'],
  ];
  for (const [a, b] of distinctPairs) {
    assert.equal(sameSkill(a, b), false, `${a} must not match ${b}`);
  }
});

test('unaliased skills fall back to their normalised form', () => {
  assert.equal(canonicalSkillKey('SomeObscureTool'), 'someobscuretool');
  assert.equal(canonicalSkillKey(''), '');
  assert.equal(sameSkill('', ''), false, 'empty names never match');
});

test('display names use conventional casing', () => {
  assert.equal(displayNameFor('pytorch'), 'PyTorch');
  assert.equal(displayNameFor('postgres'), 'PostgreSQL');
  assert.equal(displayNameFor('Unknown Tool'), 'Unknown Tool');
  assert.ok(aliasesFor('node.js').includes('nodejs'));
});

// --- evidence index ------------------------------------------------------

function baseProfile() {
  return {
    skills: [
      { id: 's1', name: 'Python', level: 'ADVANCED', description: null },
      { id: 's2', name: 'Docker', level: 'INTERMEDIATE', description: null },
    ],
    projects: [{
      id: 'p1',
      name: 'MedicalPatchNet',
      shortDescription: 'CNN for medical imaging',
      status: 'COMPLETED',
      technologies: [{ name: 'PyTorch' }],
      contributions: [{ description: 'Built segmentation models in Python' }],
      achievements: [],
    }],
    experience: [{
      id: 'e1',
      position: 'Research Intern',
      organization: 'AIIMS',
      description: 'medical imaging research',
      technologies: ['TensorFlow'],
      responsibilities: ['Trained CNN models'],
      achievements: [],
    }],
    certifications: [{ id: 'c1', name: 'AWS Certified Machine Learning', issuingOrganization: 'Amazon' }],
    publications: [{ id: 'pub1', title: 'Deep learning for radiology', abstract: 'Uses CNNs' }],
    githubRepositories: [
      { id: 'g1', fullName: 'me/confirmed', languages: ['Rust'], userConfirmedAt: new Date() },
      { id: 'g2', fullName: 'me/unconfirmed', languages: ['Haskell'], userConfirmedAt: null },
    ],
    knownSkillNames: ['Python', 'Docker', 'PyTorch', 'TensorFlow'],
  };
}

test('declared skills are the strongest evidence', () => {
  const index = buildEvidenceIndex(baseProfile());
  const python = index.get('python');
  assert.equal(python[0].type, 'DIRECT_SKILL');
  assert.equal(python[0].strength, EVIDENCE_STRENGTH.DIRECT_SKILL);
});

test('project and experience technologies are evidenced distinctly', () => {
  const index = buildEvidenceIndex(baseProfile());
  assert.equal(index.get('pytorch')[0].type, 'PROJECT_TECHNOLOGY');
  assert.equal(index.get('pytorch')[0].strength, EVIDENCE_STRENGTH.PROJECT_TECHNOLOGY);
  assert.equal(index.get('tensorflow')[0].type, 'EXPERIENCE_TECHNOLOGY');
  assert.equal(index.get('tensorflow')[0].strength, EVIDENCE_STRENGTH.EXPERIENCE_TECHNOLOGY);
});

test('evidence carries the source record id', () => {
  const index = buildEvidenceIndex(baseProfile());
  const pytorch = index.get('pytorch')[0];
  assert.equal(pytorch.sourceType, 'PROJECT');
  assert.equal(pytorch.sourceId, 'p1');
  assert.equal(pytorch.sourceLabel, 'MedicalPatchNet');
});

test('confirmed GitHub languages count; unconfirmed imports never do', () => {
  const index = buildEvidenceIndex(baseProfile());
  assert.equal(index.get('rust')?.[0]?.type, 'USER_CONFIRMED_GITHUB');
  assert.equal(index.has('haskell'), false, 'unconfirmed repository data is not evidence');
});

test('direct evidence outranks project evidence for the same skill', () => {
  const profile = baseProfile();
  profile.skills.push({ id: 's3', name: 'PyTorch', level: 'EXPERT' });
  const index = buildEvidenceIndex({ ...profile, knownSkillNames: [...profile.knownSkillNames, 'PyTorch'] });
  assert.equal(index.get('pytorch')[0].type, 'DIRECT_SKILL', 'strongest evidence sorts first');
});

test('free text only matches known skills on whole words', () => {
  const mentions = extractSkillMentions('Used Rust for systems work and trusted tooling.', ['Rust', 'Go', 'C']);
  assert.deepEqual(mentions, ['Rust'], '"trusted" must not match "Rust"');

  const go = extractSkillMentions('Googling things', ['Go']);
  assert.deepEqual(go, [], '"Googling" must not match "Go"');
});

test('concept tokens include significant words but not stopwords', () => {
  const tokens = conceptTokens('CNN architectures');
  assert.ok(tokens.includes('cnn'));
  assert.ok(tokens.includes('architectures'));
  assert.equal(conceptTokens('the of and').length, 0);
});

test('a domain concept is evidenced by project prose', () => {
  const profile = baseProfile();
  const evidence = findConceptEvidence('medical imaging', profile);
  assert.ok(evidence, 'medical imaging appears in the project and experience text');
  assert.equal(evidence.sourceType, 'PROJECT');
  assert.equal(evidence.concept, true);
  assert.ok(evidence.strength < EVIDENCE_STRENGTH.DIRECT_SKILL, 'inferred evidence is weaker than a declared skill');
});

test('a concept absent from the profile is not evidenced', () => {
  assert.equal(findConceptEvidence('Kubernetes', baseProfile()), null);
  assert.equal(findConceptEvidence('quantum computing', baseProfile()), null);
});
