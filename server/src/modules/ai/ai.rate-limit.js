import rateLimit from 'express-rate-limit';

function buildLimiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message } });
    },
  });
}

const DEFAULT_LIMITS = Object.freeze({
  // Rebuilding an index is CPU- and GPU-bound: a handful per hour is plenty.
  index: { windowMs: 60 * 60 * 1000, limit: 10, message: 'Too many indexing runs. Try again later.' },
  // Search and ask both embed text and (for ask) call the model.
  ask: { windowMs: 60 * 1000, limit: 20, message: 'Too many AI requests. Try again shortly.' },
});

export function createAIRateLimiters(overrides = {}) {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  return Object.freeze({
    index: buildLimiter(limits.index),
    ask: buildLimiter(limits.ask),
  });
}
