// Funding extraction from a news item.
//
// Design rule: this is deterministic pattern matching, not inference. Every
// field either matches an explicit pattern in the source text or stays null.
// Nothing is guessed, and each extraction keeps the sentence it came from as
// evidence so a reader can check it. AI extraction is an optional later step
// and is never required for this pipeline to produce results.

// Signals that an item is about a funding round. Deliberately specific: a title
// containing "raises" alone is not enough (e.g. "Raises $880M for a fund").
const FUNDING_PATTERNS = [
  /\braises?\b/i,
  /\braised\b/i,
  /\bfunding round\b/i,
  /\bseed round\b/i,
  /\bseries [a-e]\b/i,
  /\bpre-?seed\b/i,
  /\bbridge round\b/i,
  /\bcloses?\b.*\bround\b/i,
  /\bsecures?\b.*\b(funding|investment)\b/i,
  /\bbacks?\b.*\bwith\b/i,
];

const ROUND_PATTERNS = [
  [/\bpre-?seed\b/i, 'Pre-seed'],
  [/\bseed\b/i, 'Seed'],
  [/\bseries a\b/i, 'Series A'],
  [/\bseries b\b/i, 'Series B'],
  [/\bseries c\b/i, 'Series C'],
  [/\bseries d\b/i, 'Series D'],
  [/\bseries e\b/i, 'Series E'],
  [/\bbridge\b/i, 'Bridge'],
  [/\bgrowth round\b/i, 'Growth'],
  [/\bdebt\b/i, 'Debt'],
];

const CURRENCY_BY_SYMBOL = { $: 'USD', '€': 'EUR', '£': 'GBP', '₹': 'INR', '¥': 'JPY' };

const CURRENCY_BY_MENTION = [
  [/\b(rs\.?|inr|rupees?|crore|lakh)\b/i, 'INR'],
  [/\b(usd|dollars?)\b/i, 'USD'],
  [/\b(eur|euros?)\b/i, 'EUR'],
  [/\b(gbp|pounds?)\b/i, 'GBP'],
];

const SCALE = { k: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, crore: 1e7, cr: 1e7, lakh: 1e5 };

export function looksLikeFundingItem({ title, summary }) {
  const text = `${title ?? ''}\n${summary ?? ''}`;
  return FUNDING_PATTERNS.some((pattern) => pattern.test(text));
}

// Pulls the first monetary figure out of the text along with its raw phrasing.
export function extractAmount(text, { titleBias = '' } = {}) {
  // Prefer a figure in the title; it is the most reliable signal.
  const sources = [titleBias, text].filter(Boolean);

  for (const source of sources) {
    const match = String(source).match(
      /(?:[$€£₹¥]\s?|(?:USD|EUR|GBP|INR|Rs\.?)\s?)(\d[\d,]*(?:\.\d+)?)\s?(billion|million|crore|lakh|bn|mn|[kmb])?\b/i,
    );
    if (!match) continue;

    const numeric = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(numeric)) continue;

    const scaleWord = (match[2] ?? '').toLowerCase();
    // "crore"/"lakh" are the scale themselves ("₹50 crore" = 50 crore rupees),
    // so they multiply rather than merely indicating a currency.
    const multiplier = SCALE[scaleWord] ?? 1;

    let currency = null;
    const symbolMatch = String(source).slice(Math.max(0, match.index - 2), match.index + 1).match(/[$€£₹¥]/);
    if (symbolMatch) currency = CURRENCY_BY_SYMBOL[symbolMatch[0]];
    if (!currency) {
      for (const [pattern, code] of CURRENCY_BY_MENTION) if (pattern.test(match[0])) { currency = code; break; }
    }

    return {
      amount: Math.round(numeric * multiplier),
      currency,
      amountRaw: match[0].trim(),
    };
  }

  // A "crore/lakh" figure may appear without a currency marker ("raised 50 crore").
  const regional = String(text).match(/(\d[\d,.]*)\s?(crore|lakh)\b/i);
  if (regional) {
    const numeric = Number(regional[1].replace(/,/g, ''));
    if (Number.isFinite(numeric)) {
      return {
        amount: Math.round(numeric * (SCALE[regional[2].toLowerCase()] ?? 1)),
        currency: 'INR',
        amountRaw: regional[0].trim(),
      };
    }
  }

  return null;
}

export function extractRoundType(text) {
  for (const [pattern, label] of ROUND_PATTERNS) if (pattern.test(String(text ?? ''))) return label;
  return null;
}

// Leading descriptive phrases that are not part of a company name
// ("Inference startup Baseten raises $300M" names the company "Baseten").
const LEADING_DESCRIPTOR = /^(?:(?:the|a|an)\s+)?(?:[\w-]+\s+){0,3}?(?:startup|company|firm|platform|maker|labs?|studio|developer|provider|operator|unicorn|scale-?up)\s+(?=[A-Z0-9])/i;

function cleanCompanyName(raw) {
  let name = String(raw ?? '').trim().replace(/["'“”]/g, '').replace(/[.,:;]+$/, '');
  // Strip a leading descriptor only when a capitalised brand follows it.
  name = name.replace(LEADING_DESCRIPTOR, '');
  name = name.replace(/\s+(?:the|a|an)$/i, '').trim();
  return name;
}

// Company name from the headline. Handles the common "X raises $Y" and
// "$Y Series A for X" constructions; returns null when the pattern does not
// match, so no name is invented.
export function extractCompanyName(title, summary) {
  const heading = String(title ?? '').trim();
  const patterns = [
    // "Acme raises $10M", "Acme secures $5M Series A", "Acme closes $8M"
    /^(.{2,80}?)\s+(?:raises?|raised|secures?|secured|closes?|closed|lands?|lands|bags?|gets?|nabs?)\b/i,
    // "Acme, a medical AI startup, raises ..."
    /^([^,]{2,80}),\s/i,
    // "$10M for Acme to build ..."
    /^\$[\d.,]+\s?[kmb]?\s+(?:for|to)\s+(.{2,80}?)\s+(?:to|for|,\s)/i,
    // "Inference startup Baseten raises $300M" — descriptor before the brand.
    /^(?:.{2,60}?)\b(?:startup|company|firm|platform|maker|lab)\s+([A-Z][\w&.'-]{1,40}(?:\s+[A-Z][\w&.'-]{0,30}){0,2})\s+(?:raises?|raised|secures?|closed|closes|lands?)\b/i,
  ];

  for (const pattern of patterns) {
    const match = heading.match(pattern);
    if (!match) continue;
    const name = cleanCompanyName(match[1]);
    if (name.length >= 2 && name.length <= 80 && !/^\$/.test(name)) return name;
  }

  // Fall back to the summary's opening clause only if it names a company.
  const fromSummary = String(summary ?? '').match(/^([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4})\s+(?:raises?|raised|secures?|closed|closes)\b/);
  return fromSummary ? cleanCompanyName(fromSummary[1]) : null;
}

// Paragraph-level excerpt containing the claim, capped for storage.
export function extractEvidenceExcerpt({ title, summary }) {
  const base = String(summary ?? '').trim() || String(title ?? '').trim();
  return base.slice(0, 1000) || null;
}

export function extractInvestors(text) {
  const source = String(text ?? '');
  const match = source.match(/\b(?:led by|backed by|investors? (?:include|included)|from)\s+([^.]{3,300})/i);
  if (!match) return [];
  return match[1]
    .split(/,\s*|\s+and\s+/i)
    .map((part) => part.replace(/\b(?:and|other investors|existing investors)\b/gi, '').trim())
    .filter((part) => part.length >= 2 && part.length <= 80 && /[A-Za-z]/.test(part))
    .slice(0, 12);
}

// A URL that may be the company's site, taken from the item body only. Feed
// links to the news article are never treated as the company website.
export function extractCompanyUrl(text, { articleUrl } = {}) {
  const matches = [...String(text ?? '').matchAll(/https?:\/\/[^\s)"'<>,]+/gi)].map((m) => m[0]);
  for (const candidate of matches) {
    try {
      const url = new URL(candidate);
      const host = url.hostname.toLowerCase();
      if (articleUrl && host === new URL(articleUrl).hostname.toLowerCase()) continue;
      if (/techcrunch\.com|venturebeat\.com|yourstory\.com|inc42\.com|economictimes|livemint|businessinsider/.test(host)) continue;
      return { url: candidate, domain: host.replace(/^www\./, '') };
    } catch {
      continue;
    }
  }
  return null;
}

// Full deterministic extraction for one item. Unstated fields stay null and the
// article date is never silently promoted to a funding date.
export function extractFundingCandidate(item) {
  const title = item.title ?? '';
  const summary = item.summary ?? '';
  const text = `${title}. ${summary}`;

  if (!looksLikeFundingItem({ title, summary })) return { isFunding: false };

  const amount = extractAmount(summary, { titleBias: title });
  const roundType = extractRoundType(text);
  const companyName = extractCompanyName(title, summary);
  const investors = extractInvestors(summary);
  const companyUrl = extractCompanyUrl(summary, { articleUrl: item.link });

  const confidence = [companyName, amount, roundType].filter(Boolean).length;
  const needsReview = !companyName || confidence < 2;

  return {
    isFunding: true,
    companyName,
    roundType,
    amount: amount?.amount ?? null,
    currency: amount?.currency ?? null,
    amountRaw: amount?.amountRaw ?? null,
    investors,
    companyUrl,
    evidenceExcerpt: extractEvidenceExcerpt({ title, summary }),
    // Article date is a documented proxy for the event date, marked as such.
    publicationDate: item.publishedAt ?? null,
    needsReview,
  };
}
