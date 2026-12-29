import { randomBytes } from 'node:crypto';
import { randomUUID as tableId } from 'node:crypto';
import { join } from 'node:path';

import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import fastifyJwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import fastifySwagger from '@fastify/swagger';
import type { DrawStrokeIntent } from '@party/game-engine/draw';
import { ErrorCode, GAME_IDS, makeEnvelope, type GameId } from '@party/protocol';
import Fastify from 'fastify';
import { Redis } from 'ioredis';

import { createResultsRecorder } from './admin/results-recorder.js';
import { createRetryQueue, type RetryQueue } from './admin/retry-queue.js';
import { registerAdminRoutes, type AdminContextWithReset } from './admin/routes.js';
import type { AdminApp } from './admin/types.js';
import { ConsoleEmailAdapter, ResetService, type EmailAdapter } from './auth/reset.js';
import { AuthService, type AccessClaims } from './auth/service.js';
import { ApprovedCache } from './colleague/approved-cache.js';
import { registerColleagueRoutes, type ColleagueApp } from './colleague/routes.js';
import { createSubmissionStore, type SubmissionStore } from './colleague/submission-store.js';
import type { Env } from './config/env.js';
import { createLogger, type Logger } from './config/logger.js';
import type { Db } from './db/db.js';
import { asTenantId, findTenantBySlug, type TenantId } from './db/tenants.js';
import { toFacilitatorCmd } from './games/facilitator.js';
import { GameSession, type ResultsRecorder } from './games/session.js';
import type { Seat } from './games/types.js';
import { startLagSampler } from './lib/event-loop-lag.js';
import { createMetrics, publishLag, type Metrics } from './lib/metrics.js';
import { attachConsole } from './party/network.js';
import { dispatch, hasTables } from './party-tables.js';
import { attachRacing } from './sunset-server.mjs';
import { createGateway, type GameSocket } from './realtime/gateway.js';
import { isElevated } from './realtime/views.js';
import { RoomManager, type Room, type RoomMember } from './rooms/room-manager.js';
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
  /** Injected for tests; otherwise a memory store is created. */
  submissionStore?: SubmissionStore;
  /** Clock override for the colleague routes. */
  now?: () => number;
  startTimers?: boolean;
  /**
   * The admin database (P9). Optional: the realtime game runs without it, and every test that
   * predates the admin layer constructs an app with no database at all.
   *
   * When present, finished games are recorded and the admin API is mounted.
   */
  db?: Db;
  /** Injected in tests so reset links are captured rather than printed. */
  email?: EmailAdapter;
}

export async function buildApp(opts: BuildAppOptions) {
  const log = opts.logger ?? createLogger(opts.env);
  // Held in a local so closures below narrow once rather than re-testing opts.db everywhere.
  const db = opts.db;
  const metrics = createMetrics();
  // Event-loop lag is sampled for the life of the app and stopped on close; the acceptance criterion
  // for P10 is phrased in terms of this number, so it has to be measured rather than assumed.
  const lagSampler = startLagSampler();
  // Result writes that fail reach this queue rather than the player (P10 graceful degradation). Only
  // built when a database is configured, since without one there is nothing to retry against.
  const resultQueue: RetryQueue | null = db
    ? createRetryQueue({
        logger: log,
        maxEntries: opts.env.RESULT_RETRY_QUEUE_MAX,
        baseDelayMs: opts.env.RESULT_RETRY_BASE_DELAY_MS,
        maxDelayMs: opts.env.RESULT_RETRY_MAX_DELAY_MS,
      })
    : null;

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

  // Echo the request id so a user reporting "it broke" can quote something an operator can grep
  // for, and so a client-side error report can be joined to the server log (D-105).
  app.addHook('onRequest', (request, reply, done) => {
    void reply.header('x-request-id', request.id);
    done();
  });

  await app.register(helmet, {
    // CSP is served by the web host in production; API responses only carry JSON.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
  await app.register(cookie);
  // Access tokens are signed and verified through this plugin; the admin API's guard depends on it.
  await app.register(fastifyJwt, { secret });
  await app.register(cors, {
    origin: (origin, cb) => {
      // Non-browser clients (bots, curl, load tests) send no Origin: allow.
      if (!origin) return cb(null, true);
      if (ctx.env.CORS_ORIGINS.includes(origin)) return cb(null, true);
      // The server's own public origin is always allowed.
      //
      // In a single-origin deployment (the Node gateway, or nginx) the browser's Origin *is*
      // PUBLIC_WEB_URL, and the gateway forwards exactly that. Requiring an operator to also list it in
      // CORS_ORIGINS meant that a production build served on :8080 was refused by a server whose
      // default list only knew the Vite dev port: the WebSocket upgrade got no response at all and the
      // host screen sat on "Reconnecting…". PUBLIC_WEB_URL is the one place the deployment already
      // declares its own address, so deriving the allowance from it removes a setting nobody can be
      // expected to remember to duplicate.
      if (ctx.env.PUBLIC_WEB_URL && origin === ctx.env.PUBLIC_WEB_URL) return cb(null, true);
      return cb(new Error('Origin not allowed'), false);
    },
    credentials: true,
  });
  await app.register(rateLimit, { global: false, max: 100, timeWindow: '1 minute' });
  // The OpenAPI document is generated from the routes themselves, so it cannot drift from what the
  // server actually accepts. exposeRoute: true serves it at /api/openapi.json.
  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Party Platform admin API',
        description: 'Multi-tenant admin API for events, content and results.',
        version: '9.0.0',
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: {
          bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
  });

  app.addHook('onRequest', (request, _reply, done) => {
    request.log.debug({ reqId: request.id }, 'request');
    done();
  });

  // The lag sampler owns a timer; releasing it makes `app.close()` fully idempotent and keeps tests
  // from accumulating timers across the many apps they build.
  app.addHook('onClose', (_instance, done) => {
    lagSampler.stop();
    const abandoned = resultQueue?.close() ?? 0;
    if (abandoned > 0) {
      log.error({ abandoned }, 'result writes abandoned at shutdown; database never recovered');
    }
    done();
  });

  /**
   * Make `app.close()` terminate even with clients connected (D-096).
   *
   * Fastify's `close()` stops accepting connections and then waits for open ones to drain. A live
   * WebSocket never drains on its own, so closing a server with anyone still on the page hung until
   * they left — measured, not theorised, by the P10 restart scenario and then by a standalone probe.
   *
   * Disconnecting from an `onClose` hook is not sufficient: measured directly, Fastify has already
   * begun waiting by the time the hook runs, so the hook's work lands too late and the wait never
   * ends. The only reliable place is the HTTP server itself, which `app.server` exposes. Socket.IO
   * sends each client a proper disconnect first, then the transports are destroyed, so clients see a
   * clean close rather than a reset.
   */
  app.addHook('preClose', (done) => {
    app.server.closeIdleConnections();
    gateway.close().catch((error: unknown) => {
      log.warn({ err: error }, 'gateway close during shutdown failed');
    });
    // `closeAllConnections` destroys sockets outright; combined with the disconnect above this is
    // what turns a hang into a bounded shutdown. The short delay lets the disconnect frames from the
    // line above actually leave the socket before it is destroyed.
    setTimeout(() => {
      app.server.closeAllConnections();
    }, 50).unref();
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
    // Fresh as the scrape: the lag gauges are written from the sampler's rolling window here rather
    // than on a timer, so what Prometheus reads is what the process was doing a moment ago.
    publishLag(metrics, lagSampler.read());
    metrics.redisHealthy.set(snapshotStore.healthy() ? 1 : 0);
    metrics.dbHealthy.set(db ? 1 : 0);
    // Room and connection counts are read here, not written by a timer. The 30 s cleanup timer only
    // ever refreshed `activeRooms`, so `sockets` and `players` read zero forever — a dashboard saying
    // "0 rooms, 0 players" while 201 sockets were connected, which is worse than no dashboard. Reading
    // at scrape time is exact and cannot go stale (D-098).
    metrics.activeRooms.set(manager.size());
    metrics.activeSockets.set(gateway.io.sockets.sockets.size);
    metrics.playersOnline.set(manager.connectedPlayerCount());
    reply.header('content-type', metrics.registry.contentType);
    return metrics.registry.metrics();
  });

  app.get('/api/public/config', () => ({
    protocolVersion: 1,
    maxPlayers: ctx.env.ROOM_MAX_PLAYERS,
    webUrl: ctx.env.PUBLIC_WEB_URL,
    socketUrl: ctx.env.PUBLIC_API_URL ?? ctx.env.PUBLIC_WEB_URL,
    /**
     * Non-null when the server is running without something it wanted (P10).
     *
     * The host panel surfaces this: a facilitator whose events would not survive a restart deserves to
     * know before the party, not when the server is recycled mid-event. It is public because the host
     * screen has no credentials and the fact is not sensitive.
     */
    degraded: ctx.degradedReason,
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

  // One game session per room, created on demand and disposed when the room expires (P4).
  const sessions = new Map<string, GameSession>();

  /**
   * Rooms with a game broadcast pending, so a burst of answers costs one fan-out instead of one per
   * answer. `setImmediate` coalesces everything that arrives in the same event-loop turn, which is
   * exactly the shape of a 500-player answer burst, while still keeping latency at ~0 ms for a
   * single answer.
   */
  const pendingGameBroadcasts = new Set<Room>();

  function scheduleGameBroadcast(room: Room): void {
    if (pendingGameBroadcasts.has(room)) return;
    pendingGameBroadcasts.add(room);
    setImmediate(() => {
      pendingGameBroadcasts.delete(room);
      try {
        gateway.broadcastGame(room);
      } catch (error) {
        log.warn({ err: error, roomCode: room.code }, 'game broadcast failed');
      }
    });
  }

  /**
   * Starts a game (P4). The host drives this from the host screen; it is an HTTP call rather than a
   * socket intent because starting a game is a one-off, authenticated action, not a high-frequency
   * gameplay message, and an HTTP status is easier for the host UI to reason about.
   */
  app.post<{ Params: { code: string }; Body: Record<string, unknown> }>(
    '/api/rooms/:code/tables',
    { bodyLimit: 2048, schema: { body: { type: 'object' } } },
    (request, reply) => {
      const room = manager.get(request.params.code);
      if (!room || room.status === 'ended') return reply.code(404).send({});
      const seat = requireSeatedMember(request, room);
      if (!seat.ok || seat.member.kicked || !seat.member.connected) return reply.code(403).send({});
      if (room.status !== 'lobby') return {};
      reply.header('Cache-Control', 'no-store');
      return dispatch(room, seat.member, request.body, tableId);
    },
  );

  app.post<{ Params: { code: string }; Body: { gameId?: string; config?: unknown } }>(
    '/api/rooms/:code/games',
    {
      // Keyed per IP by @fastify/rate-limit, so a whole venue behind one address shares this budget —
      // 10/min locked out a party the moment several hosts started games at once, and the soak hit it
      // immediately. Games per room are already bounded by the one-live-game rule, so this only needs to
      // stop scripted abuse rather than count legitimate hosts (D-097).
      config: {
        rateLimit: { max: ctx.env.RATE_LIMIT_GAME_STARTS_PER_MINUTE, timeWindow: '1 minute' },
      },
      schema: {
        body: {
          type: 'object',
          required: ['gameId'],
          properties: {
            gameId: { type: 'string', enum: [...GAME_IDS] },
            config: { type: 'object' },
          },
        },
      },
    },
    (request, reply) => {
      const room = manager.get(request.params.code);
      if (!room) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND' });
      // Only the host seat may start a game. The token is required because room codes are public.
      const member = requireSeatedMember(request, room);
      if (!member.ok) return reply.code(member.status).send({ ok: false, code: member.code });
      if (member.member.seat !== 0) {
        return reply.code(403).send({ ok: false, code: 'NOT_ALLOWED' });
      }
      const session = sessionFor(room);
      // The facilitator is a seat in the room but is not a contestant: counting them dealt Survey
      // Showdown 13 seats into 7/6 teams instead of 6/6, and gave trivia a phantom competitor. The
      // host *is* a legitimate player when nobody else joined, so only drop them when someone else is
      // in the room. (Seat 0 is already guaranteed by the check above.)
      const allSeats = seatsOf(room);
      const seats =
        allSeats.length > 1 ? allSeats.filter((s) => s.id !== member.member.id) : allSeats;
      if (seats.length === 0) {
        return reply.code(409).send({ ok: false, code: 'NO_PLAYERS' });
      }
      // A bad game config is the caller's mistake, not a server fault: the runner reports it as
      // `INVALID_GAME_CONFIG` and the response is a 400, never a 500 from a thrown ZodError.
      if (hasTables(room))
        return reply
          .code(409)
          .send({ ok: false, code: 'TABLES_ACTIVE', message: 'End the tables first.' });
      const started = session.runner.start(
        request.body.gameId as GameId,
        (request.body.config as Record<string, unknown> | undefined) ?? {},
        seats,
      );
      if (!started.ok) {
        // A bad config is the host's own input, so it is a 400 with the code the runner reported;
        // anything else (game already running) is a conflict.
        //
        // The runner's message says *which* field was wrong ("entries: Required"), and dropping it made
        // a rejected config impossible to diagnose from outside — the P10 soak hit `INVALID_GAME_CONFIG`
        // with nothing to act on. It is host-supplied and never contains server internals.
        const status = started.code === 'INVALID_GAME_CONFIG' ? 400 : 409;
        return reply.code(status).send({ ok: false, code: started.code, message: started.message });
      }
      room.status = 'in_game';
      room.phase = 'intro';
      gateway.broadcast(room);
      return { ok: true, gameId: started.value.gameId };
    },
  );

  /**
   * Resolves the seat behind an HTTP request from its session token.
   *
   * The token travels in the body or a header, never in the URL, so it does not end up in access logs
   * or Referer headers.
   */
  function requireSeatedMember(
    request: { headers: Record<string, string | string[] | undefined>; body: unknown },
    room: Room,
  ): { ok: true; member: RoomMember } | { ok: false; status: number; code: string } {
    const header = request.headers['x-session-token'];
    const token = Array.isArray(header) ? header[0] : header;
    if (!token) return { ok: false, status: 401, code: 'SESSION_INVALID' };
    const verified = manager.verifyToken(token);
    if (!verified.ok) return { ok: false, status: 401, code: 'SESSION_INVALID' };
    // The token must belong to *this* room, otherwise a token from another room would be honoured.
    if (verified.claims.r !== room.code) {
      return { ok: false, status: 403, code: 'NOT_ALLOWED' };
    }
    const member = room.members.get(verified.claims.p);
    if (!member) return { ok: false, status: 401, code: 'SESSION_EXPIRED' };
    return { ok: true, member };
  }

  // Socket.IO shares the Fastify HTTP server.
  const gateway = createGateway({
    httpServer: app.server,
    manager,
    log,
    metrics,
    env: {
      CORS_ORIGINS: ctx.env.CORS_ORIGINS,
      // Forwarded so the socket gateway can allow the deployment's own origin. Leaving it out is
      // exactly the bug this field now prevents: the field was optional on the gateway's env type, so
      // omitting it compiled and the allow-list silently fell back to the dev-only CORS_ORIGINS.
      PUBLIC_WEB_URL: ctx.env.PUBLIC_WEB_URL,
      RATE_LIMIT_INTENTS_PER_SECOND: ctx.env.RATE_LIMIT_INTENTS_PER_SECOND,
      RATE_LIMIT_JOINS_PER_MINUTE: ctx.env.RATE_LIMIT_JOINS_PER_MINUTE,
      RATE_LIMIT_ROOMS_PER_MINUTE: ctx.env.RATE_LIMIT_ROOMS_PER_MINUTE,
      MAX_MESSAGE_BYTES: ctx.env.MAX_MESSAGE_BYTES,
      OUTBOUND_HIGH_WATER_BYTES: ctx.env.OUTBOUND_HIGH_WATER_BYTES,
    },
    // Every snapshot and game frame is projected per observer, so a player never receives the host
    // view and the host never receives a player's option list.
    gameViewFor: (room, member) => sessionFor(room).runner.viewFor(member.id, isElevated(member)),
    onGameIntent: (socket, gameId, intent) => {
      const seat = seatFor(socket);
      if (!seat) return;
      const session = sessions.get(seat.room.code);
      if (!session?.runner.current) {
        socket.emit(
          'message',
          makeEnvelope('error', {
            code: ErrorCode.NOT_ALLOWED,
            message: 'No game is running.',
            ...(socket.ctx.inFlightOpId ? { opId: socket.ctx.inFlightOpId } : {}),
          }),
        );
        return;
      }
      if (session.runner.activeGameId !== gameId) {
        socket.emit(
          'message',
          makeEnvelope('error', {
            code: ErrorCode.INVALID_PAYLOAD,
            message: 'That game is not the one running.',
            ...(socket.ctx.inFlightOpId ? { opId: socket.ctx.inFlightOpId } : {}),
          }),
        );
        return;
      }
      session.syncSeats(seatsOf(seat.room));
      // Drawing strokes take a side channel (D-058): they are high-frequency, they must not bump the
      // state version, and the module only needs their counts. The stroke log is applied *before* the
      // module sees the intent so both agree on what is on the canvas, and a refused stroke is
      // reported back without waking the whole room.
      if (isStrokeIntent(intent)) {
        const accepted = session.recordStroke(intent.stroke);
        if (!accepted) {
          socket.emit(
            'message',
            makeEnvelope('error', {
              code: ErrorCode.INVALID_PAYLOAD,
              message: 'That drawing is too large for this round.',
              ...(socket.ctx.inFlightOpId ? { opId: socket.ctx.inFlightOpId } : {}),
            }),
          );
          return;
        }
      } else if (isCanvasIntent(intent)) {
        // Undo and clear are tombstones in the same log, so a reconnecting host replays them too.
        if (intent.type === 'undo') session.recordUndo(session.strokes.lastStrokeId());
        else session.recordClear();
      }
      const outcome = session.runner.intent(seat.member.id, intent, socket.ctx.rtt.ewmaMs ?? 0);
      if (!outcome.ok) {
        socket.emit(
          'message',
          makeEnvelope('error', {
            // Three different failures, three different messages. A closed question window or a
            // paused game is a timing problem, not a permission one; and "not your turn" (a
            // non-captain buzzing, the non-controlling team guessing) is legal-but-early, not a
            // blanket refusal. Reporting all of them as NOT_ALLOWED made every one of these look
            // like an auth failure, so a player could not tell what to do next.
            code:
              outcome.code === 'WRONG_PHASE' || outcome.code === 'PAUSED'
                ? ErrorCode.PHASE_MISMATCH
                : outcome.code === 'NOT_CAPTAIN' ||
                    outcome.code === 'NOT_CONTROLLING' ||
                    outcome.code === 'IS_CAPTAIN'
                  ? ErrorCode.NOT_YOUR_TURN
                  : ErrorCode.NOT_ALLOWED,
            message: outcome.message,
            ...(socket.ctx.inFlightOpId ? { opId: socket.ctx.inFlightOpId } : {}),
          }),
        );
        return;
      }
      // An answer only changes `answered/total` for the rest of the room, and the phase machine
      // re-broadcasts on every transition anyway. Fanning out once per answer is O(n) work per
      // intent and O(n²) per question, which starved a 500-seat room, so answer bursts are
      // coalesced into one broadcast per room per tick. Transitions still broadcast immediately.
      scheduleGameBroadcast(seat.room);
    },
    onGameFacilitator: (socket, _gameId, command) => {
      const seat = seatFor(socket);
      if (!seat || !isElevated(seat.member)) return;

      // `endRoom` closes the whole room, so it is a lobby operation and must be handled before the
      // game checks below. It used to fall through them: with no game running the handler returned
      // immediately, and with one running `toFacilitatorCmd` answered "not a game command". Either
      // way the host pressed End room, confirmed, and **nothing happened** - the room stayed live and
      // a reload rejoined it, so the next "new room" was really the same room. That is what made the
      // stale-leaderboard report confusing: in that state you are looking at the old room.
      if (
        typeof command === 'object' &&
        command !== null &&
        'cmd' in command &&
        command.cmd === 'endRoom'
      ) {
        const code = seat.room.code;
        const ended = manager.end(code);
        if (!ended) return;
        // End the live game first so its runner stops ticking against a room that is going away.
        const liveSession = sessions.get(code);
        if (liveSession?.runner.current) {
          liveSession.runner.facilitator({ type: 'endGame' });
        }
        // Tell everyone why, then push the terminal state so every screen shows "the host ended the
        // room" rather than waiting for a snapshot that will never arrive.
        gateway.io.to(`room:${code}`).emit(
          'message',
          makeEnvelope('server.notice', {
            code: ErrorCode.ROOM_NOT_FOUND,
            message: 'The host ended the room',
          }),
        );
        gateway.broadcast(ended);
        return;
      }

      const session = sessions.get(seat.room.code);
      if (!session?.runner.current) return;

      // Returning the room to its lobby is also a room operation, not a game one, and it has to be
      // handled here for the same reason as `endRoom`: the runner has no verb for "stop showing this
      // game". Without it the finished screen was a dead end - the host stage replaces the lobby, and
      // nothing on it brought the queue back, so every game ended the evening.
      if (
        typeof command === 'object' &&
        command !== null &&
        'cmd' in command &&
        command.cmd === 'closeGame'
      ) {
        session.runner.reset();
        seat.room.status = 'lobby';
        gateway.broadcast(seat.room);
        return;
      }
      const translated = toFacilitatorCmd(command, session.runner.current.gameId);
      if (!translated.ok) {
        if (socket.ctx.inFlightOpId) {
          socket.emit(
            'message',
            makeEnvelope('error', {
              code: ErrorCode.INVALID_PAYLOAD,
              message: translated.message,
              opId: socket.ctx.inFlightOpId,
            }),
          );
        }
        return;
      }
      const outcome = session.runner.facilitator(translated.cmd);
      if (!outcome.ok && socket.ctx.inFlightOpId) {
        socket.emit(
          'message',
          makeEnvelope('error', {
            code: ErrorCode.NOT_ALLOWED,
            message: outcome.message,
            opId: socket.ctx.inFlightOpId,
          }),
        );
        return;
      }
      gateway.broadcastGame(seat.room);
    },
  });

  /** Returns the room + member a socket is seated in, or null. */
  function seatFor(socket: GameSocket): { room: Room; member: RoomMember } | null {
    if (!socket.ctx.roomCode || !socket.ctx.playerId) return null;
    const room = manager.get(socket.ctx.roomCode);
    const member = room?.members.get(socket.ctx.playerId);
    return room && member ? { room, member } : null;
  }

  function seatsOf(room: Room): Seat[] {
    return [...room.members.values()]
      .sort((a, b) => a.seat - b.seat)
      .map((m) => ({ id: m.id, name: m.name, team: m.team }));
  }

  /**
   * Narrows a game intent to a Draw & Guess stroke.
   *
   * The intent arrives typed as `{ type: string }` because the protocol does not know each game's
   * vocabularies; the shape is checked here so a malformed stroke is ignored instead of reaching the
   * stroke log and throwing.
   */
  function isStrokeIntent(intent: unknown): intent is { type: 'stroke'; stroke: DrawStrokeIntent } {
    if (typeof intent !== 'object' || intent === null) return false;
    const record = intent as Record<string, unknown>;
    if (record.type !== 'stroke') return false;
    const stroke = record.stroke;
    if (typeof stroke !== 'object' || stroke === null) return false;
    const s = stroke as Record<string, unknown>;
    return (
      typeof s.strokeId === 'string' &&
      typeof s.color === 'string' &&
      typeof s.size === 'number' &&
      Array.isArray(s.points)
    );
  }

  /** Undo and clear change the canvas without carrying stroke data. */
  function isCanvasIntent(intent: unknown): intent is { type: 'undo' } | { type: 'clear' } {
    if (typeof intent !== 'object' || intent === null) return false;
    const type = (intent as Record<string, unknown>).type;
    return type === 'undo' || type === 'clear';
  }

  /**
   * Tenant slugs are resolved to ids once and cached.
   *
   * A room stores the slug it was created with (that is what a QR code and a link carry), but the
   * database keys everything by id. Resolving per finished game would add a lookup to every game and
   * would still be wrong for a room created before a rename, so the resolution happens once per room
   * and a failed lookup is remembered as "no tenant" rather than retried forever.
   */
  const tenantIdCache = new Map<string, TenantId | null>();

  async function tenantIdFor(slug: string | null): Promise<TenantId | null> {
    if (!slug || !opts.db) return null;
    const cached = tenantIdCache.get(slug);
    if (cached !== undefined) return cached;
    const row = await findTenantBySlug(opts.db, slug);
    const id = row ? asTenantId(row.id) : null;
    tenantIdCache.set(slug, id);
    return id;
  }

  /**
   * A recorder that resolves the room's tenant when a game starts, not when the room is created.
   *
   * Most rooms are casual and never belong to a tenant; those simply record nothing. Doing the lookup
   * at start time means a room created before its tenant existed still records correctly, and a room
   * opened for a deleted event records nothing rather than failing.
   */
  function lazyRecorder(db: Db, room: Room): ResultsRecorder {
    const resolve = async (): Promise<ResultsRecorder | null> => {
      const tenantId = await tenantIdFor(room.tenantSlug);
      if (!tenantId) return null;
      return createResultsRecorder(db, {
        room: { tenantId, eventId: room.eventId, roomCode: room.code },
        ...(resultQueue ? { retryQueue: resultQueue } : {}),
      });
    };
    return {
      started: async (input) => {
        const recorder = await resolve();
        return recorder ? recorder.started(input) : null;
      },
      finished: async (input) => {
        const recorder = await resolve();
        if (recorder) await recorder.finished(input);
      },
    };
  }

  /** Lazily creates the session for a room and routes its broadcasts through the gateway. */
  function sessionFor(room: Room): GameSession {
    const existing = sessions.get(room.code);
    if (existing) return existing;
    const session = new GameSession({
      roomCode: room.code,
      colleague: { cache: approvedCache, room },
      onChange: () => {
        gateway.broadcastGame(room);
      },
      seats: () => seatsOf(room),
      onStroke: (op) => {
        gateway.broadcastStroke(room, {
          v: 1,
          t: 'draw.stroke',
          serverTs: Date.now(),
          payload: op,
        });
      },
      ...(db
        ? {
            // Resolved lazily inside the recorder: a room created before the tenant lookup completes
            // must not fail to start a game.
            recorder: lazyRecorder(db, room),
            onPersistenceError: (error: unknown) => {
              log.warn({ err: error, roomCode: room.code }, 'results persistence failed');
            },
          }
        : {}),
    });
    sessions.set(room.code, session);
    return session;
  }

  /**
   * Guess the Colleague submissions (P8).
   *
   * The store is created here rather than injected so the routes share one instance with the game
   * adapter. `submissionStore` is exposed on the return value for tests that need to seed or inspect
   * it; nothing in the game loop reaches into it directly.
   */
  const submissionStore =
    opts.submissionStore ??
    createSubmissionStore(
      opts.env.COLLEAGUE_DATA_DIR
        ? { path: join(opts.env.COLLEAGUE_DATA_DIR, 'submissions.json') }
        : {},
    );
  const approvedCache = new ApprovedCache();

  // The single cast in this file: see the note on ColleagueApp for why Fastify's logger generic
  // will not unify structurally.
  registerColleagueRoutes(app as unknown as ColleagueApp, {
    store: submissionStore,
    cache: approvedCache,
    now: opts.now,
    log,
    findRoom: (code) => {
      const room = manager.get(code);
      return room ? { code: room.code, tenantSlug: room.tenantSlug, eventId: room.eventId } : null;
    },
    seatedMember: (request, roomCode) => {
      const room = manager.get(roomCode);
      if (!room) return null;
      const seated = requireSeatedMember({ headers: request.headers, body: undefined }, room);
      return seated.ok ? { id: seated.member.id, seat: seated.member.seat } : null;
    },
  });

  // Admin API (P9). Mounted only when a database is configured: the realtime game is a standalone
  // product, and a deployment without Postgres should not serve routes that can only 500.
  if (db) {
    const authService = new AuthService({
      db,
      signAccess: (claims: AccessClaims) => app.jwt.sign(claims, { expiresIn: '15m' }),
      // jwt.verify is synchronous, but a rejected decode must read as a null claim rather than as
      // an exception escaping the route.
      verifyAccess: (token: string) => {
        try {
          return Promise.resolve(app.jwt.verify<AccessClaims>(token));
        } catch {
          return Promise.resolve(null);
        }
      },
    });
    const webUrl = opts.env.PUBLIC_WEB_URL;
    const emailAdapter: EmailAdapter = opts.email ?? new ConsoleEmailAdapter(log, webUrl);
    const resetService = new ResetService({ db, email: emailAdapter, webUrl, log });
    const adminCtx: AdminContextWithReset = {
      db,
      auth: authService,
      reset: resetService,
      secureCookies: opts.env.NODE_ENV === 'production',
      version: '9.0.0',
    };
    registerAdminRoutes(app as unknown as AdminApp, adminCtx);
  }

  const stopRacing = attachRacing(gateway.io, manager);
  const stopConsole = attachConsole(gateway.io, manager, (room: { code: string }) => {
    void snapshots.persist(room.code).catch((error: unknown) => {
      log.warn({ err: error }, 'console checkpoint failed');
    });
  });
  app.addHook('onClose', (_instance, done) => {
    stopRacing();
    stopConsole();
    done();
  });

  // Cleanup job: expired rooms + periodic snapshot flush.
  let cleanupTimer: NodeJS.Timeout | null = null;
  if (opts.startTimers !== false) {
    snapshots.start(5000);
    cleanupTimer = setInterval(() => {
      const removed = manager.cleanup();
      for (const code of removed) {
        void snapshotStore.remove(code);
        // A removed room must not keep ticking: an undisposed interval leaks for the process life.
        sessions.get(code)?.dispose();
        sessions.delete(code);
      }
      metrics.activeRooms.set(manager.size());
    }, ctx.env.ROOM_CLEANUP_INTERVAL_SECONDS * 1000);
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
    // Closing the gateway is handled by the onClose hook, which runs whichever way `app.close()` is
    // reached. It is idempotent, so calling it here too costs nothing and keeps the order explicit.
    await gateway.close();
    await snapshotStore.close();
    redis?.disconnect();
    await app.close();
  };

  return { app, ctx, close, gateway, manager, submissionStore };
}
