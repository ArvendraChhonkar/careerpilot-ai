import { SignJWT, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';

const ALGORITHM = 'HS256';

export function createAccessTokenService({ secret, issuer, audience, ttlSeconds }) {
  const key = new TextEncoder().encode(secret);
  if (key.byteLength < 32) {
    throw new TypeError('Access token secret must be at least 32 bytes');
  }

  return Object.freeze({
    async issue({ userId, now = Date.now() }) {
      const issuedAt = Math.floor(now / 1000);
      return new SignJWT({})
        .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
        .setSubject(userId)
        .setIssuer(issuer)
        .setAudience(audience)
        .setJti(randomUUID())
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + ttlSeconds)
        .sign(key);
    },

    // Resolves to the payload, or throws. Callers translate that into a generic
    // 401 so verification failures never leak details.
    async verify(token) {
      const { payload } = await jwtVerify(token, key, {
        algorithms: [ALGORITHM],
        issuer,
        audience,
      });
      return payload;
    },
  });
}
