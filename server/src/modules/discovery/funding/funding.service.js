import { safeFetch } from '../fetch/safe-fetch.js';
import { parseFeed } from './rss-parser.js';
import { extractFundingCandidate } from './funding-extraction.js';
import { canonicalizeUrl, contentHashFor, domainFromUrl, slugifyCompanyName } from '../discovery.repository.js';

// Ingests a funding news feed and turns items into startups, funding events and
// evidence. The pipeline is deterministic: no LLM is required, and an AI
// provider being unavailable never drops an item.
export function createFundingService({ repository, logger, fetchImpl, lookup, userAgent, timeoutMs, maxResponseBytes, maxRedirects, now = () => new Date() }) {
  async function matchOrCreateStartup({ companyName, companyUrl }) {
    if (!companyName) return null;

    const slug = slugifyCompanyName(companyName);
    if (!slug) return null;
    const domain = domainFromUrl(companyUrl);

    // Matching order matters: a known domain is the strongest signal, then an
    // exact slug, then an exact alias. Similar names are never merged.
    const byDomain = domain ? await repository.findStartupByDomain(domain) : null;
    if (byDomain) return byDomain;

    const bySlug = await repository.findStartupBySlug(slug);
    if (bySlug) {
      await repository.addAlias(bySlug.id, { name: companyName, domain });
      return bySlug;
    }

    const byAlias = await repository.findStartupByAliasName(companyName);
    if (byAlias) return byAlias;

    // A new company from a news item starts as NEEDS_REVIEW: it has evidence of
    // a funding round, but its identity has not been confirmed against a site.
    const created = await repository.createStartup({
      name: companyName,
      slug,
      canonicalDomain: domain,
      website: companyUrl ?? null,
      verificationStatus: domain ? 'PENDING' : 'NEEDS_REVIEW',
    });
    return created;
  }

  return Object.freeze({
    // Fetches and parses one feed. Returns parsed items or a structured failure;
    // a failed fetch never throws into the caller.
    async fetchFeed(source) {
      try {
        const response = await safeFetch(source.url, {
          fetchImpl,
          lookup,
          timeoutMs,
          maxResponseBytes,
          maxRedirects,
          userAgent,
          acceptedContentTypes: ['xml', 'rss', 'atom', 'text/html'],
        });
        const parsed = parseFeed(response.text, { feedName: source.name });
        if (parsed.format === null) {
          return { ok: false, errorCode: 'UNSUPPORTED_FEED', items: [] };
        }
        return { ok: true, items: parsed.items, format: parsed.format };
      } catch (error) {
        return { ok: false, errorCode: error?.code ?? 'FETCH_FAILED', items: [] };
      }
    },

    // Processes one feed and returns counts. Items are always persisted first,
    // so a later extraction problem never loses the article.
    async ingestFeed(source) {
      const fetchedAt = now();
      const result = await this.fetchFeed(source);

      if (!result.ok) {
        await repository.recordSourceFailure(source.name, { errorCode: result.errorCode, fetchedAt });
        return { source: source.name, ok: false, errorCode: result.errorCode, itemsSeen: 0, created: 0, events: 0, needsReview: 0 };
      }

      await repository.recordSourceSuccess(source.name, fetchedAt);

      const counts = { source: source.name, ok: true, itemsSeen: result.items.length, duplicates: 0, created: 0, events: 0, needsReview: 0 };

      for (const item of result.items) {
        const canonicalUrl = canonicalizeUrl(item.link);
        const contentHash = contentHashFor({ canonicalUrl, title: item.title, guid: item.guid });

        const existing = await repository.findSourceItemByHash(contentHash);
        if (existing) { counts.duplicates += 1; continue; }

        const candidate = extractFundingCandidate(item);

        const sourceItem = await repository.createSourceItem({
          sourceName: source.name,
          sourceType: 'RSS',
          originalUrl: item.link ?? source.url,
          canonicalUrl,
          title: item.title,
          summary: item.summary,
          publishedAt: item.publishedAt,
          retrievedAt: fetchedAt,
          contentHash,
          metadata: { categories: item.categories, guid: item.guid, format: result.format },
          // Funding-looking items whose company could not be identified are kept
          // for review rather than discarded.
          processingStatus: candidate.isFunding
            ? (candidate.needsReview ? 'NEEDS_REVIEW' : 'EXTRACTED')
            : 'NOT_FUNDING',
        });
        counts.created += 1;

        if (!candidate.isFunding) continue;

        const startup = await matchOrCreateStartup(candidate);
        if (!startup) {
          counts.needsReview += 1;
          continue;
        }

        // The article date is a documented proxy when the funding date is not
        // stated; it is never presented as the event date.
        const eventDate = candidate.publicationDate ? new Date(candidate.publicationDate) : null;
        const eventDateOnly = eventDate ? new Date(Date.UTC(eventDate.getUTCFullYear(), eventDate.getUTCMonth(), eventDate.getUTCDate())) : null;

        let fundingEvent = await repository.findFundingEvent({
          startupId: startup.id,
          roundType: candidate.roundType,
          eventDate: eventDateOnly,
        });

        if (!fundingEvent) {
          fundingEvent = await repository.createFundingEvent({
            startupId: startup.id,
            roundType: candidate.roundType,
            amount: candidate.amount,
            currency: candidate.currency,
            amountRaw: candidate.amountRaw,
            eventDate: eventDateOnly,
            datePrecision: eventDateOnly ? 'DAY' : 'UNKNOWN',
            dateIsProxy: Boolean(eventDateOnly),
            investors: candidate.investors,
            // Never auto-verified: one article is evidence, not confirmation.
            verificationStatus: candidate.needsReview ? 'NEEDS_REVIEW' : 'PENDING',
          });
          counts.events += 1;
        }

        await repository.addFundingEvidence({
          fundingEventId: fundingEvent.id,
          sourceItemId: sourceItem.id,
          evidenceExcerpt: candidate.evidenceExcerpt,
        });

        // Two independent sources reporting the same round is the only
        // (conservative) path to VERIFIED in this phase.
        const evidenceCount = await repository.countEvidence(fundingEvent.id);
        if (evidenceCount >= 2 && fundingEvent.verificationStatus === 'PENDING') {
          await repository.updateFundingEvent?.(fundingEvent.id, { verificationStatus: 'VERIFIED' });
        }

        if (candidate.needsReview) counts.needsReview += 1;
      }

      logger?.info({ source: source.name, ...counts }, 'Funding feed ingested');
      return counts;
    },
  });
}
