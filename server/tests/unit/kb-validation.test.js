import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dateField,
  optionalText,
  requiredText,
  stringList,
  urlField,
  paginationQuery,
} from '../../src/modules/shared/validation-fields.js';
import {
  assertEducationDates,
  createEducationSchema,
  updateEducationSchema,
} from '../../src/modules/education/education.validation.js';
import { assertExperienceDates } from '../../src/modules/experience/experience.validation.js';
import { assertCertificationDates } from '../../src/modules/certifications/certifications.validation.js';
import { assertProjectDates } from '../../src/modules/projects/projects.validation.js';
import { assertPreferenceCompensation } from '../../src/modules/preferences/preferences.validation.js';
import { normalizeSkillName } from '../../src/modules/skills/skills.validation.js';

test('date fields accept ISO dates and reject garbage', () => {
  assert.ok(dateField.parse('2024-05-01') instanceof Date);
  assert.equal(dateField.safeParse('not-a-date').success, false);
});

test('required text trims and bounds length', () => {
  assert.equal(requiredText(10).parse('  hello  '), 'hello');
  assert.equal(requiredText(10).safeParse('   ').success, false);
  assert.equal(requiredText(5).safeParse('toolong').success, false);
});

test('optional text allows omission and null but not over-length', () => {
  assert.equal(optionalText(5).parse(undefined), undefined);
  assert.equal(optionalText(5).parse(null), null);
  assert.equal(optionalText(5).safeParse('toolong').success, false);
});

test('url fields validate scheme', () => {
  assert.equal(urlField.parse(' https://example.com/a '), 'https://example.com/a');
  assert.equal(urlField.parse('http://plain.test'), 'http://plain.test');
  assert.equal(urlField.safeParse('example.com').success, false);
});

test('url fields reject dangerous or non-web schemes', () => {
  for (const value of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'ftp://files.test', 'vbscript:x']) {
    assert.equal(urlField.safeParse(value).success, false, `expected ${value} to be rejected`);
  }
});

test('string lists are trimmed, deduplicated and bounded', () => {
  assert.deepEqual(stringList(20).parse([' a ', 'a', 'b']), ['a', 'b']);
  assert.equal(stringList(5).safeParse(['toolong']).success, false);
});

test('pagination defaults and bounds', () => {
  assert.deepEqual(paginationQuery.parse({}), { page: 1, pageSize: 20 });
  assert.deepEqual(paginationQuery.parse({ page: '2', pageSize: '50' }), { page: 2, pageSize: 50 });
  assert.equal(paginationQuery.safeParse({ pageSize: '1000' }).success, false);
  assert.equal(paginationQuery.safeParse({ page: '0' }).success, false);
});

test('education rejects an end date before the start date', () => {
  const issue = assertEducationDates({ startDate: new Date('2024-01-01'), endDate: new Date('2020-01-01') });
  assert.equal(issue.path, 'endDate');
  assert.equal(assertEducationDates({ startDate: new Date('2020-01-01'), endDate: new Date('2024-01-01') }), null);
});

test('education rejects an end date on an ongoing record', () => {
  const issue = assertEducationDates({ isCurrent: true, endDate: new Date('2024-01-01') });
  assert.equal(issue.path, 'endDate');
});

test('experience date rules match education', () => {
  assert.equal(assertExperienceDates({ startDate: new Date('2024-01-01'), endDate: new Date('2023-01-01') }).path, 'endDate');
  assert.equal(assertExperienceDates({ isCurrent: true, endDate: new Date('2024-01-01') }).path, 'endDate');
  assert.equal(assertExperienceDates({ startDate: new Date('2023-01-01'), endDate: new Date('2024-01-01') }), null);
});

test('certification expiry cannot precede issue', () => {
  assert.equal(assertCertificationDates({ issueDate: new Date('2024-01-01'), expiryDate: new Date('2023-01-01') }).path, 'expiryDate');
  assert.equal(assertCertificationDates({ issueDate: new Date('2023-01-01'), expiryDate: new Date('2024-01-01') }), null);
});

test('project dates and compensation/currency rules', () => {
  assert.equal(assertProjectDates({ startDate: new Date('2024-05-01'), endDate: new Date('2024-01-01') }).path, 'endDate');
  assert.equal(assertPreferenceCompensation({ minimumCompensation: 1000, currency: 'INR' }), null);
  assert.equal(assertPreferenceCompensation({ minimumCompensation: 1000 }).path, 'currency');
  assert.equal(assertPreferenceCompensation({ minimumCompensation: null }), null);
});

test('education schema strips server-owned fields', () => {
  const parsed = createEducationSchema.parse({
    institution: 'IIT',
    degree: 'B.Tech',
    userId: 'attacker',
    id: 'forged',
    createdAt: '2020-01-01',
  });
  assert.deepEqual(Object.keys(parsed).sort(), ['degree', 'institution']);
});

test('education update accepts partial input', () => {
  assert.deepEqual(updateEducationSchema.parse({ degree: 'M.Tech' }), { degree: 'M.Tech' });
});

test('skill names are whitespace-normalised but case preserved', () => {
  assert.equal(normalizeSkillName('  Node   .js '), 'Node .js');
  assert.equal(normalizeSkillName('Python'), 'Python');
});
