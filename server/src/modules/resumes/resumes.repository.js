// Persistence for resumes: templates, generations and immutable versions.
// Every user-scoped query filters by userId in SQL, never after the fact.

export function createResumeRepository({ prisma, storage }) {
  return Object.freeze({
    // --- templates -----------------------------------------------------

    // Built-ins (userId null) plus the caller's own templates.
    async listTemplates(userId) {
      return prisma.resumeTemplate.findMany({
        where: { isActive: true, OR: [{ isBuiltIn: true }, { userId }] },
        orderBy: [{ isBuiltIn: 'desc' }, { name: 'asc' }],
      });
    },

    // A template is readable if it is built-in or owned by the caller.
    async findTemplate(userId, id) {
      const template = await prisma.resumeTemplate.findUnique({ where: { id } });
      if (!template || !template.isActive) return null;
      if (template.isBuiltIn) return template;
      return template.userId === userId ? template : null;
    },

    async createTemplate(data) {
      return prisma.resumeTemplate.create({ data });
    },

    // Only custom templates can be updated, and only by their owner.
    async updateTemplate(userId, id, data) {
      const template = await prisma.resumeTemplate.findUnique({ where: { id } });
      if (!template || template.isBuiltIn || template.userId !== userId) return null;
      return prisma.resumeTemplate.update({ where: { id }, data });
    },

    async deleteTemplate(userId, id) {
      const template = await prisma.resumeTemplate.findUnique({ where: { id } });
      if (!template || template.isBuiltIn || template.userId !== userId) return null;
      await prisma.resumeTemplate.delete({ where: { id } });
      return template;
    },

    // Contact details for the rendered header, from the user's own rows.
    async findProfileForHeader(userId) {
      const [user, profile] = await Promise.all([
        prisma.user.findUnique({ where: { id: userId }, select: { displayName: true, email: true } }),
        prisma.userProfile.findUnique({ where: { userId } }),
      ]);
      if (!user) return null;
      return {
        displayName: user.displayName,
        email: user.email,
        phone: profile?.phone ?? null,
        location: profile?.location ?? null,
        linkedinUrl: profile?.linkedinUrl ?? null,
        githubUrl: profile?.githubUrl ?? null,
        websiteUrl: profile?.websiteUrl ?? null,
        portfolioUrl: profile?.portfolioUrl ?? null,
      };
    },

    async findBuiltInTemplate() {
      return prisma.resumeTemplate.findFirst({ where: { isBuiltIn: true, isActive: true }, orderBy: { createdAt: 'asc' } });
    },

    // --- generations ---------------------------------------------------

    async createGeneration({ userId, jobId, jobMatchId, templateId, options }) {
      return prisma.resumeGeneration.create({
        data: { userId, jobId, jobMatchId: jobMatchId ?? null, templateId, options },
      });
    },

    async findGeneration(userId, id) {
      return prisma.resumeGeneration.findFirst({
        where: { id, userId },
        include: { template: true },
      });
    },

    async listGenerations(userId, { skip, take }) {
      const [items, total] = await prisma.$transaction([
        prisma.resumeGeneration.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          skip,
          take,
          include: { job: { select: { id: true, title: true } } },
        }),
        prisma.resumeGeneration.count({ where: { userId } }),
      ]);
      return { items, total };
    },

    async updateGeneration(id, data) {
      return prisma.resumeGeneration.update({ where: { id }, data });
    },

    async requestCancel(userId, id) {
      const generation = await prisma.resumeGeneration.findFirst({ where: { id, userId }, select: { status: true } });
      if (!generation) return null;
      if (generation.status === 'DRAFT' || generation.status === 'GENERATING') {
        return prisma.resumeGeneration.update({ where: { id }, data: { status: 'CANCELLED' } });
      }
      return prisma.resumeGeneration.update({ where: { id }, data: { cancelRequestedAt: new Date() } });
    },

    async isCancelRequested(id) {
      const row = await prisma.resumeGeneration.findUnique({ where: { id }, select: { cancelRequestedAt: true, status: true } });
      return Boolean(row?.cancelRequestedAt) || row?.status === 'CANCELLED';
    },

    // Atomic claim, same lease pattern as the other workers.
    async claimNextGeneration({ workerId, leaseMs, now }) {
      const leaseExpiry = new Date(now.getTime() + leaseMs);
      const rows = await prisma.$queryRaw`
        WITH candidate AS (
          SELECT "id" FROM "ResumeGeneration"
          WHERE (
              ("status" = 'DRAFT' AND "nextAttemptAt" <= ${now})
              OR ("status" = 'GENERATING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" < ${now})
            )
          ORDER BY "createdAt" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE "ResumeGeneration" r
        SET "status" = 'GENERATING',
            "leaseOwner" = ${workerId},
            "leaseExpiresAt" = ${leaseExpiry},
            "attempts" = r."attempts" + 1
        FROM candidate
        WHERE r."id" = candidate."id"
        RETURNING r.*
      `;
      return rows[0] ?? null;
    },

    async renewLease({ id, workerId, leaseMs, now }) {
      const result = await prisma.resumeGeneration.updateMany({
        where: { id, leaseOwner: workerId, status: 'GENERATING' },
        data: { leaseExpiresAt: new Date(now.getTime() + leaseMs) },
      });
      return result.count === 1;
    },

    // --- versions ------------------------------------------------------

    // Versions are append-only: a recompile creates a new row so an earlier
    // PDF is never overwritten.
    async createVersion({ userId, generationId, contentSnapshot, templateSnapshot, latexStorageKey }) {
      const last = await prisma.resumeVersion.findFirst({
        where: { generationId },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });
      return prisma.resumeVersion.create({
        data: {
          userId,
          generationId,
          versionNumber: (last?.versionNumber ?? 0) + 1,
          latexStorageKey,
          contentSnapshot,
          templateSnapshot,
        },
      });
    },

    async updateVersion(id, data) {
      return prisma.resumeVersion.update({ where: { id }, data });
    },

    async listVersions(userId, generationId) {
      return prisma.resumeVersion.findMany({
        where: { generationId, userId },
        orderBy: { versionNumber: 'desc' },
      });
    },

    async findVersion(userId, id) {
      return prisma.resumeVersion.findFirst({ where: { id, userId } });
    },

    // Version files are read through the same storage provider that wrote them,
    // so a future S3 provider needs no change here.
    async downloadVersionFile(storageKey) {
      if (!storage) throw new Error('Storage is not configured for resume versions');
      return storage.download(storageKey);
    },
  });
}
