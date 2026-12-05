import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greenhouseProvider } from '../../src/modules/discovery/ats/greenhouse.provider.js';
import { leverProvider } from '../../src/modules/discovery/ats/lever.provider.js';
import { ashbyProvider } from '../../src/modules/discovery/ats/ashby.provider.js';
import { detectATS, getATSProvider, listATSProviders } from '../../src/modules/discovery/ats/index.js';
import {
  inferEmploymentType,
  inferWorkMode,
  inferCountry,
  normalizedJobSchema,
  sanitizeHtml,
  stripHtml,
} from '../../src/modules/discovery/ats/normalize.js';

// --- detection -----------------------------------------------------------

test('careers URLs are mapped to the right ATS', () => {
  assert.deepEqual(detectATS('https://boards.greenhouse.io/stripe'), { name: 'GREENHOUSE', boardToken: 'stripe' });
  assert.deepEqual(detectATS('https://job-boards.greenhouse.io/acme'), { name: 'GREENHOUSE', boardToken: 'acme' });
  assert.deepEqual(detectATS('https://jobs.lever.co/leverdemo'), { name: 'LEVER', boardToken: 'leverdemo' });
  assert.deepEqual(detectATS('https://jobs.ashbyhq.com/ramp'), { name: 'ASHBY', boardToken: 'ramp' });
  assert.equal(detectATS('https://example.com/careers'), null);
  assert.equal(detectATS(''), null);
  assert.equal(getATSProvider('nope'), null);
  assert.deepEqual(listATSProviders(), ['GREENHOUSE', 'LEVER', 'ASHBY']);
});

test('endpoint URLs use the documented public APIs and honour regions', () => {
  assert.equal(greenhouseProvider.jobsEndpoint('acme'), 'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true');
  assert.match(greenhouseProvider.jobsEndpoint('acme', 'eu'), /boards-api\.eu\.greenhouse\.io/);
  assert.equal(leverProvider.jobsEndpoint('acme'), 'https://api.lever.co/v0/postings/acme?mode=json');
  assert.match(leverProvider.jobsEndpoint('acme', 'eu'), /api\.eu\.lever\.co/);
  assert.match(leverProvider.jobsEndpoint('acme', 'global', { skip: 10, limit: 5 }), /skip=10/);
  assert.equal(ashbyProvider.jobsEndpoint('acme'), 'https://api.ashbyhq.com/posting-api/job-board/acme');
});

// --- normalization -------------------------------------------------------

test('Greenhouse payloads normalize, including escaped HTML content', () => {
  const [job] = greenhouseProvider.normalizeBoard({
    jobs: [{
      id: 42,
      title: 'Machine Learning Intern',
      location: { name: 'Bengaluru, India' },
      absolute_url: 'https://stripe.com/jobs/search?gh_jid=42',
      first_published: '2026-11-01T10:00:00-05:00',
      departments: [{ name: 'Research' }],
      content: '<p>Build <b>models</b></p><script>alert(1)</script>',
    }],
  }, { boardToken: 'stripe' });

  assert.equal(job.externalId, '42');
  assert.equal(job.employmentType, 'INTERNSHIP');
  assert.equal(job.country, 'India');
  assert.equal(job.department, 'Research');
  assert.match(job.description, /Build models/);
  assert.doesNotMatch(job.descriptionHtml ?? '', /<script/i, 'script tags are stripped from stored HTML');
  assert.equal(normalizedJobSchema.safeParse(job).success, true);
});

test('Greenhouse jobs missing an id or title are dropped, not thrown', () => {
  const jobs = greenhouseProvider.normalizeBoard({ jobs: [{ id: 1 }, { title: 'No id' }, { id: 2, title: 'Ok' }] }, { boardToken: 'x' });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Ok');
});

test('an empty Greenhouse board yields no jobs', () => {
  assert.deepEqual(greenhouseProvider.normalizeBoard({ jobs: [] }, { boardToken: 'x' }), []);
  assert.deepEqual(greenhouseProvider.normalizeBoard({}, { boardToken: 'x' }), []);
});

test('Lever payloads normalize with epoch dates and structured lists', () => {
  const [job] = leverProvider.normalizeBoard([{
    id: 'abc-123',
    text: 'Backend Engineer Intern',
    categories: { department: 'Engineering', location: 'Remote - India', commitment: 'Internship' },
    createdAt: 1788199939703,
    hostedUrl: 'https://jobs.lever.co/acme/abc-123',
    description: '<p>Description</p>',
    descriptionPlain: 'Description',
    lists: [
      { text: 'Requirements', content: ['Node.js', 'PostgreSQL'] },
      { text: 'Responsibilities', content: ['Build APIs'] },
    ],
    workplaceType: 'remote',
  }], { boardToken: 'acme' });

  assert.equal(job.externalId, 'abc-123');
  assert.equal(job.employmentType, 'INTERNSHIP');
  assert.equal(job.workMode, 'REMOTE');
  assert.deepEqual(job.requirements, ['Node.js', 'PostgreSQL']);
  assert.deepEqual(job.responsibilities, ['Build APIs']);
  assert.ok(job.publishedAt instanceof Date);
  assert.equal(normalizedJobSchema.safeParse(job).success, true);
});

test('Lever returns a bare array; a non-array response yields nothing', () => {
  assert.deepEqual(leverProvider.normalizeBoard({ jobs: [] }, { boardToken: 'x' }), []);
  assert.deepEqual(leverProvider.normalizeBoard(null, { boardToken: 'x' }), []);
});

test('Ashby uses workplaceType, not isRemote, for the work mode', () => {
  const jobs = ashbyProvider.normalizeBoard({
    jobs: [
      { id: 'a', title: 'Engineer', location: 'New York, NY', isRemote: true, workplaceType: 'Hybrid', publishedAt: '2026-04-07T00:00:00Z' },
      { id: 'b', title: 'Engineer', location: 'Remote', isRemote: true, workplaceType: 'Remote' },
      { id: 'c', title: 'Engineer', location: 'London', workplaceType: 'OnSite' },
    ],
  }, { boardToken: 'acme' });

  assert.deepEqual(jobs.map((job) => job.workMode), ['HYBRID', 'REMOTE', 'ONSITE']);
});

test('Ashby unlisted postings are excluded', () => {
  const jobs = ashbyProvider.normalizeBoard({
    jobs: [
      { id: 'listed', title: 'Public Role', isListed: true },
      { id: 'hidden', title: 'Internal Role', isListed: false },
    ],
  }, { boardToken: 'acme' });

  assert.deepEqual(jobs.map((job) => job.externalId), ['listed']);
});

test('an empty Ashby board yields no jobs', () => {
  assert.deepEqual(ashbyProvider.normalizeBoard({ jobs: [] }, { boardToken: 'x' }), []);
  assert.deepEqual(ashbyProvider.normalizeBoard({}, { boardToken: 'x' }), []);
});

// --- inference -----------------------------------------------------------

test('employment type is inferred conservatively', () => {
  assert.equal(inferEmploymentType('Software Engineering Intern'), 'INTERNSHIP');
  assert.equal(inferEmploymentType('Research Intern'), 'INTERNSHIP');
  assert.equal(inferEmploymentType('Machine Learning Scientist'), 'RESEARCH');
  assert.equal(inferEmploymentType('Backend Developer'), 'UNKNOWN');
  assert.equal(inferEmploymentType('Backend Developer', 'Regular Full Time'), 'FULL_TIME');
  assert.equal(inferEmploymentType('Contractor'), 'CONTRACT');
});

test('work mode prefers explicit data and detects hybrid first', () => {
  assert.equal(inferWorkMode('Remote - India'), 'REMOTE');
  assert.equal(inferWorkMode('Hybrid - Delhi'), 'HYBRID');
  assert.equal(inferWorkMode('Delhi, India'), 'ONSITE');
  assert.equal(inferWorkMode(''), 'UNKNOWN');
  // "Hybrid remote" must not read as fully remote.
  assert.equal(inferWorkMode('Hybrid, remote-friendly'), 'HYBRID');
});

test('country inference is best-effort and returns null when unknown', () => {
  assert.equal(inferCountry('Bengaluru, India'), 'India');
  assert.equal(inferCountry('New York, NY'), 'United States');
  assert.equal(inferCountry('Somewhere odd'), null);
  assert.equal(inferCountry(null), null);
});

test('HTML helpers strip active content and produce readable text', () => {
  const html = '<p>Hello <a href="javascript:alert(1)">link</a></p><iframe src="x"></iframe><img src="y" onerror="alert(1)">';
  const sanitized = sanitizeHtml(html);
  assert.doesNotMatch(sanitized, /javascript:/i);
  assert.doesNotMatch(sanitized, /onerror/i);
  assert.doesNotMatch(sanitized, /<iframe/i);

  assert.equal(stripHtml('<p>One</p><p>Two</p>'), 'One\nTwo');
  assert.equal(stripHtml('A &amp; B'), 'A & B');
  assert.equal(stripHtml(''), '');
});
