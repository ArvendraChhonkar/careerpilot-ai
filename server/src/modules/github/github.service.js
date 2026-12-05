import { HttpError } from '../../utils/http-errors.js';
import { GitHubApiError } from './github-client.js';
import { parseRepositoryReference } from './github.validation.js';
import { toGitHubRepositoryResponse } from './github.repository.js';

function translate(error) {
  if (!(error instanceof GitHubApiError)) return error;
  if (error.kind === 'not_found') {
    return new HttpError(404, 'REPOSITORY_NOT_FOUND', 'That public repository could not be found.');
  }
  if (error.kind === 'invalid') {
    return new HttpError(400, 'INVALID_GITHUB_USER', 'Enter a valid GitHub username.');
  }
  if (error.kind === 'rate_limited') {
    return new HttpError(429, 'GITHUB_RATE_LIMITED', 'GitHub rate limit reached. Try again later.');
  }
  // 502, not 503: this API is healthy; the upstream dependency is not.
  return new HttpError(502, 'GITHUB_UNAVAILABLE', 'GitHub is temporarily unavailable.');
}

export function createGitHubService({ repository, client }) {
  async function listForUsername(username) {
    try {
      const repos = await client.listPublicRepositories(username);
      return repos.filter((repo) => !repo.isPrivate);
    } catch (error) {
      throw translate(error);
    }
  }

  return Object.freeze({
    // Browsing only: returns metadata with an explicit unverified marker so the
    // client cannot present imported facts as confirmed user contributions.
    async browse(username) {
      const repos = await listForUsername(username);
      return repos.map((repo) => ({
        repoId: repo.repoId,
        name: repo.name,
        fullName: repo.fullName,
        description: repo.description,
        htmlUrl: repo.htmlUrl,
        topics: repo.topics,
        stars: repo.stars,
        forks: repo.forks,
        pushedAt: repo.pushedAt,
        verified: false,
        note: 'Repository facts are unverified until you confirm your own role and contributions.',
      }));
    },

    async import(userId, input) {
      const reference = parseRepositoryReference(input.repository);
      if (!reference) {
        throw new HttpError(400, 'INVALID_REPOSITORY_REFERENCE', 'Provide a GitHub username/repository or a github.com URL.');
      }

      const repos = await listForUsername(reference.owner);
      const match = repos.find((repo) => repo.name.toLowerCase() === reference.name.toLowerCase());
      if (!match) {
        throw new HttpError(404, 'REPOSITORY_NOT_FOUND', 'That public repository could not be found for this user.');
      }

      const [languages, readme] = await Promise.all([
        client.getLanguages(match.languagesUrl).catch(() => []),
        client.getReadme(match.fullName),
      ]);

      try {
        const stored = await repository.upsert(userId, {
          repoId: BigInt(match.repoId),
          name: match.name,
          fullName: match.fullName,
          description: match.description,
          htmlUrl: match.htmlUrl,
          languages,
          topics: match.topics,
          stars: match.stars,
          forks: match.forks,
          pushedAt: match.pushedAt,
          readme,
          userRole: input.userRole ?? null,
          contributions: input.contributions ?? null,
          ...(input.userRole || input.contributions ? { userConfirmedAt: new Date() } : {}),
        });
        return toGitHubRepositoryResponse(stored);
      } catch (error) {
        throw translate(error);
      }
    },

    async listImported(userId) {
      return (await repository.list(userId)).map(toGitHubRepositoryResponse);
    },

    async getImported(userId, id) {
      const record = await repository.findById(userId, id);
      if (!record) throw new HttpError(404, 'NOT_FOUND', 'Imported repository not found.');
      return toGitHubRepositoryResponse(record);
    },

    async confirm(userId, id, data) {
      const updated = await repository.confirm(userId, id, data);
      if (!updated) throw new HttpError(404, 'NOT_FOUND', 'Imported repository not found.');
      return toGitHubRepositoryResponse(updated);
    },

    async remove(userId, id) {
      const removed = await repository.remove(userId, id);
      if (!removed) throw new HttpError(404, 'NOT_FOUND', 'Imported repository not found.');
    },
  });
}
