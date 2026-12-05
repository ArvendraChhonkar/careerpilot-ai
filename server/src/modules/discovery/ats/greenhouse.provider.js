import {
  inferCountry,
  inferEmploymentType,
  inferWorkMode,
  parseProviderDate,
  sanitizeHtml,
  stripHtml,
} from './normalize.js';

// Greenhouse Job Board API.
// GET /v1/boards/{board_token}/jobs?content=true
//
// The response shape was verified against a live board: each job carries
// `id`, `title`, `location.name`, `absolute_url`, `first_published`,
// `updated_at`, `departments[]` and `content` (HTML-escaped).
export const greenhouseProvider = Object.freeze({
  name: 'GREENHOUSE',

  // A board token is the company's slug on boards.greenhouse.io.
  detectFromUrl(url) {
    const match = String(url ?? '').match(/(?:boards\.greenhouse\.io|job-boards\.greenhouse\.io)\/([A-Za-z0-9_-]+)/i)
      ?? String(url ?? '').match(/[?&]for=([A-Za-z0-9_-]+)/i);
    return match ? { boardToken: match[1] } : null;
  },

  jobsEndpoint(boardToken, region = 'global') {
    const host = region === 'eu' ? 'boards-api.eu.greenhouse.io' : 'boards-api.greenhouse.io';
    return `https://${host}/v1/boards/${encodeURIComponent(boardToken)}/jobs?content=true`;
  },

  // Maps one provider job onto the shared shape. Invalid records return null
  // rather than throwing, so one bad row cannot fail a whole board.
  normalizeJob(job, { boardToken, sourceUrl }) {
    if (!job || job.id === undefined || !job.title) return null;

    const locationName = typeof job.location === 'object' ? job.location?.name : job.location;
    const department = Array.isArray(job.departments) && job.departments.length > 0 ? job.departments[0].name : null;
    const title = String(job.title).trim();

    // Greenhouse escapes the HTML body into `content`.
    const html = typeof job.content === 'string' && job.content.includes('<')
      ? job.content
      : null;

    return {
      externalId: String(job.id),
      title: title.slice(0, 300),
      department: department ? String(department).slice(0, 200) : null,
      location: locationName ? String(locationName).slice(0, 300) : null,
      country: inferCountry(locationName),
      employmentType: inferEmploymentType(title, job.metadata?.employment_type),
      workMode: inferWorkMode(locationName),
      description: html ? stripHtml(html) : null,
      descriptionHtml: html ? sanitizeHtml(html) : null,
      // Greenhouse exposes no structured requirement list; leaving these empty
      // is honest rather than inventing sections from the prose.
      requirements: [],
      responsibilities: [],
      applicationUrl: job.absolute_url ? String(job.absolute_url) : null,
      sourceUrl: sourceUrl ?? `https://boards.greenhouse.io/${boardToken}`,
      publishedAt: parseProviderDate(job.first_published ?? job.updated_at),
      atsProvider: 'GREENHOUSE',
      isListed: true,
    };
  },

  normalizeBoard(payload, context) {
    const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
    return jobs.map((job) => this.normalizeJob(job, context)).filter(Boolean);
  },
});
