const PROFILE_FIELDS = ['id', 'headline', 'bio', 'phone', 'location', 'portfolioUrl', 'githubUrl', 'linkedinUrl', 'websiteUrl', 'createdAt', 'updatedAt'];

export const profileSelect = Object.freeze(
  Object.fromEntries(PROFILE_FIELDS.map((field) => [field, true])),
);

export function createProfilesRepository({ prisma }) {
  return Object.freeze({
    async findByUserId(userId) {
      return prisma.userProfile.findUnique({ where: { userId }, select: profileSelect });
    },

    // Upsert keeps "create" and "update" on one endpoint; the unique userId
    // guarantees at most one profile per account.
    async upsert(userId, data) {
      return prisma.userProfile.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
        select: profileSelect,
      });
    },
  });
}
