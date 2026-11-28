import pino from 'pino';

import type { Env } from '../config/env.js';

/** Paths/keys that must never be logged (Section 0: never log tokens or full player PII). */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'sessionToken',
  '*.sessionToken',
  'token',
  '*.token',
  'secret',
  '*.secret',
  'facilitatorPin',
  '*.facilitatorPin',
  'password',
  '*.password',
  'passwordHash',
  'req.body.password',
];

export function createLogger(env: Env) {
  return pino({
    level: env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    base: { service: 'party-server', env: env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(env.LOG_PRETTY
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' },
          },
        }
      : {}),
  });
}

export type Logger = ReturnType<typeof createLogger>;
