const DEFAULT_BASE_URL = 'https://api.github.com';
const README_LIMIT_BYTES = 200_000;

export class GitHubApiError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'GitHubApiError';
    this.kind = kind; // 'not_found' | 'rate_limited' | 'unavailable' | 'invalid'
  }
}

// Minimal read-only GitHub client: public repositories only, a hard timeout on
// every request, and an in-memory cache so repeated imports do not burn the
// unauthenticated rate limit. No user credentials are involved.
export function createGitHubClient({
  fetchImpl = globalThis.fetch,
  token,
  baseUrl = DEFAULT_BASE_URL,
  cacheTtlMs = 10 * 60 * 1000,
  timeoutMs = 8000,
  now = () => Date.now(),
  userAgent = 'careerpilot-ai',
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  const cache = new Map();

  function headers(extra = {}) {
    const base = { Accept: 'application/vnd.github+json', 'User-Agent': userAgent };
    // A token is optional; when present it only raises the rate limit.
    if (token) base.Authorization = `Bearer ${token}`;
    return { ...base, ...extra };
  }

  async function request(url, { accept } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        headers: headers(accept ? { Accept: accept } : {}),
        signal: controller.signal,
        redirect: 'follow',
      });

      if (response.status === 404) throw new GitHubApiError('not_found', 'Repository not found');
      if (response.status === 403 || response.status === 429) {
        // GitHub reports exhausted quota with 403 + remaining: 0, or 429.
        const remaining = response.headers.get('x-ratelimit-remaining');
        if (response.status === 429 || remaining === '0') {
          throw new GitHubApiError('rate_limited', 'GitHub rate limit reached');
        }
        throw new GitHubApiError('unavailable', 'GitHub rejected the request');
      }
      if (!response.ok) throw new GitHubApiError('unavailable', 'GitHub is unavailable');
      return response;
    } catch (error) {
      if (error instanceof GitHubApiError) throw error;
      if (error?.name === 'AbortError') throw new GitHubApiError('unavailable', 'GitHub request timed out');
      throw new GitHubApiError('unavailable', 'GitHub could not be reached');
    } finally {
      clearTimeout(timer);
    }
  }

  function cached(key, load) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now()) return hit.value;
    const value = load();
    cache.set(key, { expiresAt: now() + cacheTtlMs, value });
    // A rejected load must not be cached as a permanent failure.
    value.catch(() => cache.delete(key));
    return value;
  }

  return Object.freeze({
    async listPublicRepositories(username) {
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(username)) {
        throw new GitHubApiError('invalid', 'Invalid GitHub username');
      }
      return cached(`repos:${username}`, async () => {
        const response = await request(`${baseUrl}/users/${encodeURIComponent(username)}/repos?per_page=100&sort=updated&type=owner`);
        const repos = await response.json();
        if (!Array.isArray(repos)) throw new GitHubApiError('unavailable', 'Unexpected GitHub response');
        return repos.map((repo) => ({
          repoId: repo.id,
          name: repo.name,
          fullName: repo.full_name,
          description: repo.description,
          htmlUrl: repo.html_url,
          languagesUrl: repo.languages_url,
          topics: Array.isArray(repo.topics) ? repo.topics : [],
          stars: repo.stargazers_count ?? 0,
          forks: repo.forks_count ?? 0,
          pushedAt: repo.pushed_at ? new Date(repo.pushed_at) : null,
          isPrivate: Boolean(repo.private),
        }));
      });
    },

    async getLanguages(languagesUrl) {
      if (!languagesUrl) return [];
      return cached(`lang:${languagesUrl}`, async () => {
        const response = await request(languagesUrl);
        const data = await response.json();
        return Object.keys(data ?? {}).sort();
      });
    },

    // READMEs are fetched as raw markdown and truncated: they can be large and
    // the body is only ever shown to the owner who imported the repository.
    async getReadme(fullName) {
      return cached(`readme:${fullName}`, async () => {
        try {
          const response = await fetchImpl(`${baseUrl}/repos/${fullName}/readme`, {
            headers: headers({ Accept: 'application/vnd.github.raw' }),
            redirect: 'follow',
          });
          if (!response.ok) return null;
          const text = await response.text();
          return text.slice(0, README_LIMIT_BYTES);
        } catch {
          return null;
        }
      });
    },
  });
}
