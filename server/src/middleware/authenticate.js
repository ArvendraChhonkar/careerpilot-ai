import { HttpError } from '../utils/http-errors.js';

function unauthorized() {
  return new HttpError(401, 'UNAUTHORIZED', 'A valid access token is required.');
}

export function createAuthenticate({ accessTokens, findUserById }) {
  return async (req, _res, next) => {
    const header = req.get('authorization');
    if (!header || !header.startsWith('Bearer ')) return next(unauthorized());

    const token = header.slice('Bearer '.length).trim();
    if (!token) return next(unauthorized());

    let payload;
    try {
      payload = await accessTokens.verify(token);
    } catch {
      // Expired, malformed, wrong signature/issuer/audience: all one 401 shape.
      return next(unauthorized());
    }

    // The identity always comes from the verified token, never from the request.
    const user = await findUserById(payload.sub);
    if (!user) return next(unauthorized());

    req.user = user;
    return next();
  };
}
