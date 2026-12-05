import { toDateRange } from './discovery.validation.js';

// Read-side queries for public discovery data and user-owned saved jobs.
// Public rows are shared; every user-specific query is scoped by userId here,
// never in the controller.

const startupCard = {
  id: true, name: true, slug: true, website: true, careersUrl: true,
  description: true, industry: true, headquarters: true, country: true,
  atsProvider: true, verificationStatus: true, firstDiscoveredAt: true, lastEnrichedAt: true,
};

const jobCard = {
  id: true, title: true, department: true, location: true, country: true,
  employmentType: true, workMode: true, status: true, publishedAt: true,
  firstSeenAt: true, lastSeenAt: true, lastVerifiedAt: true, atsProvider: true,
  applicationUrl: true, sourceUrl: true, startupId: true,
};

export function createDiscoveryQueryRepository({ prisma }) {
  return Object.freeze({
    // --- startups ------------------------------------------------------

    async listStartups(query) {
      const where = {};
      if (query.search) where.name = { contains: query.search, mode: 'insensitive' };
      if (query.industry) where.industry = { contains: query.industry, mode: 'insensitive' };
      if (query.verificationStatus) where.verificationStatus = query.verificationStatus;
      if (query.location) {
        where.OR = [
          { country: { contains: query.location, mode: 'insensitive' } },
          { headquarters: { contains: query.location, mode: 'insensitive' } },
        ];
      }
      // Funding filters need a relation predicate, not a column on Startup.
      const fundingWhere = {};
      const range = toDateRange({ since: query.fundedSince, until: query.fundedUntil });
      if (range) fundingWhere.eventDate = range;
      if (query.fundingStage) fundingWhere.roundType = { contains: query.fundingStage, mode: 'insensitive' };
      if (Object.keys(fundingWhere).length > 0) where.fundingEvents = { some: fundingWhere };

      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await prisma.$transaction([
        prisma.startup.findMany({
          where,
          orderBy: { firstDiscoveredAt: 'desc' },
          skip,
          take: query.pageSize,
          select: {
            ...startupCard,
            fundingEvents: {
              // Newest first; the card shows the latest known round.
              orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
              take: 3,
              select: {
                id: true, roundType: true, amount: true, currency: true, amountRaw: true,
                eventDate: true, dateIsProxy: true, verificationStatus: true,
              },
            },
            _count: { select: { jobs: true } },
          },
        }),
        prisma.startup.count({ where }),
      ]);
      return { items, total };
    },

    async findStartup(id) {
      return prisma.startup.findUnique({
        where: { id },
        include: {
          aliases: true,
          fundingEvents: {
            orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
            include: { evidence: { include: { sourceItem: true } } },
          },
          _count: { select: { jobs: true } },
        },
      });
    },

    async listFundingForStartup(startupId) {
      return prisma.fundingEvent.findMany({
        where: { startupId },
        orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
        include: { evidence: { include: { sourceItem: true } } },
      });
    },

    // --- jobs ----------------------------------------------------------

    async listJobs(query) {
      const where = {};
      if (query.search) where.title = { contains: query.search, mode: 'insensitive' };
      if (query.location) where.location = { contains: query.location, mode: 'insensitive' };
      if (query.country) where.country = { contains: query.country, mode: 'insensitive' };
      if (query.employmentType) where.employmentType = query.employmentType;
      if (query.workMode) where.workMode = query.workMode;
      if (query.atsProvider) where.atsProvider = query.atsProvider;
      if (query.startupId) where.startupId = query.startupId;
      if (query.company) where.startup = { name: { contains: query.company, mode: 'insensitive' } };
      if (query.status) where.status = query.status;
      else if (!query.includeNonOpen) where.status = 'OPEN';

      const range = toDateRange({ since: query.publishedSince });
      if (range) where.publishedAt = range;

      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await prisma.$transaction([
        prisma.job.findMany({
          where,
          orderBy: [{ publishedAt: 'desc' }, { firstSeenAt: 'desc' }],
          skip,
          take: query.pageSize,
          select: { ...jobCard, startup: { select: { id: true, name: true, website: true } } },
        }),
        prisma.job.count({ where }),
      ]);
      return { items, total };
    },

    async findJob(id) {
      return prisma.job.findUnique({
        where: { id },
        include: { startup: { select: { id: true, name: true, website: true, careersUrl: true, industry: true } } },
      });
    },

    // --- saved jobs (user-scoped) --------------------------------------

    async saveJob(userId, jobId, { status, notes }) {
      return prisma.savedJob.upsert({
        where: { userId_jobId: { userId, jobId } },
        create: { userId, jobId, status: status ?? 'INTERESTED', notes: notes ?? null },
        update: { ...(status ? { status } : {}), ...(notes !== undefined ? { notes } : {}) },
      });
    },

    async unsaveJob(userId, jobId) {
      const result = await prisma.savedJob.deleteMany({ where: { userId, jobId } });
      return result.count > 0;
    },

    async updateSavedJob(userId, jobId, data) {
      const existing = await prisma.savedJob.findUnique({ where: { userId_jobId: { userId, jobId } } });
      if (!existing) return null;
      return prisma.savedJob.update({
        where: { userId_jobId: { userId, jobId } },
        data,
      });
    },

    async listSavedJobs(userId, query) {
      const where = { userId };
      if (query.status) where.status = query.status;
      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await prisma.$transaction([
        prisma.savedJob.findMany({
          where,
          orderBy: { updatedAt: 'desc' },
          skip,
          take: query.pageSize,
          include: {
            job: { select: { ...jobCard, startup: { select: { id: true, name: true, website: true } } } },
          },
        }),
        prisma.savedJob.count({ where }),
      ]);
      return { items, total };
    },

    // --- funding list ---------------------------------------------------

    async listFunding(query) {
      const where = {};
      if (query.startupId) where.startupId = query.startupId;
      if (query.roundType) where.roundType = { contains: query.roundType, mode: 'insensitive' };
      if (query.currency) where.currency = query.currency;
      if (query.verificationStatus) where.verificationStatus = query.verificationStatus;
      if (query.minAmount !== undefined) where.amount = { gte: query.minAmount };
      const range = toDateRange({ since: query.fundedSince, until: query.fundedUntil });
      if (range) where.eventDate = range;

      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await prisma.$transaction([
        prisma.fundingEvent.findMany({
          where,
          orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
          skip,
          take: query.pageSize,
          include: {
            startup: { select: { id: true, name: true, website: true, industry: true } },
            _count: { select: { evidence: true } },
          },
        }),
        prisma.fundingEvent.count({ where }),
      ]);
      return { items, total };
    },

    async findFunding(id) {
      return prisma.fundingEvent.findUnique({
        where: { id },
        include: {
          startup: { select: { id: true, name: true, website: true, industry: true } },
          evidence: { include: { sourceItem: true } },
        },
      });
    },

    // --- manual / admin -------------------------------------------------

    async createManualStartup(data) {
      return prisma.startup.create({ data });
    },
  });
}
