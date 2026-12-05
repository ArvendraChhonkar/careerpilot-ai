// `readme` is intentionally excluded from list responses; it is returned only
// when a single imported repository is requested.
export const githubRepositorySelect = Object.freeze({
  id: true,
  repoId: true,
  name: true,
  fullName: true,
  description: true,
  htmlUrl: true,
  languages: true,
  topics: true,
  stars: true,
  forks: true,
  pushedAt: true,
  userRole: true,
  contributions: true,
  userConfirmedAt: true,
  projectId: true,
  createdAt: true,
  updatedAt: true,
});

export const githubRepositoryDetailSelect = Object.freeze({
  ...githubRepositorySelect,
  readme: true,
});

// GitHub ids are stored as BigInt (they exceed 32-bit range) but JSON cannot
// serialize BigInt, so every row is normalised on the way out.
export function toGitHubRepositoryResponse(row) {
  if (!row) return null;
  return { ...row, repoId: row.repoId === null || row.repoId === undefined ? row.repoId : String(row.repoId) };
}

export function createGitHubRepositoryRepository({ prisma }) {
  return Object.freeze({
    async list(userId) {
      return prisma.gitHubRepository.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        select: githubRepositorySelect,
      });
    },

    async findById(userId, id) {
      return prisma.gitHubRepository.findFirst({
        where: { id, userId },
        select: githubRepositoryDetailSelect,
      });
    },

    async findByRepoId(userId, repoId) {
      return prisma.gitHubRepository.findUnique({
        where: { userId_repoId: { userId, repoId } },
        select: githubRepositoryDetailSelect,
      });
    },

    // Re-importing the same repository refreshes its facts but preserves the
    // user's confirmed role and contributions.
    async upsert(userId, data) {
      return prisma.gitHubRepository.upsert({
        where: { userId_repoId: { userId, repoId: data.repoId } },
        create: { userId, ...data },
        update: {
          name: data.name,
          fullName: data.fullName,
          description: data.description,
          htmlUrl: data.htmlUrl,
          languages: data.languages,
          topics: data.topics,
          stars: data.stars,
          forks: data.forks,
          pushedAt: data.pushedAt,
          readme: data.readme,
        },
        select: githubRepositoryDetailSelect,
      });
    },

    async confirm(userId, id, data) {
      const owned = await prisma.gitHubRepository.findFirst({ where: { id, userId }, select: { id: true } });
      if (!owned) return null;
      return prisma.gitHubRepository.update({
        where: { id },
        data: { ...data, userConfirmedAt: new Date() },
        select: githubRepositoryDetailSelect,
      });
    },

    async linkProject(userId, id, projectId) {
      return prisma.gitHubRepository.update({
        where: { id },
        data: { projectId },
        select: githubRepositoryDetailSelect,
      });
    },

    async remove(userId, id) {
      const owned = await prisma.gitHubRepository.findFirst({ where: { id, userId }, select: { id: true } });
      if (!owned) return false;
      await prisma.gitHubRepository.delete({ where: { id } });
      return true;
    },
  });
}
