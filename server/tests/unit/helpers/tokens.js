import { createHmac } from 'node:crypto';

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

// HS256 JWT matching the production token service, so tests can mint a token for
// an arbitrary user id without driving a login request.
export function mintAccessToken({
  userId,
  secret,
  issuer = 'careerpilot-api',
  audience = 'careerpilot-client',
  ttlSeconds = 900,
}) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify({
    sub: userId,
    iss: issuer,
    aud: audience,
    jti: `test-${userId}`,
    iat: issuedAt,
    exp: issuedAt + ttlSeconds,
  }));
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}
