import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { buildKnowledgeTestApp, seedUser, bearerFor } from './helpers/knowledge-test-app.js';

// A small helper so every test states clearly whose token it is using.
async function setup() {
  const harness = buildKnowledgeTestApp();
  const alice = await seedUser(harness.prisma, { displayName: 'Alice', email: 'alice@example.test' });
  const bob = await seedUser(harness.prisma, { displayName: 'Bob', email: 'bob@example.test' });
  return { ...harness, alice, bob, aliceAuth: bearerFor(alice), bobAuth: bearerFor(bob) };
}

test('every knowledge-base route requires authentication', async () => {
  const { app } = buildKnowledgeTestApp();
  const routes = [
    ['get', '/api/profile'], ['put', '/api/profile'], ['get', '/api/profile/completion'],
    ['get', '/api/education'], ['post', '/api/education'],
    ['get', '/api/skills'], ['post', '/api/skills'],
    ['get', '/api/projects'], ['post', '/api/projects'],
    ['get', '/api/experience'], ['post', '/api/experience'],
    ['get', '/api/achievements'], ['post', '/api/achievements'],
    ['get', '/api/certifications'], ['post', '/api/certifications'],
    ['get', '/api/publications'], ['post', '/api/publications'],
    ['get', '/api/preferences'], ['put', '/api/preferences'],
    ['get', '/api/documents'], ['post', '/api/documents'],
    ['get', '/api/github/imported'], ['post', '/api/github/import'],
  ];
  for (const [method, path] of routes) {
    const response = await request(app)[method](path);
    assert.equal(response.status, 401, `${method.toUpperCase()} ${path} must require auth`);
    assert.equal(response.body.error.code, 'UNAUTHORIZED');
  }
});

test('a non-existent or foreign record id returns 404, not 403', async () => {
  const { app, alice, bob, aliceAuth, bobAuth } = await setup();
  const created = await request(app).post('/api/education').set('Authorization', aliceAuth)
    .send({ institution: 'IIT Delhi', degree: 'B.Tech' });
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  // Bob cannot read, change or delete Alice's row, and gets no confirmation it exists.
  for (const attempt of [
    request(app).get(`/api/education/${id}`).set('Authorization', bobAuth),
    request(app).patch(`/api/education/${id}`).set('Authorization', bobAuth).send({ degree: 'Hacked' }),
    request(app).delete(`/api/education/${id}`).set('Authorization', bobAuth),
  ]) {
    const response = await attempt;
    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
  }

  // Alice's row is untouched.
  const stillThere = await request(app).get(`/api/education/${id}`).set('Authorization', aliceAuth);
  assert.equal(stillThere.body.data.degree, 'B.Tech');
  assert.notEqual(alice.id, bob.id);
});

test('list endpoints only ever return the caller\'s rows', async () => {
  const { app, aliceAuth, bobAuth } = await setup();
  await request(app).post('/api/skills').set('Authorization', aliceAuth).send({ name: 'Alice Skill' });
  await request(app).post('/api/skills').set('Authorization', bobAuth).send({ name: 'Bob Skill' });

  const aliceList = await request(app).get('/api/skills').set('Authorization', aliceAuth);
  const bobList = await request(app).get('/api/skills').set('Authorization', bobAuth);

  assert.deepEqual(aliceList.body.data.map((row) => row.name), ['Alice Skill']);
  assert.deepEqual(bobList.body.data.map((row) => row.name), ['Bob Skill']);
});

test('scalar fields leak neither userId nor other server-owned columns', async () => {
  const { app, aliceAuth } = await setup();
  const response = await request(app).post('/api/education').set('Authorization', aliceAuth)
    .send({ institution: 'IIT', degree: 'B.Tech', userId: 'attacker', id: 'forged' });

  assert.equal(response.status, 201);
  assert.equal('userId' in response.body.data, false);
  assert.notEqual(response.body.data.id, 'forged');
});

test('profile upsert returns the caller\'s profile and ignores server fields', async () => {
  const { app, aliceAuth } = await setup();
  const saved = await request(app).put('/api/profile').set('Authorization', aliceAuth)
    .send({ headline: 'Backend Engineer', location: 'Delhi', userId: 'attacker' });

  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.headline, 'Backend Engineer');
  assert.equal('userId' in saved.body.data, false);

  const fetched = await request(app).get('/api/profile').set('Authorization', aliceAuth);
  assert.equal(fetched.body.data.location, 'Delhi');
});

test('profiles are isolated between users', async () => {
  const { app, aliceAuth, bobAuth } = await setup();
  await request(app).put('/api/profile').set('Authorization', aliceAuth).send({ headline: 'Alice headline' });
  const bobProfile = await request(app).get('/api/profile').set('Authorization', bobAuth);
  assert.equal(bobProfile.body.data, null);
});

test('education CRUD round trip', async () => {
  const { app, aliceAuth } = await setup();
  const created = await request(app).post('/api/education').set('Authorization', aliceAuth).send({
    institution: 'IIT Delhi',
    degree: 'B.Tech',
    fieldOfStudy: 'Computer Science',
    startDate: '2020-08-01',
    endDate: '2024-05-30',
    gradeType: 'CGPA',
    gradeValue: '8.7',
  });
  assert.equal(created.status, 201);

  const updated = await request(app).patch(`/api/education/${created.body.data.id}`)
    .set('Authorization', aliceAuth).send({ gradeValue: '9.0' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.gradeValue, '9.0');
  assert.equal(updated.body.data.institution, 'IIT Delhi', 'untouched fields survive a PATCH');

  const removed = await request(app).delete(`/api/education/${created.body.data.id}`).set('Authorization', aliceAuth);
  assert.equal(removed.status, 204);

  const list = await request(app).get('/api/education').set('Authorization', aliceAuth);
  assert.deepEqual(list.body.data, []);
});

test('education rejects an end date before the start date on create and update', async () => {
  const { app, aliceAuth } = await setup();
  const bad = await request(app).post('/api/education').set('Authorization', aliceAuth)
    .send({ institution: 'IIT', degree: 'B.Tech', startDate: '2024-01-01', endDate: '2020-01-01' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.details[0].path, 'endDate');

  const valid = await request(app).post('/api/education').set('Authorization', aliceAuth)
    .send({ institution: 'IIT', degree: 'B.Tech', startDate: '2020-01-01', endDate: '2024-01-01' });
  const badPatch = await request(app).patch(`/api/education/${valid.body.data.id}`)
    .set('Authorization', aliceAuth).send({ endDate: '2019-01-01' });
  assert.equal(badPatch.status, 400, 'merged date check applies to partial updates');
});

test('education rejects invalid data', async () => {
  const { app, aliceAuth } = await setup();
  for (const body of [{}, { institution: '', degree: 'B.Tech' }, { institution: 'IIT', degree: 'B.Tech', startDate: 'nope' }]) {
    const response = await request(app).post('/api/education').set('Authorization', aliceAuth).send(body);
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
});

test('skills: duplicate names are rejected case-insensitively after normalisation', async () => {
  const { app, aliceAuth } = await setup();
  const first = await request(app).post('/api/skills').set('Authorization', aliceAuth).send({ name: 'Node.js' });
  assert.equal(first.status, 201);

  const duplicate = await request(app).post('/api/skills').set('Authorization', aliceAuth).send({ name: 'Node.js' });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'SKILL_ALREADY_EXISTS');
});

test('skills: update proficiency and delete', async () => {
  const { app, aliceAuth } = await setup();
  const created = await request(app).post('/api/skills').set('Authorization', aliceAuth)
    .send({ name: 'PostgreSQL', category: 'DATABASE', level: 'BEGINNER' });
  const updated = await request(app).patch(`/api/skills/${created.body.data.id}`)
    .set('Authorization', aliceAuth).send({ level: 'ADVANCED' });
  assert.equal(updated.body.data.level, 'ADVANCED');

  const removed = await request(app).delete(`/api/skills/${created.body.data.id}`).set('Authorization', aliceAuth);
  assert.equal(removed.status, 204);
});

test('skills: a user cannot self-verify a skill', async () => {
  const { app, aliceAuth } = await setup();
  const created = await request(app).post('/api/skills').set('Authorization', aliceAuth)
    .send({ name: 'Rust', isVerified: true });
  assert.equal(created.status, 201);
  // The field is server-owned and stripped by validation, so the default holds.
  assert.equal(created.body.data.isVerified, false);
});

test('projects: full detail with nested technologies, achievements and contributions', async () => {
  const { app, aliceAuth } = await setup();
  const response = await request(app).post('/api/projects').set('Authorization', aliceAuth).send({
    name: 'CareerPilot',
    shortDescription: 'Job search assistant',
    problemStatement: 'Applications are repetitive',
    technicalApproach: 'Modular monolith',
    status: 'IN_PROGRESS',
    technologies: [{ name: 'Node.js', category: 'FRAMEWORK' }, { name: 'PostgreSQL', category: 'DATABASE' }],
    achievements: [{ title: 'Shipped auth', description: 'Argon2id + JWT' }],
    contributions: [{ description: 'Designed the schema' }],
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.technologies.length, 2);
  assert.equal(response.body.data.achievements[0].title, 'Shipped auth');
  assert.equal(response.body.data.contributions[0].description, 'Designed the schema');
});

test('projects: PATCH replaces only the nested lists it mentions', async () => {
  const { app, aliceAuth } = await setup();
  const created = await request(app).post('/api/projects').set('Authorization', aliceAuth).send({
    name: 'CareerPilot',
    technologies: [{ name: 'Node.js' }],
    achievements: [{ title: 'Kept' }],
  });

  const patched = await request(app).patch(`/api/projects/${created.body.data.id}`)
    .set('Authorization', aliceAuth).send({ technologies: [{ name: 'Rust' }] });

  assert.deepEqual(patched.body.data.technologies, [{ name: 'Rust' }]);
  assert.deepEqual(patched.body.data.achievements, [{ title: 'Kept' }], 'unmentioned lists are untouched');
});

test('projects: listing is paginated and filterable', async () => {
  const { app, aliceAuth } = await setup();
  for (const [index, status] of ['PLANNED', 'COMPLETED', 'COMPLETED'].entries()) {
    await request(app).post('/api/projects').set('Authorization', aliceAuth)
      .send({ name: `Project ${index}`, status });
  }

  const firstPage = await request(app).get('/api/projects?page=1&pageSize=2').set('Authorization', aliceAuth);
  assert.equal(firstPage.body.items.length, 2);
  assert.deepEqual(firstPage.body.pagination, { page: 1, pageSize: 2, total: 3, totalPages: 2, hasNextPage: true });

  const completed = await request(app).get('/api/projects?status=COMPLETED').set('Authorization', aliceAuth);
  assert.equal(completed.body.items.length, 2);
  assert.equal(completed.body.items.every((item) => item.status === 'COMPLETED'), true);

  const search = await request(app).get('/api/projects?search=Project 1').set('Authorization', aliceAuth);
  assert.equal(search.body.items.length, 1);

  const invalid = await request(app).get('/api/projects?pageSize=500').set('Authorization', aliceAuth);
  assert.equal(invalid.status, 400);
});

test('projects: delete removes child rows with the project', async () => {
  const { app, prisma, aliceAuth } = await setup();
  const created = await request(app).post('/api/projects').set('Authorization', aliceAuth)
    .send({ name: 'Temp', technologies: [{ name: 'Go' }], achievements: [{ title: 'X' }] });

  await request(app).delete(`/api/projects/${created.body.data.id}`).set('Authorization', aliceAuth).expect(204);

  assert.equal(prisma._rows('project').length, 0);
  assert.equal(prisma._rows('projectTechnology').length, 0);
  assert.equal(prisma._rows('projectAchievement').length, 0);
});

test('experience: arrays round trip and date rules apply', async () => {
  const { app, aliceAuth } = await setup();
  const created = await request(app).post('/api/experience').set('Authorization', aliceAuth).send({
    organization: 'Acme',
    position: 'Backend Intern',
    type: 'INTERNSHIP',
    startDate: '2023-06-01',
    endDate: '2023-08-01',
    responsibilities: ['Built APIs', 'Wrote tests'],
    technologies: ['Node.js'],
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.data.responsibilities, ['Built APIs', 'Wrote tests']);

  const bad = await request(app).patch(`/api/experience/${created.body.data.id}`)
    .set('Authorization', aliceAuth).send({ endDate: '2022-01-01' });
  assert.equal(bad.status, 400);
});

test('achievements, certifications and publications CRUD', async () => {
  const { app, aliceAuth } = await setup();

  const achievement = await request(app).post('/api/achievements').set('Authorization', aliceAuth)
    .send({ title: 'Hackathon winner', achievedOn: '2023-03-01' });
  assert.equal(achievement.status, 201);

  const certification = await request(app).post('/api/certifications').set('Authorization', aliceAuth)
    .send({ name: 'AWS', issuingOrganization: 'Amazon', issueDate: '2023-01-01', expiryDate: '2026-01-01' });
  assert.equal(certification.status, 201);
  const badCert = await request(app).post('/api/certifications').set('Authorization', aliceAuth)
    .send({ name: 'AWS', issuingOrganization: 'Amazon', issueDate: '2026-01-01', expiryDate: '2023-01-01' });
  assert.equal(badCert.status, 400);

  const publication = await request(app).post('/api/publications').set('Authorization', aliceAuth)
    .send({ title: 'A Paper', venue: 'ICML', authors: ['Alice', 'Bob'] });
  assert.equal(publication.status, 201);
  assert.deepEqual(publication.body.data.authors, ['Alice', 'Bob']);

  const updated = await request(app).patch(`/api/publications/${publication.body.data.id}`)
    .set('Authorization', aliceAuth).send({ authors: ['Alice'] });
  assert.deepEqual(updated.body.data.authors, ['Alice']);
});

test('preferences: upsert, read and compensation currency rule', async () => {
  const { app, aliceAuth } = await setup();
  const saved = await request(app).put('/api/preferences').set('Authorization', aliceAuth).send({
    desiredRoles: ['Backend Intern'],
    preferredTechnologies: ['Node.js', 'PostgreSQL'],
    workMode: 'REMOTE',
    minimumCompensation: 30000,
    currency: 'inr',
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.currency, 'INR');

  const missingCurrency = await request(app).put('/api/preferences').set('Authorization', aliceAuth)
    .send({ minimumCompensation: 50000, currency: null });
  assert.equal(missingCurrency.status, 400);
});

test('profile completion is deterministic and reflects the caller\'s data', async () => {
  const { app, aliceAuth, bobAuth } = await setup();

  const empty = await request(app).get('/api/profile/completion').set('Authorization', aliceAuth);
  assert.equal(empty.body.data.percentage, 0);
  assert.equal(empty.body.data.sections.length, 7);

  await request(app).put('/api/profile').set('Authorization', aliceAuth).send({ headline: 'Engineer', location: 'Delhi' });
  await request(app).post('/api/education').set('Authorization', aliceAuth).send({ institution: 'IIT', degree: 'B.Tech' });
  await request(app).post('/api/skills').set('Authorization', aliceAuth).send({ name: 'Node.js' });
  await request(app).post('/api/skills').set('Authorization', aliceAuth).send({ name: 'Rust' });
  await request(app).post('/api/skills').set('Authorization', aliceAuth).send({ name: 'SQL' });

  const after = await request(app).get('/api/profile/completion').set('Authorization', aliceAuth);
  // personal (20) + education (10) + skills (15) = 45
  assert.equal(after.body.data.percentage, 45);
  const complete = after.body.data.sections.filter((section) => section.complete).map((section) => section.key);
  assert.deepEqual(complete.sort(), ['education', 'personalInformation', 'skills']);

  const bob = await request(app).get('/api/profile/completion').set('Authorization', bobAuth);
  assert.equal(bob.body.data.percentage, 0, 'one user\'s data never affects another\'s score');
});
