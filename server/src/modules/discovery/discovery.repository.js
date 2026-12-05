import { createHash } from 'node:crypto';

// Normalises a URL for de-duplication: lowercases the host, drops the fragment,
// tracking parameters and a trailing slash. Two links to the same article with
// different campaign tags therefore collapse to one SourceItem.
const TRACKING_PARAMS = /^(utm_|ref|source|fbclid|gclid|mc_cid|mc_eid|partner|via)/i;

export function canonicalizeUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const url = new URL(String(rawUrl));
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    const kept = [...url.searchParams.entries()].filter(([key]) => !TRACKING_PARAMS.test(key));
    url.search = '';
    for (const [key, value] of kept) url.searchParams.append(key, value);
    let pathname = url.pathname.replace(/\/+$/, '');
    if (!pathname) pathname = '/';
    return `${url.protocol}//${url.host}${pathname}${url.search}`;
  } catch {
    return null;
  }
}

export function contentHashFor({ canonicalUrl, title, guid }) {
  return createHash('sha256')
    .update(`${canonicalUrl ?? ''}|${guid ?? ''}|${title ?? ''}`, 'utf8')
    .digest('hex');
}

// Lowercase, strip punctuation, collapse whitespace. Used for the company slug
// and exact alias matching — never for fuzzy similarity.
export function slugifyCompanyName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 220);
}

export function domainFromUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const host = new URL(String(rawUrl)).hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

export function createDiscoveryRepository({ prisma }) {
  return Object.freeze({
    // --- sources -------------------------------------------------------

    async listSources() {
      return prisma.discoverySource.findMany({ orderBy: { name: 'asc' } });
    },

    async upsertSource({ name, sourceType, url, enabled }) {
      return prisma.discoverySource.upsert({
        where: { name },
        create: { name, sourceType, url, enabled },
        // Configuration is environment-driven; the row tracks health, not truth.
        update: { sourceType, url, ...(enabled === undefined ? {} : { enabled }) },
      });
    },

    async recordSourceSuccess(name, fetchedAt) {
      return prisma.discoverySource.update({
        where: { name },
        data: { health: 'HEALTHY', lastFetchedAt: fetchedAt, lastSuccessAt: fetchedAt, consecutiveFailures: 0, lastErrorCode: null },
      }).catch(() => null);
    },

    async recordSourceFailure(name, { errorCode, fetchedAt }) {
      const existing = await prisma.discoverySource.findUnique({ where: { name } });
      const failures = (existing?.consecutiveFailures ?? 0) + 1;
      return prisma.discoverySource.update({
        where: { name },
        data: {
          health: failures >= 3 ? 'FAILING' : 'DEGRADED',
          lastFetchedAt: fetchedAt,
          consecutiveFailures: failures,
          lastErrorCode: String(errorCode ?? 'UNKNOWN').slice(0, 60),
        },
      }).catch(() => null);
    },

    // --- source items --------------------------------------------------

    async findSourceItemByHash(contentHash) {
      return prisma.sourceItem.findUnique({ where: { contentHash }, select: { id: true } });
    },

    async createSourceItem(data) {
      try {
        return await prisma.sourceItem.create({ data });
      } catch (error) {
        // A concurrent run may have inserted the same item; that is not a failure.
        if (error?.code === 'P2002') return prisma.sourceItem.findUnique({ where: { contentHash: data.contentHash } });
        throw error;
      }
    },

    // --- startups ------------------------------------------------------

    async findStartupBySlug(slug) {
      return prisma.startup.findUnique({ where: { slug } });
    },

    async findStartupByDomain(domain) {
      if (!domain) return null;
      return prisma.startup.findUnique({ where: { canonicalDomain: domain } });
    },

    // Exact alias match only: similar names must never be auto-merged.
    async findStartupByAliasName(name) {
      const alias = await prisma.startupAlias.findFirst({ where: { name }, select: { startupId: true } });
      return alias ? prisma.startup.findUnique({ where: { id: alias.startupId } }) : null;
    },

    async createStartup(data) {
      try {
        return await prisma.startup.create({ data });
      } catch (error) {
        if (error?.code === 'P2002') {
          return prisma.startup.findUnique({ where: { slug: data.slug } });
        }
        throw error;
      }
    },

    async updateStartup(id, data) {
      return prisma.startup.update({ where: { id }, data });
    },

    async addAlias(startupId, { name, domain }) {
      if (!name) return null;
      return prisma.startupAlias.upsert({
        where: { startupId_name: { startupId, name } },
        create: { startupId, name, domain: domain ?? null },
        update: {},
      }).catch(() => null);
    },

    // --- funding -------------------------------------------------------

    // One event per (startup, round, date). A second article reporting the same
    // round attaches as evidence instead of creating a duplicate event.
    async findFundingEvent({ startupId, roundType, eventDate }) {
      return prisma.fundingEvent.findFirst({
        where: { startupId, roundType: roundType ?? null, eventDate: eventDate ?? null },
        orderBy: { createdAt: 'asc' },
      });
    },

    async createFundingEvent(data) {
      return prisma.fundingEvent.create({ data });
    },

    async addFundingEvidence({ fundingEventId, sourceItemId, evidenceExcerpt }) {
      return prisma.fundingEvidence.upsert({
        where: { fundingEventId_sourceItemId: { fundingEventId, sourceItemId } },
        create: { fundingEventId, sourceItemId, evidenceExcerpt: evidenceExcerpt ?? null },
        update: {},
      }).catch(() => null);
    },

    async countEvidence(fundingEventId) {
      return prisma.fundingEvidence.count({ where: { fundingEventId } });
    },

    async updateFundingEvent(id, data) {
      return prisma.fundingEvent.update({ where: { id }, data });
    },

    // --- jobs ----------------------------------------------------------

    async upsertJob({ startupId, job, seenAt, verifiedAt }) {
      const existing = await prisma.job.findUnique({
        where: {
          startupId_atsProvider_externalId: {
            startupId,
            atsProvider: job.atsProvider,
            externalId: job.externalId,
          },
        },
        select: { id: true, status: true, publishedAt: true },
      });

      // The provider listing contains fresh fields; counters that track absence
      // are reset only by the sync service after a complete run.
      const base = {
        title: job.title,
        department: job.department,
        location: job.location,
        country: job.country,
        employmentType: job.employmentType,
        workMode: job.workMode,
        description: job.description,
        descriptionHtml: job.descriptionHtml,
        requirements: job.requirements,
        responsibilities: job.responsibilities,
        applicationUrl: job.applicationUrl,
        sourceUrl: job.sourceUrl,
        publishedAt: job.publishedAt ?? existing?.publishedAt ?? null,
        lastSeenAt: seenAt,
        lastVerifiedAt: verifiedAt,
        consecutiveMissingCount: 0,
        // A job present in a successful sync is open by evidence of presence.
        status: 'OPEN',
        closedAt: null,
      };

      if (existing) {
        const updated = await prisma.job.update({ where: { id: existing.id }, data: base });
        return { job: updated, created: false };
      }

      const created = await prisma.job.create({
        data: {
          ...base,
          startupId,
          atsProvider: job.atsProvider,
          externalId: job.externalId,
          firstSeenAt: seenAt,
        },
      });
      return { job: created, created: true };
    },

    async listJobIdsForStartup(startupId) {
      return prisma.job.findMany({
        where: { startupId },
        select: { id: true, externalId: true, atsProvider: true, status: true, consecutiveMissingCount: true },
      });
    },

    // Called only after a COMPLETE successful sync, never after a partial or
    // failed one. Increments the missing counter; the caller decides when that
    // becomes STALE or CLOSED.
    async incrementMissing(jobIds) {
      if (jobIds.length === 0) return { count: 0 };
      return prisma.job.updateMany({
        where: { id: { in: jobIds } },
        data: { consecutiveMissingCount: { increment: 1 } },
      });
    },

    async setJobStatus(id, { status, closedAt }) {
      return prisma.job.update({ where: { id }, data: { status, closedAt: closedAt ?? null } });
    },

    // --- runs ----------------------------------------------------------

    async createRun({ userId, filters }) {
      return prisma.discoveryRun.create({ data: { userId, filters } });
    },

    async findRun(userId, id) {
      return prisma.discoveryRun.findFirst({ where: { id, userId } });
    },

    async listRuns(userId, { skip, take }) {
      const [items, total] = await prisma.$transaction([
        prisma.discoveryRun.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, skip, take }),
        prisma.discoveryRun.count({ where: { userId } }),
      ]);
      return { items, total };
    },

    async requestCancel(userId, id) {
      const run = await prisma.discoveryRun.findFirst({ where: { id, userId }, select: { status: true } });
      if (!run) return null;
      if (run.status === 'QUEUED') {
        return prisma.discoveryRun.update({ where: { id }, data: { status: 'CANCELLED', completedAt: new Date() } });
      }
      return prisma.discoveryRun.update({ where: { id }, data: { cancelRequestedAt: new Date() } });
    },

    async updateRun(id, data) {
      return prisma.discoveryRun.update({ where: { id }, data });
    },

    // Atomic claim via FOR UPDATE SKIP LOCKED. Two workers cannot take the same
    // run. A run is claimable when it is queued and due, OR when it is still
    // marked RUNNING but its worker's lease has expired — that is the only way
    // a run orphaned by a crashed worker is ever recovered.
    async claimNextRun({ workerId, leaseMs, now }) {
      const leaseExpiry = new Date(now.getTime() + leaseMs);
      const rows = await prisma.$queryRaw`
        WITH candidate AS (
          SELECT "id" FROM "DiscoveryRun"
          WHERE (
              ("status" = 'QUEUED' AND "nextAttemptAt" <= ${now})
              OR ("status" = 'RUNNING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" < ${now})
            )
          ORDER BY "nextAttemptAt" ASC, "createdAt" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE "DiscoveryRun" r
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

    // Extends the lease of a long run; returns false when the lease was lost.
    async renewLease({ id, workerId, leaseMs, now }) {
      const result = await prisma.discoveryRun.updateMany({
        where: { id, leaseOwner: workerId, status: 'RUNNING' },
        data: { leaseExpiresAt: new Date(now.getTime() + leaseMs) },
      });
      return result.count === 1;
    },

    async isCancelRequested(id) {
      const run = await prisma.discoveryRun.findUnique({ where: { id }, select: { cancelRequestedAt: true } });
      return Boolean(run?.cancelRequestedAt);
    },

    // Startups worth syncing: those with a known ATS board, filtered by the
    // run's domains/locations. Unenriched companies sort last.
    async listStartupsForSync({ limit = 25, domains, locations } = {}) {
      const where = { atsProvider: { not: null }, atsBoardToken: { not: null } };
      if (domains?.length) {
        where.OR = domains.map((domain) => ({ industry: { contains: domain, mode: 'insensitive' } }));
      }
      if (locations?.length) {
        where.AND = locations.map((location) => ({
          OR: [
            { country: { contains: location, mode: 'insensitive' } },
            { headquarters: { contains: location, mode: 'insensitive' } },
          ],
        }));
      }
      return prisma.startup.findMany({
        where,
        orderBy: [{ lastEnrichedAt: { sort: 'asc', nulls: 'first' } }],
        take: limit,
      });
    },
  });
}
