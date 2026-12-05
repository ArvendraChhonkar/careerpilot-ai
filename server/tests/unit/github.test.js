import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createGitHubClient, GitHubApiError } from '../../src/modules/github/github-client.js';
import { parseRepositoryReference } from '../../src/modules/github/github.validation.js';
import { buildKnowledgeTestApp, seedUser, bearerFor, createStubGitHubClient } from './helpers/knowledge-test-app.js';

// A fetch stand-in: maps URL substrings to canned responses and records calls,
// so no test ever reaches the network.
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, init });
    for (const [fragment, response] of Object.entries(routes)) {
      if (url.includes(fragment)) {
        if (typeof response === 'function') return response(url, init);
        return response;
      }
    }
    return new Response('not found', { status: 404 });
  };
  impl.calls = calls;
  return impl;
}

const jsonResponse = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', ...headers },
});

test('repository references accept URLs, short form and reject junk', () => {
  assert.deepEqual(parseRepositoryReference('https://github.com/owner/repo'), { owner: 'owner', name: 'repo' });
  assert.deepEqual(parseRepositoryReference('github.com/owner/repo.git'), { owner: 'owner', name: 'repo' });
  assert.deepEqual(parseRepositoryReference('owner/repo'), { owner: 'owner', name: 'repo' });
  assert.equal(parseRepositoryReference('not a repo'), null);
  assert.equal(parseRepositoryReference('https://gitlab.com/a/b'), null);
  assert.equal(parseRepositoryReference(''), null);
});

test('client rejects an invalid username without a network call', async () => {
  const fetch = fakeFetch({});
  const client = createGitHubClient({ fetchImpl: fetch });
  await assert.rejects(() => client.listPublicRepositories('bad name!'), (error) => error.kind === 'invalid');
  assert.equal(fetch.calls.length, 0);
});

test('client maps repository fields and filters nothing private at this layer', async () => {
  const fetch = fakeFetch({
    '/users/octocat/repos': jsonResponse([{
      id: 1, name: 'hello', full_name: 'octocat/hello', description: 'd', html_url: 'https://github.com/octocat/hello',
      languages_url: 'https://api.github.com/repos/octocat/hello/languages', topics: ['demo'],
      stargazers_count: 5, forks_count: 2, pushed_at: '2024-01-01T00:00:00Z', private: false,
    }]),
  });
  const client = createGitHubClient({ fetchImpl: fetch });
  const repos = await client.listPublicRepositories('octocat');
  assert.equal(repos.length, 1);
  assert.equal(repos[0].fullName, 'octocat/hello');
  assert.equal(repos[0].stars, 5);
  assert.ok(repos[0].pushedAt instanceof Date);
});

test('client reports not_found, rate_limited and unavailable distinctly', async () => {
  const notFound = createGitHubClient({ fetchImpl: fakeFetch({ '/users/x/repos': new Response('', { status: 404 }) }) });
  await assert.rejects(() => notFound.listPublicRepositories('x'), (error) => error.kind === 'not_found');

  const rateLimited = createGitHubClient({
    fetchImpl: fakeFetch({ '/users/y/repos': jsonResponse({}, 403, { 'x-ratelimit-remaining': '0' }) }),
  });
  await assert.rejects(() => rateLimited.listPublicRepositories('y'), (error) => error.kind === 'rate_limited');

  const unavailable = createGitHubClient({ fetchImpl: fakeFetch({ '/users/z/repos': jsonResponse({}, 500) }) });
  await assert.rejects(() => unavailable.listPublicRepositories('z'), (error) => error.kind === 'unavailable');
});

test('a network failure becomes a safe unavailable error', async () => {
  const client = createGitHubClient({ fetchImpl: async () => { throw new Error('ECONNREFUSED 8.8.8.8'); } });
  await assert.rejects(
    () => client.listPublicRepositories('someone'),
    (error) => error instanceof GitHubApiError && error.kind === 'unavailable' && !error.message.includes('8.8.8.8'),
  );
});

test('requests are cached so repeated browsing does not hit the API twice', async () => {
  const fetch = fakeFetch({ '/users/cache/repos': jsonResponse([]) });
  const client = createGitHubClient({ fetchImpl: fetch });
  await client.listPublicRepositories('cache');
  await client.listPublicRepositories('cache');
  assert.equal(fetch.calls.length, 1);
});

test('cache entries expire', async () => {
  let clock = 1_000;
  // A factory per call: a Response body can only be read once.
  const fetch = fakeFetch({ '/users/exp/repos': () => jsonResponse([]) });
  const client = createGitHubClient({ fetchImpl: fetch, cacheTtlMs: 100, now: () => clock });
  await client.listPublicRepositories('exp');
  clock += 500;
  await client.listPublicRepositories('exp');
  assert.equal(fetch.calls.length, 2);
});

// --- API-level ------------------------------------------------------------

async function setup(clientOverrides) {
  const harness = buildKnowledgeTestApp({ githubClient: createStubGitHubClient(clientOverrides) });
  const alice = await seedUser(harness.prisma, { email: 'alice-gh@example.test' });
  const bob = await seedUser(harness.prisma, { email: 'bob-gh@example.test' });
  return { ...harness, aliceAuth: bearerFor(alice), bobAuth: bearerFor(bob) };
}

const repo = {
  repoId: 101,
  name: 'careerpilot',
  fullName: 'octocat/careerpilot',
  description: 'A demo',
  htmlUrl: 'https://github.com/octocat/careerpilot',
  languagesUrl: 'https://api.github.com/repos/octocat/careerpilot/languages',
  topics: ['node'],
  stars: 7,
  forks: 1,
  pushedAt: new Date('2024-02-01T00:00:00Z'),
  isPrivate: false,
};

test('browsing marks every repository unverified', async () => {
  const { app, aliceAuth } = await setup({ listPublicRepositories: async () => [repo] });
  const response = await request(app).get('/api/github/repos?username=octocat').set('Authorization', aliceAuth);

  assert.equal(response.status, 200);
  assert.equal(response.body.data[0].verified, false);
  assert.match(response.body.data[0].note, /unverified/i);
});

test('browsing rejects a missing or invalid username', async () => {
  const { app, aliceAuth } = await setup();
  const missing = await request(app).get('/api/github/repos').set('Authorization', aliceAuth);
  assert.equal(missing.status, 400);
  const invalid = await request(app).get('/api/github/repos?username=bad%20name').set('Authorization', aliceAuth);
  assert.equal(invalid.status, 400);
});

test('importing a public repository stores metadata and user claims separately', async () => {
  const { app, aliceAuth } = await setup({
    listPublicRepositories: async () => [repo],
    getLanguages: async () => ['JavaScript', 'Shell'],
    getReadme: async () => '# CareerPilot',
  });

  const response = await request(app).post('/api/github/import').set('Authorization', aliceAuth)
    .send({ repository: 'https://github.com/octocat/careerpilot', userRole: 'Backend lead', contributions: 'Built the API' });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.fullName, 'octocat/careerpilot');
  assert.deepEqual(response.body.data.languages, ['JavaScript', 'Shell']);
  assert.equal(response.body.data.stars, 7);
  assert.equal(response.body.data.userRole, 'Backend lead');
  assert.ok(response.body.data.userConfirmedAt);
});

test('importing without claims leaves the repository unconfirmed', async () => {
  const { app, aliceAuth } = await setup({ listPublicRepositories: async () => [repo] });
  const response = await request(app).post('/api/github/import').set('Authorization', aliceAuth)
    .send({ repository: 'octocat/careerpilot' });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.userRole, null);
  assert.equal(response.body.data.userConfirmedAt, null);
});

test('importing an unknown or private repository is a controlled 404', async () => {
  const { app, aliceAuth } = await setup({ listPublicRepositories: async () => [] });
  const response = await request(app).post('/api/github/import').set('Authorization', aliceAuth)
    .send({ repository: 'octocat/does-not-exist' });
  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, 'REPOSITORY_NOT_FOUND');
});

test('GitHub rate limits surface as 429 and outages as 502', async () => {
  const limited = await setup({ listPublicRepositories: async () => { throw new GitHubApiError('rate_limited', 'x'); } });
  const rateResponse = await request(limited.app).get('/api/github/repos?username=octocat').set('Authorization', limited.aliceAuth);
  assert.equal(rateResponse.status, 429);
  assert.equal(rateResponse.body.error.code, 'GITHUB_RATE_LIMITED');

  // Upstream gateway failures are reported as 502 (bad gateway) rather than 503,
  // because this API itself is still healthy: the dependency is not.
  const down = await setup({ listPublicRepositories: async () => { throw new GitHubApiError('unavailable', 'x'); } });
  const downResponse = await request(down.app).get('/api/github/repos?username=octocat').set('Authorization', down.aliceAuth);
  assert.equal(downResponse.status, 502);
  assert.equal(downResponse.body.error.code, 'GITHUB_UNAVAILABLE');
});

test('imported repositories are isolated per user', async () => {
  const { app, aliceAuth, bobAuth } = await setup({ listPublicRepositories: async () => [repo] });
  await request(app).post('/api/github/import').set('Authorization', aliceAuth).send({ repository: 'octocat/careerpilot' }).expect(201);

  const bobList = await request(app).get('/api/github/imported').set('Authorization', bobAuth);
  assert.deepEqual(bobList.body.data, []);

  const aliceList = await request(app).get('/api/github/imported').set('Authorization', aliceAuth);
  assert.equal(aliceList.body.data.length, 1);
});

test('confirming claims updates only the caller\'s repository', async () => {
  const { app, aliceAuth, bobAuth } = await setup({ listPublicRepositories: async () => [repo] });
  const imported = await request(app).post('/api/github/import').set('Authorization', aliceAuth)
    .send({ repository: 'octocat/careerpilot' });

  const confirmed = await request(app).patch(`/api/github/imported/${imported.body.data.id}`)
    .set('Authorization', aliceAuth).send({ userRole: 'Maintainer', contributions: 'Schema design' });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.data.userRole, 'Maintainer');

  const bobAttempt = await request(app).patch(`/api/github/imported/${imported.body.data.id}`)
    .set('Authorization', bobAuth).send({ userRole: 'Hijacked' });
  assert.equal(bobAttempt.status, 404);
});

test('deleting an imported repository is ownership-scoped', async () => {
  const { app, aliceAuth, bobAuth } = await setup({ listPublicRepositories: async () => [repo] });
  const imported = await request(app).post('/api/github/import').set('Authorization', aliceAuth)
    .send({ repository: 'octocat/careerpilot' });

  await request(app).delete(`/api/github/imported/${imported.body.data.id}`).set('Authorization', bobAuth).expect(404);
  await request(app).delete(`/api/github/imported/${imported.body.data.id}`).set('Authorization', aliceAuth).expect(204);
});
