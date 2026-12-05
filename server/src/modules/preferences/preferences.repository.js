const preferenceSelect = Object.freeze({
  id: true,
  interestedDomains: true,
  desiredRoles: true,
  engagementType: true,
  preferredLocations: true,
  workMode: true,
  minimumCompensation: true,
  currency: true,
  companySize: true,
  fundingStage: true,
  preferredTechnologies: true,
  createdAt: true,
  updatedAt: true,
});

export function createPreferencesRepository({ prisma }) {
  return Object.freeze({
    async findByUserId(userId) {
      return prisma.careerPreference.findUnique({ where: { userId }, select: preferenceSelect });
    },

    async upsert(userId, data) {
      return prisma.careerPreference.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
        select: preferenceSelect,
      });
    },
  });
}
