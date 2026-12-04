import { HttpError } from '../../utils/http-errors.js';
import { hashPassword, verifyPassword, simulatePasswordVerification } from './password.js';
import {
  generateRefreshToken,
  hashRefreshToken,
  generateFamilyId,
  refreshTokenExpiry,
} from './refresh-tokens.js';

const invalidCredentials = () => new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');

// Select shape reused by every account lookup. passwordHash is required for
// login but is never passed straight to a response; toSafeUser filters it.
const userSelect = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  createdAt: true,
  lastLoginAt: true,
  passwordHash: true,
};

export function createAuthService({ prisma: db, accessTokens, refreshTtlDays, now = () => new Date() }) {
  if (!db || !accessTokens) throw new TypeError('createAuthService requires prisma and accessTokens');

  async function issueSession(user, { familyId = generateFamilyId(), expiresAt } = {}) {
    const rawToken = generateRefreshToken();
    const familyExpiry = expiresAt ?? refreshTokenExpiry({ ttlDays: refreshTtlDays, now: now() });

    const record = await db.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: hashRefreshToken(rawToken),
        expiresAt: familyExpiry,
      },
    });

    const accessToken = await accessTokens.issue({ userId: user.id, now: now().getTime() });
    return { accessToken, rawRefreshToken: rawToken, refreshExpiresAt: familyExpiry, record };
  }

  return Object.freeze({
    async register({ displayName, email, password }) {
      const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
      if (existing) {
        throw new HttpError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with that email already exists.');
      }

      const passwordHash = await hashPassword(password);

      let user;
      try {
        // Role is chosen server-side; nothing from the request selects it.
        user = await db.user.create({
          data: { displayName, email, passwordHash, role: 'USER' },
          select: userSelect,
        });
      } catch (error) {
        // Narrow race between the check above and this insert.
        if (error?.code === 'P2002') {
          throw new HttpError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with that email already exists.');
        }
        throw error;
      }

      const session = await issueSession(user);
      return { user, ...session };
    },

    async login({ email, password }) {
      const user = await db.user.findUnique({ where: { email }, select: userSelect });

      if (!user) {
        // Same work as a real verification so timing does not leak existence.
        await simulatePasswordVerification(password);
        throw invalidCredentials();
      }

      const valid = await verifyPassword(user.passwordHash, password);
      if (!valid) throw invalidCredentials();

      const lastLoginAt = now();
      await db.user.update({ where: { id: user.id }, data: { lastLoginAt } });

      const session = await issueSession(user);
      return { user: { ...user, lastLoginAt }, ...session };
    },

    // Consumes the presented token and mints a successor in the same family.
    // A missing token is an `invalid` outcome, not an error.
    async refresh(rawToken) {
      if (!rawToken) return { status: 'invalid' };

      const tokenHash = hashRefreshToken(rawToken);
      const current = await db.refreshToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          familyId: true,
          expiresAt: true,
          consumedAt: true,
          revokedAt: true,
        },
      });
      if (!current) return { status: 'invalid' };

      // Replay: a token that was already rotated. Kill the whole family.
      if (current.consumedAt) {
        await db.refreshToken.updateMany({
          where: { familyId: current.familyId, revokedAt: null },
          data: { revokedAt: now() },
        });
        return { status: 'reused' };
      }

      if (current.revokedAt || current.expiresAt.getTime() <= now().getTime()) {
        return { status: 'invalid' };
      }

      // Atomic single-use: only one caller can flip consumedAt from null.
      const consumed = await db.refreshToken.updateMany({
        where: { id: current.id, consumedAt: null, revokedAt: null },
        data: { consumedAt: now() },
      });
      if (consumed.count !== 1) {
        // Lost a concurrent race; the family is unusable, force re-login.
        await db.refreshToken.updateMany({
          where: { familyId: current.familyId, revokedAt: null },
          data: { revokedAt: now() },
        });
        return { status: 'reused' };
      }

      const user = await db.user.findUnique({ where: { id: current.userId }, select: userSelect });
      if (!user) return { status: 'invalid' };

      // Successor inherits the family's absolute expiry: rotation never extends it.
      const session = await issueSession(user, { familyId: current.familyId, expiresAt: current.expiresAt });
      return { status: 'rotated', user, ...session };
    },

    // Idempotent: unknown or missing tokens simply succeed without changes.
    async logout(rawToken) {
      if (!rawToken) return;
      const tokenHash = hashRefreshToken(rawToken);
      const record = await db.refreshToken.findUnique({
        where: { tokenHash },
        select: { familyId: true },
      });
      if (!record) return;

      await db.refreshToken.updateMany({
        where: { familyId: record.familyId, revokedAt: null },
        data: { revokedAt: now() },
      });
    },
  });
}
