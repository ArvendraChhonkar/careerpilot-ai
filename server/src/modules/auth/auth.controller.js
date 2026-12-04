import { toSafeUser } from '../../utils/safe-user.js';
import { REFRESH_COOKIE_NAME, setRefreshCookie, clearRefreshCookie } from './cookies.js';

export function createAuthController({ authService, config }) {
  const cookieFlags = { secure: config.nodeEnv === 'production' };

  function respondWithSession(res, status, { user, accessToken, rawRefreshToken, refreshExpiresAt }) {
    setRefreshCookie(res, rawRefreshToken, { expiresAt: refreshExpiresAt, ...cookieFlags });
    return res.status(status).json({
      success: true,
      data: {
        user: toSafeUser(user),
        accessToken,
        // Mirrors ACCESS_TOKEN_TTL_SECONDS so clients can schedule a refresh.
        expiresIn: config.accessToken.ttlSeconds,
      },
    });
  }

  return Object.freeze({
    register: async (req, res) => {
      const session = await authService.register(req.body);
      return respondWithSession(res, 201, session);
    },

    login: async (req, res) => {
      const session = await authService.login(req.body);
      return respondWithSession(res, 200, session);
    },

    refresh: async (req, res) => {
      const rawToken = req.cookies?.[REFRESH_COOKIE_NAME];
      const result = await authService.refresh(rawToken);

      if (result.status !== 'rotated') {
        clearRefreshCookie(res, cookieFlags);
        return res.status(401).json({
          success: false,
          error: { code: 'INVALID_REFRESH_TOKEN', message: 'Your session has ended. Please log in again.' },
        });
      }

      return respondWithSession(res, 200, result);
    },

    logout: async (req, res) => {
      await authService.logout(req.cookies?.[REFRESH_COOKIE_NAME]);
      clearRefreshCookie(res, cookieFlags);
      return res.status(200).json({ success: true, data: { status: 'logged_out' } });
    },
  });
}
