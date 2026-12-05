import {
  inferCountry,
  inferEmploymentType,
  inferWorkMode,
  parseProviderDate,
  sanitizeHtml,
  stripHtml,
} from './normalize.js';

// Ashby public job board.
// GET /posting-api/job-board/{JOB_BOARD_NAME}
//
// Verified live: the response is `{ jobs: [...], apiVersion }`. Each job has
// `id`, `title`, `department`, `team`, `employmentType` ("FullTime"),
// `location`, `publishedAt`, `isListed`, `isRemote`, `workplaceType`,
// `jobUrl`, `applyUrl`, `descriptionHtml`, `descriptionPlain`.
//
// `isListed` is authoritative: unlisted postings are dropped, never shown.
export const ashbyProvider = Object.freeze({
  name: 'ASHBY',

  detectFromUrl(url) {
    const match = String(url ?? '').match(/jobs\.ashbyhq\.com\/([A-Za-z0-9_-]+)/i);
    return match ? { boardToken: match[1] } : null;
  },

  jobsEndpoint(boardToken) {
    return `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(boardToken)}`;
  },

  normalizeJob(job, { boardToken, sourceUrl }) {
    if (!job || !job.title) return null;
    // Ashby documents that only listed postings are public.
    if (job.isListed === false) return null;

    const externalId = job.id ?? job.jobUrl ?? job.applyUrl;
    if (!externalId) return null;

    const title = String(job.title).trim();
    const html = job.descriptionHtml ? String(job.descriptionHtml) : null;

    return {
      externalId: String(externalId).slice(0, 200),
      title: title.slice(0, 300),
      department: job.department ? String(job.department).slice(0, 200) : (job.team ? String(job.team).slice(0, 200) : null),
      location: job.location ? String(job.location).slice(0, 300) : null,
      country: inferCountry(job.location),
      employmentType: inferEmploymentType(title, job.employmentType),
      // workplaceType is authoritative ("Hybrid" / "Remote" / "OnSite").
      // isRemote is NOT used: on a live board it is true for ~92% of postings,
      // including hybrid and on-site roles, because it means "remote eligible".
      workMode: inferWorkMode(job.location, job.workplaceType),
      description: job.descriptionPlain ? String(job.descriptionPlain) : (html ? stripHtml(html) : null),
      descriptionHtml: html ? sanitizeHtml(html) : null,
      requirements: [],
      responsibilities: [],
      applicationUrl: job.applyUrl ? String(job.applyUrl) : (job.jobUrl ? String(job.jobUrl) : null),
      sourceUrl: sourceUrl ?? (job.jobUrl ? String(job.jobUrl) : `https://jobs.ashbyhq.com/${boardToken}`),
      publishedAt: parseProviderDate(job.publishedAt),
      atsProvider: 'ASHBY',
      isListed: true,
    };
  },

  normalizeBoard(payload, context) {
    const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
    return jobs.map((job) => this.normalizeJob(job, context)).filter(Boolean);
  },
});
