import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createTectonicCompiler } from '../../src/modules/resumes/compilation/tectonic-compiler.js';
import { validateTemplate, renderTemplate } from '../../src/modules/resumes/rendering/template-renderer.js';
import { buildTemplateValues } from '../../src/modules/resumes/rendering/section-renderer.js';

// End-to-end verification with the REAL LaTeX compiler.
//
// Skipped when Tectonic is not installed, so the suite still runs on a machine
// without it. When it does run, it proves the whole path: template → escaped
// LaTeX → PDF bytes with a valid signature and a real page count.

const TECTONIC = process.env.LATEX_COMPILER ?? path.join(os.homedir(), '.local', 'bin', 'tectonic');

async function compilerOrSkip() {
  const compiler = createTectonicCompiler({ executable: TECTONIC, timeoutMs: 600000 });
  const available = await compiler.isAvailable();
  return available ? compiler : null;
}

const TEMPLATE_PATH = new URL('../../src/modules/resumes/templates/ats-minimal.tex', import.meta.url);

function sampleContent() {
  return {
    professionalSummary: { content: 'Computer vision engineer specialising in medical imaging with 40% & 50k-image pipelines.' },
    education: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Mathematics and Computing', gradeType: 'CGPA', gradeValue: '8.7', startDate: '2021-08-01', endDate: '2025-05-01' }],
    skills: [{ category: 'Programming Languages', items: ['Python', 'C++'] }],
    projects: [{ title: 'MedicalPatchNet', technologies: ['PyTorch', 'CNN'], bullets: [{ content: 'Built a patch-based classifier on CheXpert with attention maps & explainability.' }] }],
    experience: [{ position: 'Research Intern', organization: 'AIIMS', startDate: '2024-06-01', endDate: '2024-08-01', bullets: [{ content: 'Trained CNN models on radiology data; wrote evaluation tooling in Python.' }] }],
    certifications: [{ name: 'AWS ML Specialty', issuingOrganization: 'Amazon', issueDate: '2024-01-15' }],
    publications: [{ title: 'Deep learning for radiology', venue: 'arXiv', publishedOn: '2024-03-01', doiOrUrl: 'https://arxiv.org/abs/1234' }],
    achievements: [{ title: 'Best Paper', issuingOrganization: 'ICVGIP' }],
  };
}

const HEADER = {
  name: 'Alex Example',
  email: 'alex@example.com',
  phone: '+91 99999 00000',
  location: 'Delhi, India',
  linkedinUrl: 'https://linkedin.com/in/alex',
  githubUrl: 'https://github.com/alex',
};

test('the built-in template renders and compiles to a real PDF', async () => {
  const compiler = await compilerOrSkip();
  if (!compiler) {
    console.log('SKIP: Tectonic is not installed; PDF compilation was not verified.');
    return;
  }

  const template = await readFile(TEMPLATE_PATH, 'utf8');
  assert.doesNotThrow(() => validateTemplate(template));

  const latex = renderTemplate(template, buildTemplateValues({ header: HEADER, content: sampleContent() }));

  // The rendered source contains no unescaped user text.
  assert.match(latex, /40\\% \\& 50k-image/, 'the ampersand and percent are escaped');
  // '+' is not a LaTeX special character, so C++ passes through unchanged.
  assert.match(latex, /Programming Languages\}: Python, C\+\+/, 'C++ is preserved unchanged');
  assert.doesNotMatch(latex, /\{\{[A-Z_]+\}\}/, 'no placeholder is left unreplaced');

  const result = await compiler.compile(latex);

  assert.ok(result.pdf.length > 1000, 'the PDF has real content');
  assert.equal(result.pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(result.pageCount >= 1, 'the PDF reports at least one page');

  const text = result.pdf.toString('latin1');
  assert.match(text, /%%EOF/, 'the PDF is complete, not truncated');
});

test('a template with an injection attempt still compiles as inert text', async () => {
  const compiler = await compilerOrSkip();
  if (!compiler) return;

  const template = await readFile(TEMPLATE_PATH, 'utf8');
  const hostile = sampleContent();
  // A user's own content cannot break out of the document.
  hostile.projects[0].bullets = [{ content: '\\input{/etc/passwd} \\write18{rm -rf /} 100% legit' }];

  const latex = renderTemplate(template, buildTemplateValues({ header: HEADER, content: hostile }));
  assert.equal(latex.includes('\\write18'), false, 'the dangerous command is escaped, not live');
  // The backslash is itself escaped, so the braces around it are too.
  // The backslash itself is escaped, so the command cannot execute.
  assert.ok(latex.includes('\\textbackslash\\{\\}input'), 'the backslash in \\input is escaped');

  const result = await compiler.compile(latex);
  assert.equal(result.pdf.subarray(0, 5).toString('latin1'), '%PDF-');
});
