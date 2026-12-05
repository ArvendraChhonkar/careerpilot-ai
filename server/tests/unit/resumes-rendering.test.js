import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  escapeLatex,
  escapeLatexUrl,
  isSafeUrl,
  renderLink,
  findForbiddenCommands,
  assertNoForbiddenCommands,
} from '../../src/modules/resumes/rendering/latex-escaping.js';
import {
  analyzeTemplate,
  validateTemplate,
  renderTemplate,
} from '../../src/modules/resumes/rendering/template-renderer.js';
import {
  renderEducationSection,
  renderProjectsSection,
  renderSkillsSection,
  buildTemplateValues,
} from '../../src/modules/resumes/rendering/section-renderer.js';

// --- escaping ------------------------------------------------------------

test('every LaTeX special character is escaped', () => {
  assert.equal(escapeLatex('A & B'), 'A \\& B');
  assert.equal(escapeLatex('50%'), '50\\%');
  assert.equal(escapeLatex('$5'), '\\$5');
  assert.equal(escapeLatex('#1'), '\\#1');
  assert.equal(escapeLatex('snake_case'), 'snake\\_case');
  assert.equal(escapeLatex('{x}'), '\\{x\\}');
  assert.equal(escapeLatex('a~b'), 'a\\textasciitilde{}b');
  assert.equal(escapeLatex('a^b'), 'a\\textasciicircum{}b');
});

test('a backslash is escaped without double-escaping the others', () => {
  // The lone backslash becomes \textbackslash{} and must not consume the
  // escapes applied to later characters.
  assert.equal(escapeLatex('\\input{x} & y'), '\\textbackslash\\{\\}input\\{x\\} \\& y');
});

test('unicode punctuation is normalised and control characters removed', () => {
  assert.equal(escapeLatex('a \u2014 b'), 'a --- b');
  assert.equal(escapeLatex('a \u2013 b'), 'a -- b');
  assert.equal(escapeLatex('\u201cquoted\u201d'), '"quoted"');
  assert.equal(escapeLatex('done\u2026'), 'done\\ldots{}');
  assert.equal(escapeLatex('a\u0000b\u0007c'), 'abc');
});

test('long and multiline content is escaped line by line', () => {
  const long = 'a'.repeat(5000);
  assert.equal(escapeLatex(long).length, 5000);
  assert.equal(escapeLatex('line1\nline2 & more').includes('\\&'), true);
});

// --- URLs ---------------------------------------------------------------

test('only http and https links are accepted', () => {
  assert.equal(isSafeUrl('https://example.com'), true);
  assert.equal(isSafeUrl('http://example.com'), true);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'vbscript:x', 'not a url', '']) {
    assert.equal(isSafeUrl(bad), false, `${bad} must be rejected`);
  }
});

test('a URL is escaped for \\href without breaking it', () => {
  assert.equal(escapeLatexUrl('https://a.test/x#y'), 'https://a.test/x%23y');
  assert.equal(escapeLatexUrl('https://a.test/{x}'), 'https://a.test/%7Bx%7D');
  assert.equal(escapeLatexUrl('javascript:alert(1)'), '');
});

test('an unsafe link falls back to plain text', () => {
  assert.equal(renderLink('Portfolio', 'https://a.test'), '\\href{https://a.test}{Portfolio}');
  assert.equal(renderLink('Click', 'javascript:alert(1)'), 'Click');
});

// --- forbidden commands --------------------------------------------------

test('file-reading and shell-executing commands are rejected', () => {
  for (const template of [
    '\\input{/etc/passwd}',
    '\\include{secret}',
    '\\write18{rm -rf /}',
    '\\shellescape',
    '\\openout1=evil.tex',
    '\\lstinputlisting{/etc/shadow}',
  ]) {
    assert.ok(findForbiddenCommands(template).length > 0, `${template} must be rejected`);
  }
});

test('an ordinary template passes the forbidden-command check', () => {
  assert.deepEqual(findForbiddenCommands('\\documentclass{article}\\begin{document}Hi\\end{document}'), []);
  assert.doesNotThrow(() => assertNoForbiddenCommands('\\section{Projects}'));
});

// --- template analysis ---------------------------------------------------

test('declared placeholders are recognised', () => {
  const analysis = analyzeTemplate('{{NAME}} {{SUMMARY}} {{PROJECTS_SECTION}}');
  assert.deepEqual(analysis.placeholders, ['NAME', 'SUMMARY', 'PROJECTS_SECTION']);
  assert.equal(analysis.valid, true);
});

test('an unknown placeholder invalidates the template', () => {
  assert.throws(() => validateTemplate('{{NAME}} {{SECRET_SECTION}}'), (error) => error.code === 'TEMPLATE_UNKNOWN_PLACEHOLDER');
});

test('a duplicated section placeholder is rejected', () => {
  assert.throws(
    () => validateTemplate('{{PROJECTS_SECTION}} {{PROJECTS_SECTION}}'),
    (error) => error.code === 'TEMPLATE_DUPLICATED_PLACEHOLDER',
  );
});

test('NAME may appear twice but a section may not', () => {
  assert.doesNotThrow(() => validateTemplate('{{NAME}} {{NAME}}'));
});

// --- substitution --------------------------------------------------------

test('substitution replaces known placeholders and blanks unknown ones', () => {
  const out = renderTemplate('A {{NAME}} B {{MISSING}}', { NAME: 'Alex' });
  assert.equal(out, 'A Alex B ');
});

test('template structure is never escaped, only values', () => {
  const out = renderTemplate('\\section*{{{SECTION}}}\\begin{itemize}{{BODY}}\\end{itemize}', {
    SECTION: 'Projects',
    BODY: escapeLatex('50% & more'),
  });
  assert.match(out, /\\section\*\{Projects\}/);
  assert.match(out, /50\\% \\& more/);
});

// --- sections ------------------------------------------------------------

test('a section renders bullets and omits empty ones', () => {
  const section = renderProjectsSection([{ title: 'MedicalPatchNet', technologies: ['PyTorch'], bullets: [{ content: 'Built a classifier.' }] }]);
  assert.match(section, /\\section\*\{Projects\}/);
  assert.match(section, /MedicalPatchNet/);
  assert.match(section, /\\item Built a classifier\./);

  assert.equal(renderProjectsSection([]), '');
  assert.equal(renderSkillsSection([{ category: 'Empty', items: [] }]), '');
});

test('education renders dates as recorded', () => {
  const section = renderEducationSection([{ institution: 'IIT Delhi', degree: 'B.Tech', startDate: '2021-08-01', endDate: '2025-05-01' }]);
  assert.match(section, /IIT Delhi/);
  assert.match(section, /2021-08-01 -- 2025-05-01/);
});

test('the header includes only safe links', () => {
  const values = buildTemplateValues({
    header: { name: 'Alex', email: 'a@b.test', phone: null, location: null, githubUrl: 'https://github.com/a', linkedinUrl: 'javascript:alert(1)' },
    content: { professionalSummary: { content: 'Summary' }, education: [], skills: [], projects: [], experience: [], certifications: [], publications: [], achievements: [] },
  });
  assert.match(values.GITHUB, /\\href\{https:\/\/github\.com\/a\}\{GitHub\}/);
  assert.equal(values.LINKEDIN, '', 'an unsafe link is omitted entirely');
});
