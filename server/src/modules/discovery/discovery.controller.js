import { HttpError } from '../../utils/http-errors.js';

// Projects a startup for list responses: the latest funding round is summarised
// but the amounts are always presented as sourced, with their verification state.
export function toStartupCard(startup) {
  const latest = startup.fundingEvents?.[0] ?? null;
  return {
    id: startup.id,
    name: startup.name,
    slug: startup.slug,
    website: startup.website,
    careersUrl: startup.careersUrl,
    description: startup.description,
    industry: startup.industry,
    headquarters: startup.headquarters,
    country: startup.country,
    atsProvider: startup.atsProvider,
    verificationStatus: startup.verificationStatus,
    firstDiscoveredAt: startup.firstDiscoveredAt,
    lastEnrichedAt: startup.lastEnrichedAt,
    jobCount: startup._count?.jobs ?? 0,
    latestFunding: latest ? {
      roundType: latest.roundType,
      amount: latest.amount === null || latest.amount === undefined ? null : String(latest.amount),
      currency: latest.currency,
      amountRaw: latest.amountRaw,
      eventDate: latest.eventDate,
      // Signals the date came from an article, not a stated funding date.
      dateIsProxy: latest.dateIsProxy,
      verificationStatus: latest.verificationStatus,
    } : null,
  };
}

// Job responses always carry the verification timestamps so a client can show
// how fresh the listing is. A STALE job is never labelled open.
export function toJobResponse(job) {
  return {
    id: job.id,
    title: job.title,
    department: job.department,
    location: job.location,
    country: job.country,
    employmentType: job.employmentType,
    workMode: job.workMode,
    status: job.status,
    publishedAt: job.publishedAt,
    firstSeenAt: job.firstSeenAt,
    lastSeenAt: job.lastSeenAt,
    lastVerifiedAt: job.lastVerifiedAt,
    atsProvider: job.atsProvider,
    applicationUrl: job.applicationUrl,
    sourceUrl: job.sourceUrl,
    startup: job.startup ?? { id: job.startupId },
    ...(job.description !== undefined ? { description: job.description } : {}),
    ...(job.descriptionHtml !== undefined ? { descriptionHtml: job.descriptionHtml } : {}),
    ...(job.requirements !== undefined ? { requirements: job.requirements } : {}),
    ...(job.responsibilities !== undefined ? { responsibilities: job.responsibilities } : {}),
  };
}

// Funding responses always include evidence, so a claim can be traced to its
// article. Amount is emitted as a string because Decimal does not survive JSON.
export function toFundingResponse(event, { includeEvidence = true } = {}) {
  return {
    id: event.id,
    roundType: event.roundType,
    amount: event.amount === null || event.amount === undefined ? null : String(event.amount),
    currency: event.currency,
    amountRaw: event.amountRaw,
    eventDate: event.eventDate,
    datePrecision: event.datePrecision,
    dateIsProxy: event.dateIsProxy,
    investors: event.investors ?? [],
    verificationStatus: event.verificationStatus,
    startup: event.startup ?? { id: event.startupId },
    evidenceCount: event._count?.evidence ?? event.evidence?.length ?? 0,
    ...(includeEvidence && event.evidence
      ? {
        evidence: event.evidence.map((row) => ({
          id: row.id,
          excerpt: row.evidenceExcerpt,
          sourceName: row.sourceItem?.sourceName ?? null,
          sourceUrl: row.sourceItem?.canonicalUrl ?? row.sourceItem?.originalUrl ?? null,
          title: row.sourceItem?.title ?? null,
          // The article date, kept distinct from the funding event date.
          publishedAt: row.sourceItem?.publishedAt ?? null,
        })),
      }
      : {}),
  };
}

export function paginationMeta({ page, pageSize, total }) {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    hasNextPage: page * pageSize < total,
  };
}

export function notFound(message = 'Resource not found.') {
  return new HttpError(404, 'NOT_FOUND', message);
}

export function createDiscoveryController({
  runService,
  queryRepository,
  repository,
  config,
}) {
  const page = (query, total) => paginationMeta({ page: query.page, pageSize: query.pageSize, total });

  return Object.freeze({
    // --- runs ---------------------------------------------------------

    createRun: async (req, res) => {
      const { run, reused } = await runService.queueRun(req.user.id, req.body);
      // 202 for a new run, 200 when an active one already exists.
      res.status(reused ? 200 : 202).json({ success: true, data: { run: toRunResponse(run), reused } });
    },

    listRuns: async (req, res) => {
      const { items, pagination } = await runService.listRuns(req.user.id, req.validatedQuery);
      res.status(200).json({ success: true, items: items.map(toRunResponse), pagination });
    },

    getRun: async (req, res) => {
      const run = await runService.getRun(req.user.id, req.params.id);
      if (!run) throw notFound('Discovery run not found.');
      res.status(200).json({ success: true, data: toRunResponse(run) });
    },

    cancelRun: async (req, res) => {
      const run = await runService.cancelRun(req.user.id, req.params.id);
      if (!run) throw notFound('Discovery run not found.');
      res.status(200).json({ success: true, data: toRunResponse(run) });
    },

    // --- sources ------------------------------------------------------

    listSources: async (_req, res) => {
      const configured = new Map(config.discovery.fundingFeeds.map((feed) => [feed.name, feed]));
      const rows = await repository.listSources();
      res.status(200).json({
        success: true,
        data: rows.map((row) => ({
          name: row.name,
          type: row.sourceType,
          // The URL is configuration, not a secret, but admin-only fields are
          // still omitted from this public view.
          enabled: row.enabled && configured.has(row.name),
          health: row.health,
          lastFetchedAt: row.lastFetchedAt,
          lastSuccessAt: row.lastSuccessAt,
          consecutiveFailures: row.consecutiveFailures,
          lastErrorCode: row.lastErrorCode,
        })),
      });
    },

    sourceStatus: async (_req, res) => {
      const rows = await repository.listSources();
      const failing = rows.filter((row) => row.health === 'FAILING').length;
      res.status(200).json({
        success: true,
        data: {
          configuredFeeds: config.discovery.fundingFeeds.length,
          trackedSources: rows.length,
          healthy: rows.filter((row) => row.health === 'HEALTHY').length,
          degraded: rows.filter((row) => row.health === 'DEGRADED').length,
          failing,
          discoveryEnabled: config.discovery.enabled,
        },
      });
    },

    // --- startups -----------------------------------------------------

    listStartups: async (req, res) => {
      const { items, total } = await queryRepository.listStartups(req.validatedQuery);
      res.status(200).json({ success: true, items: items.map(toStartupCard), pagination: page(req.validatedQuery, total) });
    },

    getStartup: async (req, res) => {
      const startup = await queryRepository.findStartup(req.params.id);
      if (!startup) throw notFound('Startup not found.');
      res.status(200).json({
        success: true,
        data: {
          ...toStartupCard(startup),
          aliases: startup.aliases.map((alias) => ({ name: alias.name, domain: alias.domain })),
          fundingEvents: startup.fundingEvents.map((event) => toFundingResponse(event)),
        },
      });
    },

    startupFunding: async (req, res) => {
      const startup = await queryRepository.findStartup(req.params.id);
      if (!startup) throw notFound('Startup not found.');
      const events = await queryRepository.listFundingForStartup(req.params.id);
      res.status(200).json({ success: true, data: events.map((event) => toFundingResponse(event)) });
    },

    startupJobs: async (req, res) => {
      const startup = await queryRepository.findStartup(req.params.id);
      if (!startup) throw notFound('Startup not found.');
      // Reuses the job query with a fixed startup filter.
      const query = { ...req.validatedQuery, startupId: req.params.id };
      const { items, total } = await queryRepository.listJobs(query);
      res.status(200).json({ success: true, items: items.map(toJobResponse), pagination: page(query, total) });
    },

    createStartup: async (req, res) => {
      const { slugifyCompanyName, domainFromUrl } = await import('./discovery.repository.js');
      const slug = slugifyCompanyName(req.body.name);
      if (!slug) throw new HttpError(400, 'VALIDATION_ERROR', 'A usable company name is required.');
      const created = await queryRepository.createManualStartup({
        ...req.body,
        slug,
        canonicalDomain: domainFromUrl(req.body.website),
        // A manual entry is trusted input from an administrator.
        verificationStatus: 'VERIFIED',
      }).catch((error) => {
        if (error?.code === 'P2002') throw new HttpError(409, 'STARTUP_EXISTS', 'A startup with that name or domain already exists.');
        throw error;
      });
      res.status(201).json({ success: true, data: toStartupCard(created) });
    },

    // --- jobs ---------------------------------------------------------

    listJobs: async (req, res) => {
      const { items, total } = await queryRepository.listJobs(req.validatedQuery);
      res.status(200).json({ success: true, items: items.map(toJobResponse), pagination: page(req.validatedQuery, total) });
    },

    getJob: async (req, res) => {
      const job = await queryRepository.findJob(req.params.id);
      if (!job) throw notFound('Job not found.');
      res.status(200).json({ success: true, data: toJobResponse(job) });
    },

    saveJob: async (req, res) => {
      const job = await queryRepository.findJob(req.params.id);
      if (!job) throw notFound('Job not found.');
      const saved = await queryRepository.saveJob(req.user.id, req.params.id, req.body);
      res.status(200).json({ success: true, data: toSavedJobResponse(saved, job) });
    },

    unsaveJob: async (req, res) => {
      const removed = await queryRepository.unsaveJob(req.user.id, req.params.id);
      if (!removed) throw notFound('Saved job not found.');
      res.status(204).end();
    },

    updateSavedJob: async (req, res) => {
      const updated = await queryRepository.updateSavedJob(req.user.id, req.params.id, req.body);
      if (!updated) throw notFound('Saved job not found.');
      res.status(200).json({ success: true, data: toSavedJobResponse(updated, null) });
    },

    listSavedJobs: async (req, res) => {
      const { items, total } = await queryRepository.listSavedJobs(req.user.id, req.validatedQuery);
      res.status(200).json({
        success: true,
        items: items.map((row) => toSavedJobResponse(row, row.job)),
        pagination: page(req.validatedQuery, total),
      });
    },

    // --- funding ------------------------------------------------------

    listFunding: async (req, res) => {
      const { items, total } = await queryRepository.listFunding(req.validatedQuery);
      res.status(200).json({ success: true, items: items.map((event) => toFundingResponse(event, { includeEvidence: false })), pagination: page(req.validatedQuery, total) });
    },

    getFunding: async (req, res) => {
      const event = await queryRepository.findFunding(req.params.id);
      if (!event) throw notFound('Funding event not found.');
      res.status(200).json({ success: true, data: toFundingResponse(event) });
    },
  });
}

function toRunResponse(run) {
  return {
    id: run.id,
    status: run.status,
    filters: run.filters,
    sourcesProcessed: run.sourcesProcessed,
    startupsDiscovered: run.startupsDiscovered,
    fundingEventsDiscovered: run.fundingEventsDiscovered,
    jobsDiscovered: run.jobsDiscovered,
    jobsUpdated: run.jobsUpdated,
    errorsCount: run.errorsCount,
    lastErrorCode: run.lastErrorCode,
    cancelRequestedAt: run.cancelRequestedAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

function toSavedJobResponse(saved, job) {
  return {
    id: saved.id,
    jobId: saved.jobId,
    status: saved.status,
    notes: saved.notes,
    savedAt: saved.savedAt,
    updatedAt: saved.updatedAt,
    ...(job ? { job: toJobResponse(job) } : {}),
  };
}
