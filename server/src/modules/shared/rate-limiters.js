import rateLimit from 'express-rate-limit';

// Shared shape with the auth limiters: same 429 envelope, standard headers only.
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
  // Uploads are CPU- and disk-heavy; 20 per hour per IP is generous for one user.
  documents: { windowMs: 60 * 60 * 1000, limit: 20, message: 'Too many uploads. Try again later.' },
  // GitHub calls cost shared quota; 30 per 15 minutes is well above interactive use.
  github: { windowMs: 15 * 60 * 1000, limit: 30, message: 'Too many GitHub requests. Try again later.' },
});

export function createKnowledgeRateLimiters(overrides = {}) {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  return Object.freeze({
    documents: buildLimiter(limits.documents),
    github: buildLimiter(limits.github),
  });
}
