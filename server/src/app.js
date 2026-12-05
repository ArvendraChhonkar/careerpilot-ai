import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { randomUUID } from 'node:crypto';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createRequireAllowedOrigin } from './middleware/require-allowed-origin.js';
import { createAuthenticate } from './middleware/authenticate.js';
import { createAuthRateLimiters } from './modules/auth/auth.rate-limit.js';
import { createHealthRouter } from './routes/health.js';

export function createApp({ config, logger, checkDatabase, auth }) {
  if (!config || !logger || typeof checkDatabase !== 'function') {
    throw new TypeError('createApp requires config, logger, and checkDatabase dependencies');
  }

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({
    // Credentialed CORS requires an exact origin. Requests without an Origin
    // (curl, server-to-server) are allowed; they carry no browser credentials.
    credentials: true,
    origin(origin, callback) {
      if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
  }));
  // Log before body parsing so malformed or oversized requests are still recorded.
  app.use(pinoHttp({
    logger,
    genReqId: () => randomUUID(),
    serializers: {
      // Deliberately no headers: authorization/cookie values must never be logged.
      req: (req) => ({ id: req.id, method: req.method, url: req.url.split('?')[0] }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
    customProps: (req) => ({ requestId: req.id }),
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use('/api', createHealthRouter({ checkDatabase, logger }));

  if (auth) {
    const requireAllowedOrigin = createRequireAllowedOrigin({
      allowedOrigins: config.corsOrigins,
      environment: config.nodeEnv,
      allowMissingOrigin: auth.allowMissingOrigin,
    });
    const authenticate = createAuthenticate({
      accessTokens: auth.accessTokens,
      findUserById: auth.findUserById,
    });

    app.use('/api/auth', auth.authRouter({
      rateLimiters: auth.rateLimiters ?? createAuthRateLimiters(),
      requireAllowedOrigin,
    }));
    app.use('/api/users', auth.usersRouter({ authenticate }));

    if (auth.knowledgeBase) {
      // Every knowledge-base router applies `authenticate` itself, so the whole
      // area is private even if a future route is added without extra wiring.
      const kb = auth.knowledgeBase;
      const limiters = kb.limiters ?? {};
      const deps = { authenticate };
      app.use('/api/profile', kb.profiles.router(deps));
      app.use('/api/education', kb.education.router(deps));
      app.use('/api/skills', kb.skills.router(deps));
      app.use('/api/projects', kb.projects.router(deps));
      app.use('/api/experience', kb.experience.router(deps));
      app.use('/api/achievements', kb.achievements.router(deps));
      app.use('/api/certifications', kb.certifications.router(deps));
      app.use('/api/publications', kb.publications.router(deps));
      app.use('/api/preferences', kb.preferences.router(deps));
      app.use('/api/documents', kb.documents.router({ ...deps, uploadLimiter: limiters.documents }));
      app.use('/api/github', kb.github.router({ ...deps, githubLimiter: limiters.github }));
    }

    if (auth.ai) {
      // Both routers authenticate internally; AI routes are additionally
      // rate-limited because generation and embedding are expensive.
      app.use('/api/ai', auth.ai.router({ authenticate }));
      app.use('/api/knowledge', auth.ai.knowledgeRouter({ authenticate }));
    }

    if (auth.discovery) {
      // Each router authenticates internally; discovery runs are rate-limited.
      const routers = auth.discovery.routers({ authenticate });
      app.use('/api/discovery', routers.discovery);
      app.use('/api/startups', routers.startups);
      app.use('/api/jobs', routers.jobs);
      app.use('/api/funding', routers.funding);
    }

    if (auth.matching) {
      // Matching reads the caller's profile and jobs; the router authenticates
      // and creating a run is rate-limited.
      app.use('/api/matching', auth.matching.router({ authenticate }));
    }

    if (auth.resumes) {
      // Templates and resume generations are private per user; each router
      // authenticates internally and compilation is rate-limited.
      const routers = auth.resumes.createRouters(authenticate);
      app.use('/api/resume-templates', routers.templates);
      app.use('/api/resumes', routers.resumes);
    }
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger, environment: config.nodeEnv }));

  return app;
}
