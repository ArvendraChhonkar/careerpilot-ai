// Persistence for matching runs and results. Every user-scoped query filters by
// userId in the database, never after the fact.

export function createMatchingRepository({ prisma }) {
  return Object.freeze({
    // --- runs ----------------------------------------------------------

    async createRun({ userId, filters, options, algorithmVersion }) {
      return prisma.matchingRun.create({ data: { userId, filters, options, algorithmVersion } });
    },

    async findRun(userId, id) {
      return prisma.matchingRun.findFirst({ where: { id, userId } });
    },

    async listRuns(userId, { skip, take }) {
      const [items, total] = await prisma.$transaction([
        prisma.matchingRun.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, skip, take }),
        prisma.matchingRun.count({ where: { userId } }),
      ]);
      return { items, total };
    },

    async findActiveRun(userId) {
      return prisma.matchingRun.findFirst({
        where: { userId, status: { in: ['QUEUED', 'RUNNING'] } },
        orderBy: { createdAt: 'desc' },
      });
    },

    async updateRun(id, data) {
      return prisma.matchingRun.update({ where: { id }, data });
    },

    async requestCancel(userId, id) {
      const run = await prisma.matchingRun.findFirst({ where: { id, userId }, select: { status: true } });
      if (!run) return null;
      if (run.status === 'QUEUED') {
        return prisma.matchingRun.update({ where: { id }, data: { status: 'CANCELLED', completedAt: new Date() } });
      }
      return prisma.matchingRun.update({ where: { id }, data: { cancelRequestedAt: new Date() } });
    },

    async isCancelRequested(id) {
      const run = await prisma.matchingRun.findUnique({ where: { id }, select: { cancelRequestedAt: true } });
      return Boolean(run?.cancelRequestedAt);
    },

    // Atomic claim. A run is claimable when queued and due, or when still marked
    // RUNNING but its lease has expired (a crashed worker).
    async claimNextRun({ workerId, leaseMs, now }) {
      const leaseExpiry = new Date(now.getTime() + leaseMs);
      const rows = await prisma.$queryRaw`
        WITH candidate AS (
          SELECT "id" FROM "MatchingRun"
          WHERE (
              ("status" = 'QUEUED' AND "nextAttemptAt" <= ${now})
              OR ("status" = 'RUNNING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" < ${now})
            )
          ORDER BY "nextAttemptAt" ASC, "createdAt" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE "MatchingRun" r
        SET "status" = 'RUNNING',
            "leaseOwner" = ${workerId},
            "leaseExpiresAt" = ${leaseExpiry},
            "attempts" = r."attempts" + 1,
            "startedAt" = COALESCE(r."startedAt", ${now})
        FROM candidate
        WHERE r."id" = candidate."id"
        RETURNING r.*
      `;
      return rows[0] ?? null;
    },

    async renewLease({ id, workerId, leaseMs, now }) {
      const result = await prisma.matchingRun.updateMany({
        where: { id, leaseOwner: workerId, status: 'RUNNING' },
        data: { leaseExpiresAt: new Date(now.getTime() + leaseMs) },
      });
      return result.count === 1;
    },

    // --- candidate jobs ------------------------------------------------

    // Jobs eligible for matching. Closed jobs are always excluded; STALE only
    // when the user asked for them. Status is re-checked here rather than
    // trusted from the request.
    async findCandidateJobs({ filters, limit }) {
      const where = {
        status: filters.includeStale ? { in: ['OPEN', 'STALE'] } : 'OPEN',
      };

      if (filters.employmentTypes?.length) where.employmentType = { in: filters.employmentTypes };
      if (filters.startupId) where.startupId = filters.startupId;
      if (filters.locations?.length) {
        where.OR = [
          ...filters.locations.map((location) => ({ location: { contains: location, mode: 'insensitive' } })),
          ...filters.locations.map((location) => ({ country: { contains: location, mode: 'insensitive' } })),
          { workMode: 'REMOTE' },
        ];
      }
      if (filters.domains?.length) {
        where.AND = filters.domains.map((domain) => ({
          OR: [
            { title: { contains: domain, mode: 'insensitive' } },
            { department: { contains: domain, mode: 'insensitive' } },
            { description: { contains: domain, mode: 'insensitive' } },
          ],
        }));
      }

      return prisma.job.findMany({
        where,
        orderBy: [{ publishedAt: 'desc' }, { firstSeenAt: 'desc' }],
        take: limit,
        include: { startup: { select: { id: true, name: true, industry: true, country: true } } },
      });
    },

    async findJob(jobId) {
      return prisma.job.findUnique({
        where: { id: jobId },
        include: { startup: { select: { id: true, name: true, industry: true, country: true } } },
      });
    },

    // --- results -------------------------------------------------------

    async saveMatch({ runId, userId, jobId, result, fingerprints, retrievalMode, explanation, citations }) {
      const data = {
        matchingRunId: runId,
        userId,
        jobId,
        matchScore: result.matchScore ?? 0,
        matchBand: result.matchBand ?? 'UNSUITABLE',
        matchConfidence: result.matchConfidence ?? 'LOW',
        eligibilityStatus: result.eligibilityStatus ?? 'UNKNOWN',
        scoreBreakdown: result.scoreBreakdown,
        matchedSkills: result.matchedSkills ?? [],
        notEvidencedSkills: result.notEvidencedSkills ?? [],
        relevantProjects: result.relevantProjects ?? [],
        relevantExperience: result.relevantExperience ?? [],
        educationEvidence: result.educationEvidence ?? [],
        preferenceAlignment: result.preferenceAlignment ?? [],
        explanation: explanation?.summary ?? null,
        citations: citations ?? [],
        retrievalMode: retrievalMode ?? 'NONE',
        algorithmVersion: result.algorithmVersion,
        profileFingerprint: fingerprints.profile,
        jobFingerprint: fingerprints.job,
      };

      return prisma.jobMatch.upsert({
        where: { matchingRunId_jobId: { matchingRunId: runId, jobId } },
        create: data,
        update: data,
      });
    },

    async listMatches(userId, query) {
      const where = { userId };
      if (query.minScore !== undefined) where.matchScore = { gte: query.minScore };
      if (query.band) where.matchBand = query.band;
      if (query.eligibility) where.eligibilityStatus = query.eligibility;
      if (query.feedback) where.feedback = query.feedback;
      if (query.runId) where.matchingRunId = query.runId;
      if (query.employmentType || query.location || query.startupId) {
        where.job = {
          ...(query.employmentType ? { employmentType: query.employmentType } : {}),
          ...(query.location ? { location: { contains: query.location, mode: 'insensitive' } } : {}),
          ...(query.startupId ? { startupId: query.startupId } : {}),
        };
      }

      const orderBy = query.sort === 'publishedAt'
        ? [{ job: { publishedAt: 'desc' } }, { matchScore: 'desc' }]
        : [{ matchScore: 'desc' }, { createdAt: 'desc' }];

      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await prisma.$transaction([
        prisma.jobMatch.findMany({
          where,
          orderBy,
          skip,
          take: query.pageSize,
          include: {
            job: {
              select: {
                id: true, title: true, location: true, employmentType: true, workMode: true,
                status: true, publishedAt: true, lastVerifiedAt: true, applicationUrl: true,
                sourceUrl: true, atsProvider: true,
                startup: { select: { id: true, name: true, website: true, industry: true } },
              },
            },
          },
        }),
        prisma.jobMatch.count({ where }),
      ]);
      return { items, total };
    },

    async findMatch(userId, id) {
      return prisma.jobMatch.findFirst({
        where: { id, userId },
        include: {
          job: {
            include: { startup: { select: { id: true, name: true, website: true, industry: true } } },
          },
        },
      });
    },

    async setFeedback(userId, id, feedback) {
      const existing = await prisma.jobMatch.findFirst({ where: { id, userId }, select: { id: true } });
      if (!existing) return null;
      // Feedback never alters the score; only the reviewer signal is recorded.
      return prisma.jobMatch.update({
        where: { id },
        data: { feedback, feedbackAt: new Date() },
      });
    },
  });
}
