import { z } from 'zod';

/**
 * Environment validation (Section 0 rule 9): parsed once at boot, fail fast, never log secrets.
 */

const boolish = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: boolish.default(false),
  DATABASE_URL: z.string().url().optional(),
  REDIS_URL: z.string().url().optional(),
  /** Comma-separated allow-list of browser origins for CORS and WebSocket origin checks. */
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://127.0.0.1:5173')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  PUBLIC_WEB_URL: z.string().url().default('http://localhost:5173'),
  /** Base URL phones use to reach the socket/API (may differ from bind host). */
  PUBLIC_API_URL: z.string().url().optional(),
  JWT_SECRET: z.string().min(32).optional(),
  ROOM_MAX_PLAYERS: z.coerce.number().int().min(2).max(2000).default(500),
  ROOM_IDLE_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .default(60 * 60 * 3),
  ROOM_ENDED_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .default(60 * 30),
  HOST_RECLAIM_GRACE_SECONDS: z.coerce.number().int().min(1).default(60),
  SESSION_TOKEN_TTL_HOURS: z.coerce.number().int().min(1).default(12),
  RATE_LIMIT_INTENTS_PER_SECOND: z.coerce.number().int().min(1).default(20),
  RATE_LIMIT_JOINS_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  /**
   * Room creations allowed per minute per source address.
   *
   * Separate from joins (D-097) because they are different operations with different legitimate rates:
   * one host creates one room, while hundreds of guests join it from the same venue address. 120 is
   * generous for a human filling in a form and still stops scripted room-spam.
   */
  RATE_LIMIT_ROOMS_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  /** Game-start HTTP requests allowed per minute per address (see D-097). */
  RATE_LIMIT_GAME_STARTS_PER_MINUTE: z.coerce.number().int().min(1).default(300),
  MAX_MESSAGE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .default(16 * 1024),
  PURGE_COLLEAGUE_DAYS: z.coerce.number().int().min(1).default(7),
  /**
   * Where colleague submissions (and their photos) are kept when no store is injected.
   *
   * Defaults to a `.data` directory beside the working directory. P9 swaps this for Postgres and
   * object storage; until then a single directory is the whole persistence story.
   */
  COLLEAGUE_DATA_DIR: z.string().min(1).optional(),
  EMAIL_ADAPTER: z.enum(['console', 'memory']).default('console'),

  // ---- P10: reliability limits. Every one of these is configurable because the right value depends
  // on the deployment (a single small VPS and a 32-core host want very different numbers), and the
  // defaults below are what RUNBOOK documents.

  /** Bytes queued for one socket before room-state frames start being coalesced. */
  OUTBOUND_HIGH_WATER_BYTES: z.coerce
    .number()
    .int()
    .min(4096)
    .default(256 * 1024),
  /**
   * How often the expired-room sweep runs, in seconds.
   *
   * Configurable because it is the only thing that reclaims idle rooms, so it is both a memory-safety
   * knob and the one to shorten when verifying that cleanup works at all.
   */
  ROOM_CLEANUP_INTERVAL_SECONDS: z.coerce.number().int().min(1).default(30),
  /** How long to wait for a clean shutdown before exiting anyway, in seconds. */
  SHUTDOWN_GRACE_SECONDS: z.coerce.number().int().min(1).default(15),
  /** Failed result writes held in memory while the database is unavailable. */
  RESULT_RETRY_QUEUE_MAX: z.coerce.number().int().min(1).default(1000),
  RESULT_RETRY_BASE_DELAY_MS: z.coerce.number().int().min(50).default(500),
  RESULT_RETRY_MAX_DELAY_MS: z.coerce.number().int().min(1000).default(30_000),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
