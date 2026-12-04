import pino from 'pino';

export function createLogger({ level = 'info' } = {}) {
  return pino({
    level,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["set-cookie"]'],
      censor: '[REDACTED]',
    },
  });
}
