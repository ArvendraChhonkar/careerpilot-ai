import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFeed } from '../../src/modules/discovery/funding/rss-parser.js';
import {
  extractAmount,
  extractCompanyName,
  extractCompanyUrl,
  extractFundingCandidate,
  extractInvestors,
  extractRoundType,
  looksLikeFundingItem,
} from '../../src/modules/discovery/funding/funding-extraction.js';
import { createFundingService } from '../../src/modules/discovery/funding/funding.service.js';
import { canonicalizeUrl, contentHashFor, domainFromUrl, slugifyCompanyName } from '../../src/modules/discovery/discovery.repository.js';

// --- RSS parsing ---------------------------------------------------------

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>Feed</title>
<item><title>Acme raises $10M</title><link>https://news.test/acme?utm_source=x</link>
<pubDate>Mon, 02 Nov 2026 10:00:00 +0000</pubDate><guid>acme-1</guid>
<description><![CDATA[<p>Acme raised <b>$10M</b> led by Sequoia.</p>]]></description>
<category>Funding</category></item>
<item><title>Second item</title><link>https://news.test/second</link><description>Plain text</description></item>
</channel></rss>`;

test('RSS items are parsed with CDATA, dates and categories', () => {
  const { items, format } = parseFeed(RSS);
  assert.equal(format, 'rss');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Acme raises $10M');
  assert.equal(items[0].link, 'https://news.test/acme?utm_source=x');
  assert.match(items[0].summary, /Acme raised \$10M/);
  assert.ok(items[0].publishedAt instanceof Date);
  assert.deepEqual(items[0].categories, ['Funding']);
  assert.equal(items[1].publishedAt, null, 'a missing date stays null');
});

test('Atom feeds are parsed', () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
  <title>Atom entry</title><link rel="alternate" href="https://atom.test/1"/>
  <published>2026-11-01T00:00:00Z</published><summary>Summary</summary></entry></feed>`;
  const { items, format } = parseFeed(atom);
  assert.equal(format, 'atom');
  assert.equal(items[0].link, 'https://atom.test/1');
});

test('invalid and empty feeds are reported, not thrown', () => {
  assert.deepEqual(parseFeed('').items, []);
  const bad = parseFeed('<html><body>not a feed</body></html>');
  assert.equal(bad.format, null);
  assert.equal(bad.reason, 'unsupported_format');
});

// --- extraction ----------------------------------------------------------

test('funding signals are detected without matching general news', () => {
  assert.equal(looksLikeFundingItem({ title: 'Acme raises $12M Series A' }), true);
  assert.equal(looksLikeFundingItem({ title: 'Acme closes seed round' }), true);
  assert.equal(looksLikeFundingItem({ title: 'Acme secures investment from X' }), true);
  assert.equal(looksLikeFundingItem({ title: 'Hiring slows in tech' }), false);
});

test('amounts are parsed with currency and scale', () => {
  assert.deepEqual(extractAmount('raised $12M'), { amount: 12_000_000, currency: 'USD', amountRaw: '$12M' });
  assert.equal(extractAmount('₹50 crore seed').amount, 500_000_000);
  assert.equal(extractAmount('₹50 crore seed').currency, 'INR');
  assert.equal(extractAmount('€3 million round').amount, 3_000_000);
  assert.equal(extractAmount('$2.5 billion').amount, 2_500_000_000);
  assert.equal(extractAmount('no figures here'), null);
});

test('round types are recognised, including pre-seed and bridge', () => {
  assert.equal(extractRoundType('Series A round'), 'Series A');
  assert.equal(extractRoundType('pre-seed funding'), 'Pre-seed');
  assert.equal(extractRoundType('bridge round'), 'Bridge');
  assert.equal(extractRoundType('unspecified round'), null);
});

test('company names are extracted only from recognised headline shapes', () => {
  assert.equal(extractCompanyName('Acme AI raises $12M Series A'), 'Acme AI');
  assert.equal(extractCompanyName('Zenith Labs secures $5M'), 'Zenith Labs');
  assert.equal(extractCompanyName('$8M for MedVision to expand radiology'), 'MedVision');
  assert.equal(extractCompanyName('Funding falls across the sector'), null, 'no invented name');
});

test('investors are extracted when explicitly listed', () => {
  assert.deepEqual(extractInvestors('led by Sequoia India'), ['Sequoia India']);
  assert.deepEqual(extractInvestors('from Accel and Blume Ventures'), ['Accel', 'Blume Ventures']);
  assert.deepEqual(extractInvestors('no investor named'), []);
});

test('a company URL is taken only when it is not the article link', () => {
  const found = extractCompanyUrl('See https://acme.ai for details', { articleUrl: 'https://news.test/story' });
  assert.deepEqual(found, { url: 'https://acme.ai', domain: 'acme.ai' });

  const sameHost = extractCompanyUrl('https://news.test/story', { articleUrl: 'https://news.test/story' });
  assert.equal(sameHost, null, 'the article itself is not the company website');

  const publisher = extractCompanyUrl('via https://techcrunch.com/x', {});
  assert.equal(publisher, null, 'a news publisher is not the company website');
});

test('a candidate never invents missing fields', () => {
  const candidate = extractFundingCandidate({ title: 'Acme raises an undisclosed amount', summary: '', publishedAt: new Date('2026-11-01') });
  assert.equal(candidate.isFunding, true);
  assert.equal(candidate.amount, null);
  assert.equal(candidate.currency, null);
  assert.equal(candidate.roundType, null);
  assert.equal(candidate.companyName, 'Acme');
});

test('a non-funding item is marked as such and produces nothing', () => {
  assert.deepEqual(extractFundingCandidate({ title: 'Tech layoffs continue', summary: 'More cuts.' }), { isFunding: false });
});

// --- canonicalisation ----------------------------------------------------

test('URLs are canonicalised for de-duplication', () => {
  assert.equal(canonicalizeUrl('https://www.Example.com/Story/?utm_source=x&utm_medium=y'), 'https://example.com/Story');
  assert.equal(canonicalizeUrl('https://example.com/a/?keep=1&utm_source=x'), 'https://example.com/a?keep=1');
  assert.equal(canonicalizeUrl('not a url'), null);
});

test('content hashes make duplicates detectable', () => {
  const one = contentHashFor({ canonicalUrl: 'https://a.test/x', title: 'T', guid: 'g' });
  const same = contentHashFor({ canonicalUrl: 'https://a.test/x', title: 'T', guid: 'g' });
  const different = contentHashFor({ canonicalUrl: 'https://a.test/x', title: 'T2', guid: 'g' });
  assert.equal(one, same);
  assert.notEqual(one, different);
});

test('company slugs normalise names and domains', () => {
  assert.equal(slugifyCompanyName('Acme AI, Inc.'), 'acme-ai-inc');
  assert.equal(slugifyCompanyName('Smith & Sons'), 'smith-and-sons');
  assert.equal(domainFromUrl('https://www.acme.ai/about'), 'acme.ai');
  assert.equal(domainFromUrl('nonsense'), null);
});

// --- ingestion service ---------------------------------------------------

function buildHarness(fetcher) {
  const state = { startups: new Map(), items: new Map(), events: [], evidence: [], successes: [], failures: [] };
  const repository = {
    async findStartupByDomain(domain) { return [...state.startups.values()].find((s) => s.canonicalDomain === domain) ?? null; },
    async findStartupBySlug(slug) { return state.startups.get(slug) ?? null; },
    async findStartupByAliasName() { return null; },
    async createStartup(data) { const row = { id: `s${state.startups.size}`, ...data }; state.startups.set(data.slug, row); return row; },
    async addAlias() { return null; },
    async findSourceItemByHash(hash) { return state.items.has(hash) ? { id: state.items.get(hash) } : null; },
    async createSourceItem(data) { const id = `i${state.items.size}`; state.items.set(data.contentHash, id); return { id, ...data }; },
    async recordSourceSuccess(name, at) { state.successes.push({ name, at }); },
    async recordSourceFailure(name, info) { state.failures.push({ name, ...info }); },
    async findFundingEvent({ startupId, roundType, eventDate }) {
      return state.events.find((e) => e.startupId === startupId && e.roundType === roundType && String(e.eventDate) === String(eventDate)) ?? null;
    },
    async createFundingEvent(data) { const row = { id: `e${state.events.length}`, ...data }; state.events.push(row); return row; },
    async updateFundingEvent(id, data) { const row = state.events.find((e) => e.id === id); Object.assign(row, data); return row; },
    async addFundingEvidence(data) { state.evidence.push(data); },
    async countEvidence(id) { return state.evidence.filter((e) => e.fundingEventId === id).length; },
  };

  const service = createFundingService({
    repository,
    logger: { info() {}, warn() {} },
    fetchImpl: fetcher,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    timeoutMs: 5000,
    maxResponseBytes: 1_000_000,
    maxRedirects: 2,
    userAgent: 'test',
    now: () => new Date('2026-12-05T00:00:00Z'),
  });
  return { service, state, repository };
}

const feedResponse = (xml) => async () => new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml' } });

test('ingesting a feed creates a startup, an event and evidence', async () => {
  const { service, state } = buildHarness(feedResponse(RSS));
  const result = await service.ingestFeed({ name: 'news', url: 'https://news.test/feed' });

  assert.equal(result.ok, true);
  assert.equal(result.created, 2, 'both items are stored, funding or not');
  assert.equal(result.events, 1);
  assert.equal(state.startups.size, 1);
  assert.equal(state.events.length, 1);
  assert.equal(state.evidence.length, 1);

  const event = state.events[0];
  assert.equal(event.amount, 10_000_000);
  assert.equal(event.currency, 'USD');
  assert.equal(event.dateIsProxy, true, 'the article date is recorded as a proxy');
  assert.equal(event.verificationStatus, 'PENDING', 'one article is not verification');
  assert.equal(state.successes.length, 1);
});

test('re-ingesting the same feed creates no duplicates', async () => {
  const { service, state } = buildHarness(feedResponse(RSS));
  await service.ingestFeed({ name: 'news', url: 'https://news.test/feed' });
  const second = await service.ingestFeed({ name: 'news', url: 'https://news.test/feed' });

  assert.equal(second.created, 0);
  assert.equal(second.duplicates, 2);
  assert.equal(state.events.length, 1);
});

test('two outlets reporting the same round share one event with two evidence records', async () => {
  const one = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item><title>Acme raises $10M</title><link>https://news.test/acme</link>
    <pubDate>Mon, 02 Nov 2026 10:00:00 +0000</pubDate><description>Acme raised $10M led by Sequoia.</description></item>
  </channel></rss>`;
  const two = one.replace('https://news.test/acme', 'https://other.test/acme').replace('news.test', 'other.test');

  const harness = buildHarness(feedResponse(one));
  await harness.service.ingestFeed({ name: 'feedA', url: 'https://news.test/feed' });
  harness.service = createFundingService({
    repository: harness.repository,
    logger: { info() {}, warn() {} },
    fetchImpl: feedResponse(two),
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    timeoutMs: 5000,
    maxResponseBytes: 1_000_000,
    maxRedirects: 2,
    userAgent: 'test',
    now: () => new Date('2026-12-05T00:00:00Z'),
  });
  await harness.service.ingestFeed({ name: 'feedB', url: 'https://other.test/feed' });

  assert.equal(harness.state.events.length, 1, 'one round, not two');
  assert.equal(harness.state.evidence.length, 2, 'both articles are preserved as evidence');
  assert.equal(harness.state.events[0].verificationStatus, 'VERIFIED', 'two independent sources');

  const serialised = JSON.stringify(harness.state.events[0]);
  assert.doesNotMatch(serialised, /sourceItemId.*undefined/);
});

test('an unparseable item is stored for review rather than discarded', async () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item><title>Funding news with no company name</title><link>https://news.test/x</link>
    <description>Someone raised money somewhere.</description></item></channel></rss>`;
  const { service, state } = buildHarness(feedResponse(xml));
  const result = await service.ingestFeed({ name: 'news', url: 'https://news.test/feed' });

  assert.equal(result.created, 1, 'the article is kept');
  assert.equal(result.needsReview, 1);
  const stored = [...state.items.keys()];
  assert.equal(stored.length, 1);
});

test('a failed fetch records source health and stores nothing', async () => {
  const { service, state } = buildHarness(async () => new Response('nope', { status: 500 }));
  const result = await service.ingestFeed({ name: 'news', url: 'https://news.test/feed' });

  assert.equal(result.ok, false);
  assert.equal(result.created, 0);
  assert.equal(state.items.size, 0);
  assert.equal(state.failures.length, 1);
  assert.equal(state.failures[0].errorCode, 'HTTP_ERROR');
});

test('an invalid feed is reported without throwing', async () => {
  const { service, state } = buildHarness(feedResponse('<html>not a feed</html>'));
  const result = await service.ingestFeed({ name: 'news', url: 'https://news.test/feed' });

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'UNSUPPORTED_FEED');
  assert.equal(state.items.size, 0);
});

test('ingestion works with no AI provider available', async () => {
  // The service never imports an AI client; this asserts the contract explicitly.
  const { service, state } = buildHarness(feedResponse(RSS));
  const result = await service.ingestFeed({ name: 'news', url: 'https://news.test/feed' });
  assert.equal(result.ok, true);
  assert.equal(state.events.length, 1);
});
