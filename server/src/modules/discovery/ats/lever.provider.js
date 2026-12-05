import {
  inferCountry,
  inferEmploymentType,
  inferWorkMode,
  parseProviderDate,
  sanitizeHtml,
  stripHtml,
} from './normalize.js';

// Lever Postings API.
// GET /v0/postings/{site}?mode=json[&skip=N&limit=N]
//
// Verified live: the response is a bare array of postings with `id`, `text`
// (the title), `categories.{team,department,location,commitment}`,
// `createdAt` (epoch milliseconds), `hostedUrl`, `applyUrl`, `description`,
// `descriptionPlain`, `lists[]` and `workplaceType`.
//
// document: https://github.com/lever/postings-api
export const leverProvider = Object.freeze({
  name: 'LEVER',

  detectFromUrl(url) {
    const match = String(url ?? '').match(/jobs\.lever\.co\/([A-Za-z0-9_-]+)/i);
    return match ? { boardToken: match[1] } : null;
  },

  // Lever runs separate global and EU instances; both are supported and the
  // caller states which one a board lives on.
  jobsEndpoint(boardToken, region = 'global', { skip, limit } = {}) {
    const host = region === 'eu' ? 'api.eu.lever.co' : 'api.lever.co';
    const params = new URLSearchParams({ mode: 'json' });
    if (skip !== undefined) params.set('skip', String(skip));
    if (limit !== undefined) params.set('limit', String(limit));
    return `https://${host}/v0/postings/${encodeURIComponent(boardToken)}?${params.toString()}`;
  },

  normalizeJob(posting, { boardToken, sourceUrl }) {
    if (!posting || !posting.id || !posting.text) return null;

    const categories = posting.categories ?? {};
    const title = String(posting.text).trim();
    const html = posting.description ? String(posting.description) : null;

    // Lever exposes bullet lists as structured data; reusing them beats
    // scraping the rendered prose.
    const lists = Array.isArray(posting.lists) ? posting.lists : [];
    const findList = (pattern) => lists
      .filter((list) => pattern.test(String(list.text ?? '')))
      .flatMap((list) => (Array.isArray(list.content) ? list.content : []))
      .map((item) => String(item).slice(0, 500))
      .slice(0, 100);

    return {
      externalId: String(posting.id),
      title: title.slice(0, 300),
      department: categories.department ? String(categories.department).slice(0, 200) : null,
      location: categories.location ? String(categories.location).slice(0, 300) : null,
      country: inferCountry(categories.location),
      employmentType: inferEmploymentType(title, categories.commitment),
      workMode: inferWorkMode(categories.location, posting.workplaceType),
      description: posting.descriptionPlain ? String(posting.descriptionPlain) : (html ? stripHtml(html) : null),
      descriptionHtml: html ? sanitizeHtml(html) : null,
      requirements: findList(/requirement|qualification|what you.*bring|you have/i),
      responsibilities: findList(/responsibilit|what you.*do|day to day/i),
      applicationUrl: posting.hostedUrl ? String(posting.hostedUrl) : (posting.applyUrl ? String(posting.applyUrl) : null),
      sourceUrl: sourceUrl ?? `https://jobs.lever.co/${boardToken}`,
      publishedAt: parseProviderDate(posting.createdAt),
      atsProvider: 'LEVER',
      isListed: true,
    };
  },

  normalizeBoard(payload, context) {
    if (!Array.isArray(payload)) return [];
    return payload.map((posting) => this.normalizeJob(posting, context)).filter(Boolean);
  },
});
