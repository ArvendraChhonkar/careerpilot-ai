// Minimal, dependency-free RSS/Atom parser.
//
// A full XML library would add weight for the small, well-formed vocabulary
// feeds actually use. This handles the RSS 2.0 and Atom constructs found in
// practice (CDATA, namespaced tags, self-closing elements) and returns nothing
// on malformed input rather than throwing into the caller.

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

function unwrap(text) {
  const cdata = String(text ?? '').match(/<!\[CDATA\[([\s\S]*?)\]\]>/g);
  if (cdata) {
    // A value can mix CDATA and plain text; keep everything, stripped of markers.
    return decodeEntities(String(text).replace(/<!\[CDATA\[|\]\]>/g, ''));
  }
  return decodeEntities(text);
}

// Reads the first occurrence of a tag, tolerating namespace prefixes.
function tagValue(block, tagName) {
  const pattern = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i');
  const match = String(block).match(pattern);
  if (match) return unwrap(match[1]).trim();

  // Self-closing form, e.g. <link href="..."/> (Atom).
  const selfClosing = new RegExp(`<${tagName}(?:\\s[^>]*)/>`, 'i');
  const selfMatch = String(block).match(selfClosing);
  return selfMatch ? '' : null;
}

function attributeValue(block, tagName, attribute) {
  const pattern = new RegExp(`<${tagName}[^>]*\\b${attribute}\\s*=\\s*("([^"]*)"|'([^']*)')[^>]*>`, 'i');
  const match = String(block).match(pattern);
  return match ? decodeEntities(match[2] ?? match[3] ?? '').trim() : null;
}

// Atom <link> carries rel/href attributes rather than text content.
function atomLink(block) {
  const alternate = block.match(/<link[^>]*rel\s*=\s*["']alternate["'][^>]*>/i);
  const chosen = alternate ? alternate[0] : (block.match(/<link[^>]*href\s*=\s*["'][^"']+["'][^>]*>/i)?.[0] ?? null);
  if (!chosen) return null;
  const href = chosen.match(/href\s*=\s*["']([^"']+)["']/i);
  return href ? decodeEntities(href[1]).trim() : null;
}

function stripMarkup(html) {
  return String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Returns normalised feed entries. `null` means "could not parse", which the
// caller records as a source failure instead of silently ingesting nothing.
export function parseFeed(xml, { feedName = 'unknown' } = {}) {
  const text = String(xml ?? '');
  if (!text.trim()) return { items: [], format: null };

  const isAtom = /<feed[\s>]/i.test(text) && !/<rss[\s>]/i.test(text);
  const isRss = /<rss[\s>]|<rdf:RDF[\s>]/i.test(text);
  if (!isAtom && !isRss) return { items: [], format: null, reason: 'unsupported_format' };

  const blocks = isAtom
    ? text.split(/<entry[\s>]/i).slice(1)
    : text.split(/<item[\s>]/i).slice(1);

  const items = blocks.map((block) => {
    const link = isAtom
      ? (atomLink(block) ?? tagValue(block, 'id'))
      : (tagValue(block, 'link') || tagValue(block, 'guid') || attributeValue(block, 'link', 'href'));

    const title = tagValue(block, 'title');
    const summaryHtml = tagValue(block, 'description')
      ?? tagValue(block, 'summary')
      ?? tagValue(block, 'content:encoded')
      ?? tagValue(block, 'content')
      ?? '';
    const publishedRaw = tagValue(block, 'pubDate')
      ?? tagValue(block, 'published')
      ?? tagValue(block, 'updated')
      ?? tagValue(block, 'dc:date');

    const publishedAt = publishedRaw ? new Date(publishedRaw) : null;
    const guid = tagValue(block, 'guid') ?? tagValue(block, 'id');

    if (!link && !title) return null;

    return {
      sourceName: feedName,
      title: title ? stripMarkup(title).slice(0, 500) : null,
      link: link ?? null,
      summary: summaryHtml ? stripMarkup(summaryHtml).slice(0, 4000) : null,
      summaryHtml: summaryHtml ? String(summaryHtml).slice(0, 20000) : null,
      publishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt : null,
      guid: guid ? String(guid).trim() : null,
      categories: [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)]
        .map((match) => stripMarkup(unwrap(match[1])).trim())
        .filter(Boolean)
        .slice(0, 20),
    };
  }).filter(Boolean);

  return { items, format: isAtom ? 'atom' : 'rss' };
}
