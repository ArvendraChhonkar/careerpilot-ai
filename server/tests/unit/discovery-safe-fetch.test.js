import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBlockedIp, assertAllowedUrl, safeFetch, SafeFetchError } from '../../src/modules/discovery/fetch/safe-fetch.js';

// --- address classification ---------------------------------------------

test('private, loopback and link-local IPv4 addresses are blocked', () => {
  const blocked = [
    '127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255',
    '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255',
    '169.254.169.254', '0.0.0.0', '100.64.0.1', '198.18.0.1',
    '224.0.0.1', '255.255.255.255',
  ];
  for (const address of blocked) assert.equal(isBlockedIp(address), true, `${address} must be blocked`);
});

test('public IPv4 addresses are allowed', () => {
  for (const address of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '17.253.144.10']) {
    assert.equal(isBlockedIp(address), false, `${address} must be allowed`);
  }
});

test('IPv6 loopback, link-local and unique-local addresses are blocked', () => {
  for (const address of ['::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', 'fd00:ec2::254']) {
    assert.equal(isBlockedIp(address), true, `${address} must be blocked`);
  }
});

test('public IPv6 addresses are allowed', () => {
  assert.equal(isBlockedIp('2606:4700::1111'), false);
  assert.equal(isBlockedIp('2001:4860:4860::8888'), false);
});

test('IPv4-mapped IPv6 cannot bypass the block', () => {
  assert.equal(isBlockedIp('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIp('::ffff:169.254.169.254'), true);
  assert.equal(isBlockedIp('::ffff:8.8.8.8'), false);
});

// --- URL validation ------------------------------------------------------

test('only http and https URLs are accepted', () => {
  assert.ok(assertAllowedUrl('https://example.com/x'));
  assert.ok(assertAllowedUrl('http://example.com/x'));
  for (const bad of ['file:///etc/passwd', 'ftp://example.com/x', 'gopher://x', 'data:text/html,x', 'javascript:alert(1)']) {
    assert.throws(() => assertAllowedUrl(bad), /http|Invalid/, `${bad} must be rejected`);
  }
});

test('URLs with embedded credentials are rejected', () => {
  assert.throws(() => assertAllowedUrl('https://user:pass@example.com/x'), /credentials/);
});

test('internal hostnames and metadata hosts are rejected', () => {
  for (const bad of [
    'http://localhost/', 'http://LOCALHOST/x', 'http://foo.localhost/', 'http://metadata/',
    'http://metadata.google.internal/', 'http://db.internal/', 'http://printer.local/',
    'http://127.0.0.1:8080/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/',
  ]) {
    assert.throws(() => assertAllowedUrl(bad), /not allowed|Invalid/, `${bad} must be rejected`);
  }
});

test('malformed URLs are rejected', () => {
  assert.throws(() => assertAllowedUrl('not a url'), /Invalid URL/);
  assert.throws(() => assertAllowedUrl(''), /Invalid URL/);
});

// --- fetching ------------------------------------------------------------

const okJson = (body = '{}') => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });

function fetchReturning(response) {
  const impl = async () => response;
  impl.calls = [];
  return impl;
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('a public URL is fetched and returned with its text', async () => {
  const result = await safeFetch('https://example.com/data', {
    fetchImpl: fetchReturning(okJson('{"ok":true}')),
    lookup: publicLookup,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.text), { ok: true });
});

test('a host resolving to a private address is rejected before fetching', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return okJson(); };

  await assert.rejects(
    () => safeFetch('https://evil.test/x', {
      fetchImpl,
      lookup: async () => [{ address: '10.0.0.5', family: 4 }],
    }),
    (error) => error.code === 'BLOCKED_ADDRESS',
  );
  assert.equal(called, false, 'no request is made for a blocked resolution');
});

test('a DNS answer mixing public and private addresses is rejected', async () => {
  await assert.rejects(
    () => safeFetch('https://mixed.test/x', {
      fetchImpl: fetchReturning(okJson()),
      lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '192.168.1.10', family: 4 }],
    }),
    (error) => error.code === 'BLOCKED_ADDRESS',
  );
});

test('a failure to resolve is reported, not retried blindly', async () => {
  await assert.rejects(
    () => safeFetch('https://nxdomain.test/', {
      fetchImpl: fetchReturning(okJson()),
      lookup: async () => { throw new Error('ENOTFOUND'); },
    }),
    (error) => error.code === 'DNS_FAILED',
  );
});

test('a redirect to a private address is rejected on the hop', async () => {
  const fetchImpl = async (url) => {
    // First hop redirects to localhost; that must be blocked before the fetch.
    return new Response('', { status: 302, headers: { location: 'http://127.0.0.1:8080/admin' } });
  };
  await assert.rejects(
    () => safeFetch('https://example.com/start', { fetchImpl, lookup: publicLookup }),
    (error) => error.code === 'BLOCKED_ADDRESS' || error.code === 'BLOCKED_HOST',
  );
});

test('redirects are followed up to the limit', async () => {
  let hops = 0;
  const fetchImpl = async () => {
    hops += 1;
    if (hops <= 2) return new Response('', { status: 302, headers: { location: `https://example.com/hop${hops}` } });
    return okJson('{"done":true}');
  };
  const result = await safeFetch('https://example.com/start', { fetchImpl, lookup: publicLookup, maxRedirects: 3 });
  assert.deepEqual(JSON.parse(result.text), { done: true });
  assert.equal(hops, 3);
});

test('too many redirects is an error, not an infinite loop', async () => {
  const fetchImpl = async () => new Response('', { status: 302, headers: { location: 'https://example.com/again' } });
  await assert.rejects(
    () => safeFetch('https://example.com/start', { fetchImpl, lookup: publicLookup, maxRedirects: 2 }),
    (error) => error.code === 'TOO_MANY_REDIRECTS',
  );
});

test('an oversized content-length is refused', async () => {
  const fetchImpl = async () => new Response('x', {
    status: 200,
    headers: { 'content-type': 'text/html', 'content-length': '10000000' },
  });
  await assert.rejects(
    () => safeFetch('https://example.com/big', { fetchImpl, lookup: publicLookup, maxResponseBytes: 1000 }),
    (error) => error.code === 'RESPONSE_TOO_LARGE',
  );
});

test('an unexpected content type is refused', async () => {
  const fetchImpl = async () => new Response('x', { status: 200, headers: { 'content-type': 'application/octet-stream' } });
  await assert.rejects(
    () => safeFetch('https://example.com/file', {
      fetchImpl,
      lookup: publicLookup,
      acceptedContentTypes: ['application/json'],
    }),
    (error) => error.code === 'UNSUPPORTED_CONTENT_TYPE',
  );
});

test('a non-2xx response surfaces as an http error', async () => {
  const fetchImpl = async () => new Response('nope', { status: 404 });
  await assert.rejects(
    () => safeFetch('https://example.com/missing', { fetchImpl, lookup: publicLookup }),
    (error) => error.code === 'HTTP_ERROR',
  );
});

test('a timeout aborts the request', async () => {
  const fetchImpl = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  await assert.rejects(
    () => safeFetch('https://slow.test/', { fetchImpl, lookup: publicLookup, timeoutMs: 30 }),
    (error) => error.code === 'TIMEOUT',
  );
});

test('a network failure is a controlled error', async () => {
  const fetchImpl = async () => { throw new Error('ECONNRESET'); };
  await assert.rejects(
    () => safeFetch('https://gone.test/', { fetchImpl, lookup: publicLookup }),
    (error) => error instanceof SafeFetchError && error.code === 'NETWORK_ERROR',
  );
});
