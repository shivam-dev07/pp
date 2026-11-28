import { randomBytes } from 'node:crypto';

import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { Redis } from 'ioredis';

import type { Env } from './config/env.js';
import { createLogger, type Logger } from './config/logger.js';
import { createMetrics, type Metrics } from './lib/metrics.js';
import { createGateway } from './realtime/gateway.js';
import { RoomManager } from './rooms/room-manager.js';
import { SnapshotService } from './rooms/snapshot-service.js';
import {
  MemorySnapshotStore,
  RedisSnapshotStore,
  type SnapshotStore,
} from './rooms/snapshot-store.js';

export interface AppContext {
  env: Env;
  log: Logger;
  metrics: Metrics;
  manager: RoomManager;
  snapshots: SnapshotService;
  snapshotStore: SnapshotStore;
  /** Readiness flag flipped after async dependencies (Redis/DB) are probed. */
  ready: boolean;
  /** Set when running in in-memory mode because Redis is unavailable (Section P10). */
  degradedReason: string | null;
}

export interface BuildAppOptions {
  env: Env;
  logger?: Logger;
  /** Injected for tests (deterministic clock, memory store). */
  manager?: RoomManager;
  snapshotStore?: SnapshotStore;
  startTimers?: boolean;
}

export async function buildApp(opts: BuildAppOptions) {
  const log = opts.logger ?? createLogger(opts.env);
  const metrics = createMetrics();

  // Session tokens must be signed with a stable secret. In production it is mandatory; in dev/test
  // a random per-process secret is generated and logged as a warning so the failure mode is loud.
  let secret = opts.env.JWT_SECRET;
  if (!secret) {
    if (opts.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is required in production');
    secret = randomBytes(32).toString('hex');
    log.warn(
      'JWT_SECRET not set; using a random per-process secret (reconnects will not survive a restart)',
    );
  }

  const manager =
    opts.manager ??
    new RoomManager({
      secret,
      sessionTtlSeconds: opts.env.SESSION_TOKEN_TTL_HOURS * 3600,
      maxPlayers: opts.env.ROOM_MAX_PLAYERS,
      idleTtlMs: opts.env.ROOM_IDLE_TTL_SECONDS * 1000,
      endedTtlMs: opts.env.ROOM_ENDED_TTL_SECONDS * 1000,
      hostReclaimGraceMs: opts.env.HOST_RECLAIM_GRACE_SECONDS * 1000,
    });

  let redis: Redis | null = null;
  let snapshotStore: SnapshotStore;
  let degradedReason: string | null = null;
  if (opts.snapshotStore) {
    snapshotStore = opts.snapshotStore;
  } else if (opts.env.REDIS_URL) {
    redis = new Redis(opts.env.REDIS_URL, {
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 200, 5000),
    });
    try {
      await redis.connect();
      snapshotStore = new RedisSnapshotStore(redis);
    } catch (error) {
      log.warn({ err: error }, 'Redis unavailable; running with in-memory snapshots');
      redis.disconnect();
      redis = null;
      snapshotStore = new MemorySnapshotStore();
      degradedReason = 'redis_unavailable';
    }
  } else {
    snapshotStore = new MemorySnapshotStore();
  }

  const snapshots = new SnapshotService({
    manager,
    store: snapshotStore,
    log,
    metrics,
    ttlSeconds: opts.env.ROOM_IDLE_TTL_SECONDS,
  });

  const ctx: AppContext = {
    env: opts.env,
    log,
    metrics,
    manager,
    snapshots,
    snapshotStore,
    ready: false,
    degradedReason,
  };

  const app = Fastify({
    loggerInstance: log,
    trustProxy: true,
    bodyLimit: 1024 * 1024,
    genReqId: () => crypto.randomUUID(),
  });

  await app.register(helmet, {
    // CSP is served by the web host in production; API responses only carry JSON.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, cb) => {
      // Non-browser clients (bots, curl, load tests) send no Origin: allow.
      if (!origin) return cb(null, true);
      if (ctx.env.CORS_ORIGINS.includes(origin)) return cb(null, true);
      return cb(new Error('Origin not allowed'), false);
    },
    credentials: true,
  });
  await app.register(rateLimit, { global: false, max: 100, timeWindow: '1 minute' });

  app.addHook('onRequest', (request, _reply, done) => {
    request.log.debug({ reqId: request.id }, 'request');
    done();
  });

  app.get('/healthz', (_request, _reply) => ({
    status: 'ok',
    uptime: Math.round(process.uptime()),
  }));

  app.get('/readyz', (_request, reply) => {
    if (!ctx.ready) return reply.code(503).send({ status: 'starting' });
    return {
      status: 'ready',
      redis: snapshotStore.healthy() ? 1 : 0,
      degraded: ctx.degradedReason,
      rooms: manager.size(),
    };
  });

  app.get('/metrics', async (_request, reply) => {
    reply.header('content-type', metrics.registry.contentType);
    return metrics.registry.metrics();
  });

  app.get('/api/public/config', () => ({
    protocolVersion: 1,
    maxPlayers: ctx.env.ROOM_MAX_PLAYERS,
    webUrl: ctx.env.PUBLIC_WEB_URL,
    socketUrl: ctx.env.PUBLIC_API_URL ?? ctx.env.PUBLIC_WEB_URL,
  }));

  /** Read-only room lookup used by the join screen to fail fast on a bad code. */
  app.get<{ Params: { code: string } }>('/api/rooms/:code', (request, reply) => {
    const room = manager.get(request.params.code);
    if (!room) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND' });
    return {
      ok: true,
      room: {
        code: room.code,
        status: room.status,
        locked: room.locked,
        players: room.members.size,
        maxPlayers: room.maxPlayers,
      },
    };
  });

  // Socket.IO shares the Fastify HTTP server.
  const gateway = createGateway({
    httpServer: app.server,
    manager,
    log,
    metrics,
    env: {
      CORS_ORIGINS: ctx.env.CORS_ORIGINS,
      RATE_LIMIT_INTENTS_PER_SECOND: ctx.env.RATE_LIMIT_INTENTS_PER_SECOND,
      RATE_LIMIT_JOINS_PER_MINUTE: ctx.env.RATE_LIMIT_JOINS_PER_MINUTE,
      MAX_MESSAGE_BYTES: ctx.env.MAX_MESSAGE_BYTES,
    },
  });

  // Cleanup job: expired rooms + periodic snapshot flush.
  let cleanupTimer: NodeJS.Timeout | null = null;
  if (opts.startTimers !== false) {
    snapshots.start(5000);
    cleanupTimer = setInterval(() => {
      const removed = manager.cleanup();
      for (const code of removed) void snapshotStore.remove(code);
      metrics.activeRooms.set(manager.size());
    }, 30_000);
    cleanupTimer.unref();
  }

  metrics.activeRooms.set(manager.size());

  const close = async () => {
    ctx.ready = false;
    if (cleanupTimer) clearInterval(cleanupTimer);
    snapshots.stop();
    // Graceful shutdown (Section 3.6): flush state, then stop accepting connections.
    await snapshots
      .flushNow()
      .catch((error: unknown) => log.error({ err: error }, 'final flush failed'));
    await gateway.close();
    await snapshotStore.close();
    redis?.disconnect();
    await app.close();
  };

  return { app, ctx, close, gateway, manager };
}
