import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';

import type { Env } from './config/env.js';
import { createLogger, type Logger } from './config/logger.js';
import { createMetrics, type Metrics } from './lib/metrics.js';

export interface AppContext {
  env: Env;
  log: Logger;
  metrics: Metrics;
  /** Readiness flag flipped after async dependencies (Redis/DB) are probed. */
  ready: boolean;
}

export interface BuildAppOptions {
  env: Env;
  logger?: Logger;
}

export async function buildApp(opts: BuildAppOptions) {
  const log = opts.logger ?? createLogger(opts.env);
  const metrics = createMetrics();
  const ctx: AppContext = { env: opts.env, log, metrics, ready: false };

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
  await app.register(rateLimit, {
    global: false,
    max: 100,
    timeWindow: '1 minute',
  });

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
    return { status: 'ready', redis: 1, db: 1 };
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

  const close = async () => {
    ctx.ready = false;
    await app.close();
  };

  return { app, ctx, close };
}
