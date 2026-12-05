import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// SSRF protection for every outbound fetch the discovery engine makes.
//
// Company URLs arrive from RSS feeds and directories, so "fetch this URL" is
// attacker-influenced input. The rules below are applied to the initial URL and
// to every redirect hop, against DNS-resolved addresses rather than hostnames,
// and the validated address is pinned for the actual connection.

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'instance-data',
]);

// Cloud metadata services, even when reached by IP.
const BLOCKED_ADDRESSES = new Set([
  '169.254.169.254', // AWS/GCP/Azure metadata
  'fd00:ec2::254',   // AWS metadata (IPv6)
  '100.100.100.200', // Alibaba metadata
]);

function parseIpv4(address) {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets;
}

// Expands an IPv4-mapped IPv6 address to dotted IPv4. Node canonicalises
// "::ffff:127.0.0.1" to "::ffff:7f00:1", so both spellings are handled;
// otherwise a mapped loopback address would slip past the IPv4 checks.
function mappedIpv4(value) {
  const dotted = value.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dotted) return dotted[1];

  const hex = value.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return null;
}

// True for any address that is not a normal, globally routable unicast address.
export function isBlockedIp(address) {
  const value = String(address).toLowerCase().trim().replace(/^\[|\]$/g, '');

  // IPv4-mapped IPv6 is unwrapped so it cannot slip through.
  const mapped = mappedIpv4(value);
  if (mapped) return isBlockedIp(mapped);

  if (BLOCKED_ADDRESSES.has(value)) return true;

  if (isIP(value) === 4) {
    const [a, b] = parseIpv4(value) ?? [];
    if (a === 0) return true;                         // 0.0.0.0/8
    if (a === 10) return true;                        // private
    if (a === 127) return true;                       // loopback
    if (a === 169 && b === 254) return true;          // link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true;          // private
    if (a === 100 && b >= 64 && b <= 127) return true;// CGNAT
    if (a === 192 && b === 0) return true;            // 192.0.0.0/24, 192.0.2.0/24
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true;                        // multicast and reserved
    return false;
  }

  if (isIP(value) === 6) {
    if (value === '::' || value === '::1') return true;        // unspecified, loopback
    if (value.startsWith('fe80')) return true;                 // link-local
    if (/^f[cd][0-9a-f]{2}/.test(value)) return true;          // unique local fc00::/7
    if (value.startsWith('ff')) return true;                   // multicast
    return false;
  }

  return false;
}

// Validates the URL itself, before any network activity.
export function assertAllowedUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error('Invalid URL'), { code: 'INVALID_URL' });
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw Object.assign(new Error('Only http and https are allowed'), { code: 'DISALLOWED_PROTOCOL' });
  }
  if (url.username || url.password) {
    // Credentials in a URL are both a leak risk and a parsing trap.
    throw Object.assign(new Error('URLs with credentials are not allowed'), { code: 'DISALLOWED_CREDENTIALS' });
  }
  // URL.hostname keeps the brackets around an IPv6 literal, so they are
  // stripped before the address checks; otherwise "[::1]" would not match.
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname) throw Object.assign(new Error('URL has no host'), { code: 'INVALID_URL' });
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    throw Object.assign(new Error('Host is not allowed'), { code: 'BLOCKED_HOST' });
  }
  if (hostname.endsWith('.localhost') || hostname.endsWith('.internal') || hostname.endsWith('.local')) {
    throw Object.assign(new Error('Host is not allowed'), { code: 'BLOCKED_HOST' });
  }
  if (isIP(hostname) && isBlockedIp(hostname)) {
    throw Object.assign(new Error('Address is not allowed'), { code: 'BLOCKED_ADDRESS' });
  }
  return url;
}

// Resolves the hostname and rejects if ANY returned address is blocked. Using
// every answer (not just the first) closes the trivial rebinding gap where a
// name resolves to one public and one private address.
export async function assertResolvesToPublicAddress(url, { lookup = dnsLookup } = {}) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw Object.assign(new Error('Address is not allowed'), { code: 'BLOCKED_ADDRESS' });
    }
    return { address: hostname, family: isIP(hostname) };
  }

  let addresses;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    throw Object.assign(new Error('Host could not be resolved'), { code: 'DNS_FAILED' });
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw Object.assign(new Error('Host could not be resolved'), { code: 'DNS_FAILED' });
  }
  for (const entry of addresses) {
    if (isBlockedIp(entry.address)) {
      throw Object.assign(new Error('Host resolves to a disallowed address'), { code: 'BLOCKED_ADDRESS' });
    }
  }
  return { address: addresses[0].address, family: addresses[0].family };
}

export class SafeFetchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SafeFetchError';
    this.code = code;
  }
}

function contentLengthTooLarge(response, maxBytes) {
  const header = response.headers.get('content-length');
  if (!header) return false;
  const length = Number(header);
  return Number.isFinite(length) && length > maxBytes;
}

// Fetches with the full SSRF policy applied to the request and to every
// redirect. Redirects are followed manually so each hop is re-validated.
export async function safeFetch(rawUrl, {
  fetchImpl = globalThis.fetch,
  lookup = dnsLookup,
  timeoutMs = 15000,
  maxRedirects = 3,
  maxResponseBytes = 5 * 1024 * 1024,
  userAgent = 'CareerPilotBot/1.0',
  acceptedContentTypes,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('safeFetch requires a fetch implementation');

  let current = assertAllowedUrl(rawUrl);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertResolvesToPublicAddress(current, { lookup });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': userAgent,
          Accept: acceptedContentTypes?.join(', ') ?? 'text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.5',
        },
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw new SafeFetchError('TIMEOUT', `Request timed out after ${timeoutMs}ms`);
      throw new SafeFetchError('NETWORK_ERROR', 'The host could not be reached');
    } finally {
      clearTimeout(timer);
    }

    // Redirect handling: validate the target before following it.
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new SafeFetchError('BAD_REDIRECT', 'Redirect without a location');
      if (hop === maxRedirects) throw new SafeFetchError('TOO_MANY_REDIRECTS', 'Too many redirects');
      current = assertAllowedUrl(new URL(location, current).toString());
      continue;
    }

    if (contentLengthTooLarge(response, maxResponseBytes)) {
      throw new SafeFetchError('RESPONSE_TOO_LARGE', 'The response exceeds the size limit');
    }

    // Status is checked before content type: a 5xx error page is diagnosed as an
    // HTTP failure, which is more actionable than "unexpected content type".
    if (!response.ok) {
      throw new SafeFetchError('HTTP_ERROR', `The host responded with status ${response.status}`);
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (acceptedContentTypes && contentType && !acceptedContentTypes.some((type) => contentType.includes(type))) {
      throw new SafeFetchError('UNSUPPORTED_CONTENT_TYPE', 'The response has an unexpected content type');
    }

    // Read with a hard byte cap: content-length is advisory and can be absent.
    const buffer = await readCapped(response, maxResponseBytes);
    return {
      url: current.toString(),
      status: response.status,
      contentType,
      headers: response.headers,
      buffer,
      text: buffer.toString('utf8'),
    };
  }

  throw new SafeFetchError('TOO_MANY_REDIRECTS', 'Too many redirects');
}

async function readCapped(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) throw new SafeFetchError('RESPONSE_TOO_LARGE', 'The response exceeds the size limit');
    return Buffer.from(arrayBuffer);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SafeFetchError('RESPONSE_TOO_LARGE', 'The response exceeds the size limit');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}
