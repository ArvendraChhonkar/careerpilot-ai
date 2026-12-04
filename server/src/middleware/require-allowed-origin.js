import { HttpError } from '../utils/http-errors.js';

// CSRF defence for cookie-authenticated state-changing routes. A cross-site
// page can cause the browser to send the refresh cookie, but it cannot forge
// the Origin header, so an exact allowlist check blocks it.
//
// In production a missing Origin is rejected. In development/test it is
// allowed so curl and server-to-server calls work; `allowMissingOrigin` makes
// that explicit for tests.
export function createRequireAllowedOrigin({ allowedOrigins, environment, allowMissingOrigin }) {
  const requireOrigin = allowMissingOrigin === undefined ? environment === 'production' : !allowMissingOrigin;

  return (req, _res, next) => {
    const origin = req.get('origin');

    if (!origin) {
      if (requireOrigin) {
        return next(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'The request origin is not allowed.'));
      }
      return next();
    }

    if (!allowedOrigins.includes(origin)) {
      return next(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'The request origin is not allowed.'));
    }

    return next();
  };
}
