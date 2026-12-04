export const REFRESH_COOKIE_NAME = 'careerpilot_refresh';

// The cookie is scoped to /api/auth so it is never sent to other API modules.
const COOKIE_PATH = '/api/auth';

export function refreshCookieOptions({ secure }) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: COOKIE_PATH,
    maxAge: undefined, // session cookie: expiry is enforced by the database record
  };
}

export function setRefreshCookie(res, rawToken, { secure, expiresAt }) {
  res.cookie(REFRESH_COOKIE_NAME, rawToken, {
    ...refreshCookieOptions({ secure }),
    // A browser cookie lifetime mirroring the family expiry keeps the jar tidy;
    // the authoritative check is still `expiresAt` in PostgreSQL.
    expires: expiresAt,
  });
}

export function clearRefreshCookie(res, { secure }) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: COOKIE_PATH,
  });
}
