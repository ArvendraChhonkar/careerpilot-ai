import 'dotenv/config';
import { z } from 'zod';

const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((value) => value === 'true' || value === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().regex(/^\d+$/).default('3000').transform(Number).pipe(z.number().int().min(1).max(65535)),
  DATABASE_URL: z.string().url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://'), {
    message: 'must be a PostgreSQL connection URL',
  }),
  CORS_ORIGINS: z.string().default('').transform((value, context) => {
    const origins = value.split(',').map((origin) => origin.trim()).filter(Boolean);
    for (const origin of origins) {
      let parsed;
      try {
        parsed = new URL(origin);
      } catch {
        context.addIssue({ code: 'custom', message: `contains an invalid origin: ${origin}` });
        return z.NEVER;
      }
      if (parsed.origin !== origin) {
        context.addIssue({ code: 'custom', message: `origin must not include a path or trailing slash: ${origin}` });
        return z.NEVER;
      }
    }
    return origins;
  }),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: booleanFromEnv,
  ACCESS_TOKEN_SECRET: z.string().min(32, 'must be at least 32 characters; generate one with `openssl rand -base64 48`'),
  ACCESS_TOKEN_ISSUER: z.string().min(1).default('careerpilot-api'),
  ACCESS_TOKEN_AUDIENCE: z.string().min(1).default('careerpilot-client'),
  ACCESS_TOKEN_TTL_SECONDS: z.string().regex(/^\d+$/).default('900').transform(Number)
    .pipe(z.number().int().min(60).max(3600)),
  REFRESH_TOKEN_TTL_DAYS: z.string().regex(/^\d+$/).default('30').transform(Number)
    .pipe(z.number().int().min(1).max(90)),
});

export class ConfigurationError extends Error {
  constructor(issues) {
    super(`Invalid environment configuration: ${issues.join('; ')}`);
    this.name = 'ConfigurationError';
  }
}

export function parseConfig(source = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map(({ path, message }) => `${path.join('.') || 'environment'} ${message}`);
    throw new ConfigurationError(issues);
  }

  return Object.freeze({
    nodeEnv: result.data.NODE_ENV,
    port: result.data.PORT,
    databaseUrl: result.data.DATABASE_URL,
    corsOrigins: result.data.CORS_ORIGINS,
    logLevel: result.data.LOG_LEVEL,
    trustProxy: result.data.TRUST_PROXY,
    accessToken: Object.freeze({
      secret: result.data.ACCESS_TOKEN_SECRET,
      issuer: result.data.ACCESS_TOKEN_ISSUER,
      audience: result.data.ACCESS_TOKEN_AUDIENCE,
      ttlSeconds: result.data.ACCESS_TOKEN_TTL_SECONDS,
    }),
    refreshTokenTtlDays: result.data.REFRESH_TOKEN_TTL_DAYS,
  });
}
