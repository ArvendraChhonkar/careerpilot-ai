import rateLimit from 'express-rate-limit';

// In-memory store: fine for the single-instance development deployment.
// Before running more than one API instance, move to a shared store (Redis),
// otherwise each instance counts independently.
function buildLimiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: { code: 'RATE_LIMITED', message },
      });
    },
  });
}

const DEFAULT_LIMITS = Object.freeze({
  // 10 attempts / 15 min per IP.
  login: { windowMs: 15 * 60 * 1000, limit: 10, message: 'Too many login attempts. Try again later.' },
  // 5 new accounts / hour per IP.
  register: { windowMs: 60 * 60 * 1000, limit: 5, message: 'Too many registration attempts. Try again later.' },
  // ~1 refresh/second sustained; far above normal per-client refresh traffic.
  refresh: { windowMs: 60 * 1000, limit: 60, message: 'Too many refresh attempts. Try again later.' },
});

// Overrides let tests use fresh or relaxed counters without sleeping.
export function createAuthRateLimiters(overrides = {}) {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  return Object.freeze({
    login: buildLimiter(limits.login),
    register: buildLimiter(limits.register),
    refresh: buildLimiter(limits.refresh),
  });
}
