import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';

import {
  ErrorCode,
  makeEnvelope,
  parseClientMessage,
  type ClientMessageType,
  type GameViewPayload,
} from '@party/protocol';
import { Server, type Socket } from 'socket.io';

import type { Logger } from '../config/logger.js';
import type { Metrics } from '../lib/metrics.js';
import type { Room, RoomManager, RoomMember } from '../rooms/room-manager.js';

import { DedupeStore } from './dedupe.js';
import { createOutboundSender } from './outbound-sender.js';
import { RateLimiter } from './rate-limit.js';
import { createRttState } from './rtt.js';
import { buildSnapshotMessage, diffRoomPayloads, isElevated, toRoomPayload } from './views.js';

/**
 * Socket.IO gateway (P1 task 2).
 *
 * Responsibilities:
 *  - version + origin checks before any handler runs;
 *  - message size cap, per-socket rate limiting, per-IP join limiting;
 *  - opId idempotency for intents;
 *  - ping/pong RTT estimation and client clock-offset handshake;
 *  - dispatching room mutations to the room manager and broadcasting views;
 *  - never letting a malformed frame crash the process.
 */

export type SocketContext = {
  socketId: string;
  roomCode: string | null;
  playerId: string | null;
  rtt: ReturnType<typeof createRttState>;
  connectedAt: number;
  /** Clock offset measured from the handshake: serverTs - clientTs. */
  clientClockOffsetMs: number | null;
  /** Last room payload sent to this socket, for delta diffing. */
  lastRoomVersion: number | null;
  lastRoomPayload: ReturnType<typeof toRoomPayload> | null;
  /**
   * The `opId` currently being handled. `sendError` copies it onto the error frame so the client
   * can reject the exact pending intent instead of waiting for a timeout.
   */
  inFlightOpId: string | null;
  /**
   * Stable per-connection id, minted at handshake and copied onto every log line written while
   * handling this socket's frames (D-105). A room of 300 people produces logs from 300 sockets; the
   * socket id changes on every reconnect, so it cannot tie a reconnecting player's history together
   * the way a correlation id can be grepped for.
   */
  correlationId: string;
};

export type GatewayOptions = {
  httpServer: HttpServer;
  manager: RoomManager;
  log: Logger;
  metrics: Metrics;
  env: {
    CORS_ORIGINS: string[];
    /**
     * The address this deployment is served from; always allowed as an origin.
     *
     * Required, not optional: it was optional first, `app.ts` forgot to pass it, and the omission
     * compiled cleanly while breaking every browser connection on a non-dev port. A required field
     * turns that into a build error.
     */
    PUBLIC_WEB_URL: string;
    RATE_LIMIT_INTENTS_PER_SECOND: number;
    RATE_LIMIT_JOINS_PER_MINUTE: number;
    /** Separate budget for `room.create`, which is a different operation from joining (D-097). */
    RATE_LIMIT_ROOMS_PER_MINUTE: number;
    MAX_MESSAGE_BYTES: number;
    /** Per-socket buffer size above which room-state frames coalesce (P10). */
    OUTBOUND_HIGH_WATER_BYTES: number;
  };
  /** Optional hook used by the game runner (P4) to route `game.intent` frames. */
  onGameIntent?: (socket: GameSocket, gameId: string, intent: unknown) => void;
  onGameFacilitator?: (socket: GameSocket, gameId: string | undefined, command: unknown) => void;
  /** Called after a successful join so the caller can push a game snapshot. */
  onRoomJoined?: (socket: GameSocket, room: Room, member: RoomMember, resumed: boolean) => void;
  /** Called on disconnect. */
  onRoomLeft?: (socket: GameSocket, room: Room, member: RoomMember) => void;
  /**
   * Resolves the game view for one observer (P4). `null` means "no game", and the snapshot then
   * carries `game: null` so the client renders the lobby.
   */
  gameViewFor?: (room: Room, member: RoomMember) => GameViewPayload | null;
};

export type GameSocket = Socket & { ctx: SocketContext };

const ROOM_CHANNEL = (code: string) => `room:${code}`;

export type Gateway = {
  io: Server;
  /** Broadcasts a room change (lobby, roster, settings). */
  broadcast: (room: Room) => void;
  /** Broadcasts a game-only update to every seat in the room. */
  broadcastGame: (room: Room) => void;
  /**
   * Relays a drawing op to the seats that should see it (P7, D-058).
   *
   * Broadcast to everyone: whether a given client should *render* strokes is a matter for its own
   * view (`receivesStrokes`), and the spec's default — guessers watch the board rather than their
   * phone — is enforced by the controller UI, not by withholding data. This keeps one relay path
   * instead of a per-recipient fan-out on the hottest message in the system.
   */
  broadcastStroke: (room: Room, frame: unknown) => void;
  close: () => Promise<void>;
};

export function createGateway(opts: GatewayOptions): Gateway {
  const { manager, metrics, log, env } = opts;

  /**
   * Origins allowed to open a socket: the configured list, plus the server's own public URL.
   *
   * In a single-origin deployment the browser's `Origin` is exactly `PUBLIC_WEB_URL`, and the gateway in
   * front forwards that. Deriving the allowance from the address the deployment already declares means a
   * production build cannot be locked out by a `CORS_ORIGINS` that still lists only the dev port - which
   * is precisely what happened: the host screen sat on "Reconnecting…" because :8080 was not on a list
   * whose default is :5173.
   */
  const allowedOrigins = [
    ...new Set([...env.CORS_ORIGINS, ...(env.PUBLIC_WEB_URL ? [env.PUBLIC_WEB_URL] : [])]),
  ];

  const io = new Server(opts.httpServer, {
    path: '/socket.io',
    serveClient: false,
    cors: { origin: allowedOrigins, credentials: true },
    // Venue Wi-Fi with flaky mobile radios: keep the upgrade path cheap, fail fast.
    pingInterval: 10_000,
    pingTimeout: 12_000,
    maxHttpBufferSize: env.MAX_MESSAGE_BYTES,
    transports: ['websocket', 'polling'],
    // Reject unknown origins at the engine level (Section P11: WebSocket origin check).
    //
    // `callback(null, false)` is the documented "not allowed" answer, but its wire behaviour is to
    // abandon the handshake without a response: the browser sees a socket that opened and closed
    // immediately ("WebSocket is closed before the connection is established"), not a 403 it could
    // report. That is how a CORS misconfiguration became "the host screen sits on Reconnecting…
    // forever" instead of an error anyone could read. It is still the right call here - refusing
    // silently is better than telling a stranger which origins are allowed - but the allow-list must
    // be right, which is what `allowedOrigins` is for.
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!origin) return callback(null, true);
      callback(null, allowedOrigins.includes(origin));
    },
  });

  const intentsLimiter = new RateLimiter({
    ratePerSecond: env.RATE_LIMIT_INTENTS_PER_SECOND,
    burst: env.RATE_LIMIT_INTENTS_PER_SECOND * 2,
    maxKeys: 20_000,
  });
  const joinsLimiter = new RateLimiter({
    ratePerSecond: env.RATE_LIMIT_JOINS_PER_MINUTE / 60,
    burst: env.RATE_LIMIT_JOINS_PER_MINUTE,
    maxKeys: 20_000,
  });
  /**
   * Room creation has its own budget, separate from joins (D-097).
   *
   * Sharing the join limiter tied two unrelated things together: a venue wifi behind one address — or a
   * soak running 300 bots from localhost — burned its join budget creating rooms. Creation is also the
   * expensive, abusable operation (it allocates a room and a code), so it deserves a limit that is
   * deliberately tighter than joins in rate but not so tight that an office testing the product trips it.
   */
  const createLimiter = new RateLimiter({
    ratePerSecond: env.RATE_LIMIT_ROOMS_PER_MINUTE / 60,
    burst: env.RATE_LIMIT_ROOMS_PER_MINUTE,
    maxKeys: 20_000,
  });
  // Room-state frames coalesce per socket instead of queueing without bound (D-095). Discrete frames
  // (acks, errors, game events) are never touched, so ordering guarantees are unchanged.
  const outbound = createOutboundSender({
    highWaterBytes: env.OUTBOUND_HIGH_WATER_BYTES,
    onDrop: () => {
      metrics.outboundDropped.inc();
    },
    onCoalesce: () => {
      metrics.outboundCoalesced.inc();
    },
  });
  const dedupe = new DedupeStore<Record<string, unknown>>(256);
  /** snapshot listeners per room (game runner hooks in here in P4). */
  const roomListeners = new Map<string, Set<() => void>>();

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as GameSocket;
    socket.ctx = {
      socketId: socket.id,
      roomCode: null,
      playerId: null,
      rtt: createRttState(),
      connectedAt: Date.now(),
      clientClockOffsetMs: null,
      lastRoomVersion: null,
      lastRoomPayload: null,
      inFlightOpId: null,
      correlationId: randomUUID(),
    };
    metrics.activeSockets.inc();
    log.debug({ socketId: socket.id, correlationId: socket.ctx.correlationId }, 'socket connected');

    socket.on('message', (raw: unknown) => {
      // Contain every failure: one bad intent must never take the room (or the process) down.
      try {
        handleFrame(socket, raw);
      } catch (error) {
        // The correlation id ties this log line back to the exact frame the client sent (D-105).
        // Without it a stack trace from a party of 300 is untraceable to a person or an action.
        log.error(
          {
            err: error,
            socketId: socket.id,
            playerId: socket.ctx.playerId,
            roomCode: socket.ctx.roomCode,
            correlationId: socket.ctx.correlationId,
            opId: socket.ctx.inFlightOpId,
          },
          'intent handler threw',
        );
        sendError(socket, ErrorCode.INTERNAL, 'Something went wrong handling that action');
      }
    });

    // Socket.IO's typed event path is unused on purpose: every frame goes through `message` so
    // validation, metrics and rate limiting cannot be bypassed.
    socket.on('disconnect', (reason) => {
      metrics.activeSockets.dec();
      const member = manager.disconnectSocket(socket.id);
      if (member && socket.ctx.roomCode) {
        const room = manager.get(socket.ctx.roomCode);
        if (room) {
          opts.onRoomLeft?.(socket, room, member);
          // Scheduled, not immediate (D-099).
          //
          // When a room empties at once — wifi drops, a laptop lid closes, a venue loses power — this
          // handler fires once per socket in the same tick. Broadcasting synchronously serialised the
          // full roster per drop: measured at 200 simultaneous drops, a 2.5 s event-loop stall, which
          // every connected player experienced as the app freezing. Coalescing makes it one broadcast
          // of the final roster.
          scheduleBroadcast(room);
        }
      }
      log.debug(
        { socketId: socket.id, correlationId: socket.ctx.correlationId, reason },
        'socket disconnected',
      );
    });
  });

  function handleFrame(socket: GameSocket, raw: unknown) {
    const started = process.hrtime.bigint();

    // Pull the opId off the raw frame *before* validation. A schema rejection is still a rejection of
    // a specific intent, and the client is awaiting that opId: without it the error frame carries no
    // correlation, the client's promise never settles, and the UI spins forever on a name that was
    // merely too long. `parseClientMessage` cannot supply it because a frame that failed validation
    // has no trusted fields.
    const claimedOpId =
      typeof raw === 'object' && raw !== null && 'opId' in raw && typeof raw.opId === 'string'
        ? (raw as { opId: string }).opId
        : null;

    const parsed = parseClientMessage(raw);

    if (!parsed.ok) {
      metrics.rejections.inc({ code: parsed.code });
      if (parsed.code === ErrorCode.VERSION_UNSUPPORTED) {
        sendError(socket, ErrorCode.VERSION_UNSUPPORTED, parsed.message, { fatal: true });
        socket.disconnect(true);
        return;
      }
      sendError(socket, parsed.code, parsed.message, {
        ...(claimedOpId ? { opId: claimedOpId } : {}),
      });
      return;
    }

    // Set before any early return so rate-limit / parse rejections are still correlated with the
    // intent that triggered them.
    socket.ctx.inFlightOpId = parsed.message.opId ?? null;
    const type = parsed.message.t;
    metrics.intents.inc({ type });

    // Per-socket budget (ping is free: it is the keepalive).
    if (type !== 'ping') {
      const lim = intentsLimiter.take(socket.id);
      if (!lim.ok) {
        metrics.rejections.inc({ code: ErrorCode.RATE_LIMITED });
        sendError(socket, ErrorCode.RATE_LIMITED, 'Slow down a little');
        return;
      }
    }

    // Idempotency: replay the recorded ack for a duplicate opId.
    const opId = parsed.message.opId;
    if (opId && socket.ctx.playerId) {
      const prior = dedupe.get(opId, socket.ctx.playerId);
      if (prior) {
        sendAck(socket, opId, prior.result);
        socket.ctx.inFlightOpId = null;
        return;
      }
    }

    try {
      dispatch(socket, type, parsed.message.payload as Record<string, unknown>, opId);
    } finally {
      socket.ctx.inFlightOpId = null;
      const ms = Number(process.hrtime.bigint() - started) / 1e9;
      metrics.intentLatency.observe({ type }, ms);
    }
  }

  function dispatch(
    socket: GameSocket,
    type: ClientMessageType,
    payload: Record<string, unknown>,
    opId: string | undefined,
  ) {
    switch (type) {
      case 'ping': {
        const clientTs = payload.clientTs as number;
        const serverTs = Date.now();
        // RTT from the client's own send timestamp (no server-side state needed).
        socket.emit(
          'message',
          makeEnvelope('pong', { seq: Math.floor(serverTs), clientTs, serverTs }),
        );
        return;
      }

      case 'room.create': {
        const ip = socket.handshake.address;
        const lim = createLimiter.take(ip);
        if (!lim.ok)
          return sendError(socket, ErrorCode.RATE_LIMITED, 'Too many rooms created from here');
        const created = manager.create({
          maxPlayers: payload.maxPlayers as number | undefined,
          teamMode: payload.teamMode as boolean | undefined,
          tenantSlug: (payload.tenantSlug as string | undefined) ?? null,
          eventId: (payload.eventId as string | undefined) ?? null,
          hostName: payload.hostName as string | undefined,
        });
        if (!created.ok) return sendError(socket, created.code, created.message);
        // Bind the creating socket to the host seat.
        manager.reclaimHost(created.room.code, socket.id, created.token);
        void socket.join(ROOM_CHANNEL(created.room.code));
        socket.ctx.roomCode = created.room.code;
        socket.ctx.playerId = created.host.id;
        sendAck(socket, opId, {
          roomCode: created.room.code,
          playerId: created.host.id,
          sessionToken: created.token,
          facilitatorPin: created.facilitatorPin,
        });
        emitSnapshotTo(socket, created.room);
        return;
      }

      case 'room.join': {
        const ip = socket.handshake.address;
        // Reconnects with a valid token must not be rate-limited out of their own seat.
        if (!payload.sessionToken) {
          // Keyed per (IP, room), not per IP alone (D-097).
          //
          // A party is the one situation where hundreds of people share a single public address: the
          // venue wifi NATs all of them, as does a home router or an office. Keying the join limiter on
          // the IP alone meant the 31st guest to scan the QR code was rejected — found by the P10
          // reconnect-storm scenario, which failed with RATE_LIMITED on the way back in.
          //
          // The limiter still caps how fast one address can hammer one *room*, which is what stops a
          // join flood, while someone cannot dodge it by rotating room codes because creating a room is
          // separately limited below.
          const lim = joinsLimiter.take(`${ip}|${String(payload.code)}`);
          if (!lim.ok) return sendError(socket, ErrorCode.RATE_LIMITED, 'Too many join attempts');
        }
        const joined = manager.join({
          code: payload.code as string,
          name: payload.name as string,
          socketId: socket.id,
          sessionToken: payload.sessionToken as string | undefined,
          role: payload.role as 'player' | 'facilitator' | undefined,
          facilitatorPin: payload.facilitatorPin as string | undefined,
          avatar: payload.avatar as string | undefined,
        });
        if (!joined.ok) return sendError(socket, joined.code, joined.message);
        void socket.join(ROOM_CHANNEL(joined.room.code));
        socket.ctx.roomCode = joined.room.code;
        socket.ctx.playerId = joined.member.id;
        sendAck(socket, opId, {
          roomCode: joined.room.code,
          playerId: joined.member.id,
          sessionToken: joined.token,
          resumed: joined.resumed,
        });
        emitSnapshotTo(socket, joined.room);
        opts.onRoomJoined?.(socket, joined.room, joined.member, joined.resumed);
        scheduleBroadcast(joined.room);
        return;
      }

      case 'room.leave': {
        const { room, member } = requireSeat(socket);
        if (!room || !member) return;
        // Ack (and record for dedupe) before clearing the seat.
        sendAck(socket, opId, { left: true });
        manager.leave(room.code, member.id);
        void socket.leave(ROOM_CHANNEL(room.code));
        socket.ctx.roomCode = null;
        socket.ctx.playerId = null;
        broadcastSnapshot(room);
        return;
      }

      case 'room.lock': {
        const room = requireElevated(socket);
        if (!room) return;
        manager.setLocked(room.code, payload.locked as boolean);
        sendAck(socket, opId, { locked: payload.locked as boolean });
        broadcastSnapshot(room);
        return;
      }

      case 'player.kick': {
        const room = requireElevated(socket);
        if (!room) return;
        const target = payload.playerId as string;
        const res = manager.kick(room.code, target, { ban: false });
        if (!res.ok) return sendError(socket, res.code, res.message);
        notifyKicked(room, target, 'kicked');
        sendAck(socket, opId, { kicked: target });
        broadcastSnapshot(room);
        return;
      }

      case 'player.ban': {
        const room = requireElevated(socket);
        if (!room) return;
        const target = payload.playerId as string;
        if (payload.banned === true) {
          const res = manager.kick(room.code, target, { ban: true });
          if (!res.ok) return sendError(socket, res.code, res.message);
          notifyKicked(room, target, 'banned');
          sendAck(socket, opId, { banned: target });
        } else {
          // Un-ban by name.
          const target_ = room.members.get(target);
          if (target_) room.banned.delete(target_.nameKey);
          sendAck(socket, opId, { unbanned: target });
        }
        broadcastSnapshot(room);
        return;
      }

      case 'player.mute': {
        const room = requireElevated(socket);
        if (!room) return;
        const member = manager.setMuted(
          room.code,
          payload.playerId as string,
          payload.muted as boolean,
        );
        if (!member) return sendError(socket, ErrorCode.NOT_FOUND, 'Player not found');
        sendAck(socket, opId, { muted: payload.muted as boolean });
        broadcastSnapshot(room);
        return;
      }

      case 'state.requestSnapshot': {
        const room = socket.ctx.roomCode ? manager.get(socket.ctx.roomCode) : undefined;
        if (!room) return sendError(socket, ErrorCode.ROOM_NOT_FOUND, 'Not in a room');
        // Acknowledge first: clients await the ack and would otherwise hang on this intent.
        sendAck(socket, opId, { requested: true });
        emitSnapshotTo(socket, room);
        return;
      }

      case 'game.intent': {
        const { room, member } = requireSeat(socket);
        if (!room || !member) return;
        if (member.muted) return sendError(socket, ErrorCode.NOT_ALLOWED, 'You are muted');
        const gameId = payload.gameId as string;
        opts.onGameIntent?.(socket, gameId, payload.intent);
        sendAck(socket, opId, { received: true });
        return;
      }

      case 'game.facilitator': {
        const room = requireElevated(socket);
        if (!room) return;
        opts.onGameFacilitator?.(socket, payload.gameId as string | undefined, payload.command);
        sendAck(socket, opId, { received: true });
        return;
      }

      default: {
        // Exhaustiveness guard: adding a message type forces a handler here.
        const never: never = type;
        log.warn({ type: never }, 'unhandled client message type');
      }
    }
  }

  // ------------------------------------------------------------------ helpers

  function sendError(
    socket: GameSocket,
    code: ErrorCode,
    message: string,
    extra: { fatal?: boolean; opId?: string } = {},
  ) {
    metrics.rejections.inc({ code });
    // Correlate the failure with the intent that caused it, so the client's promise rejects with a
    // real code rather than timing out. Callers never pass opId explicitly; it comes from context.
    const opId = extra.opId ?? socket.ctx.inFlightOpId ?? undefined;
    socket.emit(
      'message',
      makeEnvelope('error', { code, message, ...extra, ...(opId ? { opId } : {}) }),
    );
  }

  /**
   * Sends an ack and records it for idempotent replay. Recording happens first: some intents
   * (room.leave) clear the seat, which would otherwise make the record impossible.
   */
  function sendAck(
    socket: GameSocket,
    opId: string | undefined,
    result: Record<string, unknown> | undefined,
  ) {
    if (!opId) return;
    const payload = result ?? {};
    const playerId = socket.ctx.playerId;
    if (playerId) dedupe.record(opId, playerId, payload);
    socket.emit('ack', { opId, ok: true, ...payload });
  }

  function requireSeat(socket: GameSocket): { room?: Room; member?: RoomMember } {
    if (!socket.ctx.roomCode || !socket.ctx.playerId) {
      sendError(socket, ErrorCode.NOT_ALLOWED, 'Join a room first');
      return {};
    }
    const room = manager.get(socket.ctx.roomCode);
    const member = room?.members.get(socket.ctx.playerId);
    if (!room || !member) {
      sendError(socket, ErrorCode.SESSION_EXPIRED, 'Your seat is no longer active');
      return {};
    }
    return { room, member };
  }

  function requireElevated(socket: GameSocket): Room | undefined {
    const { room, member } = requireSeat(socket);
    if (!room || !member) return undefined;
    if (!isElevated(member)) {
      sendError(socket, ErrorCode.NOT_ALLOWED, 'Only the host or a facilitator can do that');
      return undefined;
    }
    return room;
  }

  function notifyKicked(room: Room, playerId: string, reason: 'kicked' | 'banned') {
    // Close over the room's member set: the socket may already be detached from the manager.
    const channel = io.sockets.adapter.rooms.get(ROOM_CHANNEL(room.code));
    if (!channel) return;
    for (const socketId of channel) {
      const gs = io.sockets.sockets.get(socketId) as GameSocket | undefined;
      if (gs?.ctx.playerId !== playerId) continue;
      gs.emit(
        'message',
        makeEnvelope('error', {
          code: reason === 'kicked' ? ErrorCode.KICKED : ErrorCode.BANNED,
          message:
            reason === 'kicked' ? 'You were removed by the host' : 'You were banned by the host',
          fatal: true,
        }),
      );
      void gs.leave(ROOM_CHANNEL(room.code));
      gs.ctx.roomCode = null;
      gs.ctx.playerId = null;
    }
  }

  /** Always a full snapshot: used on join, reconnect and explicit resync requests. */
  function emitSnapshotTo(socket: GameSocket, room: Room) {
    const playerId = socket.ctx.playerId;
    const member = playerId ? (room.members.get(playerId) ?? null) : null;
    const game = member && opts.gameViewFor ? opts.gameViewFor(room, member) : null;
    const view = toRoomPayload(room, isElevated(member));
    socket.emit(
      'message',
      makeEnvelope(
        'state.snapshot',
        buildSnapshotMessage(room, member, { game, roomPayload: view, serverTs: Date.now() }),
      ),
    );
    socket.ctx.lastRoomVersion = room.stateVersion;
    // Reuse the projection the snapshot was just built from, rather than rebuilding it (D-100).
    //
    // This line used to call `toRoomPayload` a second time for the sole purpose of seeding the delta
    // baseline. That doubled the cost of every join and, during a 200-player return, meant 200 joins
    // each projecting a growing 200-seat roster twice — the dominant remaining cost in the storm, which
    // showed up as a 163 ms event-loop peak.
    socket.ctx.lastRoomPayload = view;
  }

  /**
   * Rooms with a broadcast already scheduled for the next tick.
   *
   * A join storm is N joins each wanting to tell N members, which is O(n²) payload builds: measured at
   * 200 players returning to one room, it took 21 s to get everyone back inside a 5 s target. Every one
   * of those broadcasts described an intermediate roster that nobody would ever look at — by the time
   * the frame was serialised another player had already joined.
   *
   * Collapsing them to at most one broadcast per room per tick turns the storm back into O(n) frames of
   * the *final* roster, which is both less work and more useful to the client. It is the same argument
   * as the outbound sender (D-095) applied one level up: state is a coalescing stream.
   */
  const pendingBroadcast = new Set<string>();

  function scheduleBroadcast(room: Room) {
    if (pendingBroadcast.has(room.code)) return;
    pendingBroadcast.add(room.code);
    setImmediate(() => {
      pendingBroadcast.delete(room.code);
      // The room may have ended between scheduling and running.
      const current = manager.get(room.code);
      if (current) broadcastSnapshot(current);
    });
  }

  /**
   * Broadcasts room state to every socket in the room. Sends a delta when the viewer's previous
   * payload is compatible, otherwise a full snapshot.
   */
  function broadcastSnapshot(room: Room) {
    const sockets = io.sockets.adapter.rooms.get(ROOM_CHANNEL(room.code));
    const serverTs = Date.now();
    if (!sockets) return;
    // The projection depends on the member only through `isElevated`, so it has exactly two
    // variants. Building it once per variant instead of once per socket turns a large-room
    // broadcast from O(n²) work into O(n): at 500 seats the per-socket rebuild alone cost ~73 ms
    // of JSON per broadcast, which starved the event loop for the whole join storm.
    let playerPayload: ReturnType<typeof toRoomPayload> | null = null;
    let elevatedPayload: ReturnType<typeof toRoomPayload> | null = null;
    /** Memoised diffs for this broadcast, keyed by the prev/next variant pair. */
    const patchCache = new Map<
      string,
      { patches: ReturnType<typeof diffRoomPayloads>; withinBudget: boolean }
    >();
    for (const socketId of sockets) {
      const s = io.sockets.sockets.get(socketId) as GameSocket | undefined;
      if (!s?.ctx) continue;
      const playerId = s.ctx.playerId;
      const member = playerId ? (room.members.get(playerId) ?? null) : null;
      if (!member) continue;
      let next: ReturnType<typeof toRoomPayload>;
      if (isElevated(member)) {
        elevatedPayload ??= toRoomPayload(room, true);
        next = elevatedPayload;
      } else {
        playerPayload ??= toRoomPayload(room, false);
        next = playerPayload;
      }
      const prev = s.ctx.lastRoomPayload;
      if (prev && s.ctx.lastRoomVersion !== null && room.stateVersion > s.ctx.lastRoomVersion) {
        // `prev` is always one of the two cached projections (it was cached when it was sent), so
        // the diff has only four possible inputs and can be memoised per broadcast for the same
        // O(n²) -> O(n) reason as above.
        const prevKey = prev === elevatedPayload ? 'e' : 'p';
        const nextKey = next === elevatedPayload ? 'e' : 'p';
        const key = `${prevKey}${nextKey}`;
        let entry = patchCache.get(key);
        if (entry === undefined) {
          const patches = diffRoomPayloads(prev, next);
          // Keep deltas under the frame budget; a big room churns into a snapshot instead. The
          // size check is hoisted here so it runs once per variant pair, not once per socket.
          entry = { patches, withinBudget: JSON.stringify(patches).length < 12_000 };
          patchCache.set(key, entry);
        }
        const { patches } = entry;
        if (patches.length > 0 && entry.withinBudget) {
          outbound.send(
            s,
            'message',
            makeEnvelope('state.delta', {
              fromVersion: s.ctx.lastRoomVersion,
              toVersion: room.stateVersion,
              patches,
            }),
          );
          s.ctx.lastRoomVersion = room.stateVersion;
          s.ctx.lastRoomPayload = next;
          continue;
        }
      }
      // A room change can also be the moment a game starts, so the snapshot must carry the current
      // projection rather than assuming the lobby.
      outbound.send(
        s,
        'message',
        makeEnvelope('state.snapshot', {
          room: next,
          self: selfOf(member),
          game: opts.gameViewFor ? opts.gameViewFor(room, member) : null,
          serverTs,
        }),
      );
      s.ctx.lastRoomVersion = room.stateVersion;
      s.ctx.lastRoomPayload = next;
    }

    for (const listener of roomListeners.get(room.code) ?? []) listener();
  }

  function selfOf(member: RoomMember) {
    return {
      playerId: member.id,
      role: member.seat === 0 ? 'host' : member.isFacilitator ? 'facilitator' : 'player',
      name: member.name,
      connected: member.connected,
    };
  }

  /**
   * Pushes only the game portion of the state to every seat (P4).
   *
   * Game views change on every tick (timers) and every answer, far more often than room state, and
   * they are not patch-able: each player's view is a different projection of the same game. So they
   * travel as a small `state.snapshot` carrying the room payload the socket already holds, which
   * keeps the client's merge model unchanged (a snapshot always wins).
   */
  function broadcastGame(room: Room) {
    if (!opts.gameViewFor) return;
    const sockets = io.sockets.adapter.rooms.get(ROOM_CHANNEL(room.code));
    if (!sockets) return;
    const serverTs = Date.now();
    // The room payload has only two variants (player/elevated), so build each at most once per
    // broadcast. Rebuilding per socket made each answer cost O(n) work and each question O(n²),
    // which is what starved a 500-seat room.
    let playerPayload: ReturnType<typeof toRoomPayload> | null = null;
    let elevatedPayload: ReturnType<typeof toRoomPayload> | null = null;
    for (const socketId of sockets) {
      const s = io.sockets.sockets.get(socketId) as GameSocket | undefined;
      if (!s?.ctx) continue;
      const member = s.ctx.playerId ? (room.members.get(s.ctx.playerId) ?? null) : null;
      if (!member) continue;
      // The game view is per-seat by design (role projection, own score), so it is not cached.
      const game = opts.gameViewFor(room, member);
      if (!game) continue;
      s.emit(
        'message',
        makeEnvelope('state.snapshot', buildSnapshotMessage(room, member, { game, serverTs })),
      );
      // The room payload is unchanged by a game tick, so the delta baseline stays valid.
      s.ctx.lastRoomVersion = room.stateVersion;
      if (isElevated(member)) {
        elevatedPayload ??= toRoomPayload(room, true);
        s.ctx.lastRoomPayload = elevatedPayload;
      } else {
        playerPayload ??= toRoomPayload(room, false);
        s.ctx.lastRoomPayload = playerPayload;
      }
    }
  }

  /**
   * Relays a drawing op to every seat in the room (P7).
   *
   * This is the highest-frequency message in the system — a batch every ~50 ms per active drawer — so
   * it is emitted once to the room channel rather than fanned out per socket. Unlike a game view it
   * carries no per-recipient projection, so there is nothing to compute per seat.
   */
  function broadcastStroke(room: Room, frame: unknown) {
    io.to(ROOM_CHANNEL(room.code)).emit('stroke', frame);
  }

  return {
    io,
    /** Broadcasts a room change (lobby, roster, settings). */
    broadcast: broadcastSnapshot,
    /** Broadcasts a game-only update to everyone seated in the room. */
    broadcastGame,
    broadcastStroke,
    /**
     * Shuts the gateway down.
     *
     * `io.close()` alone is not enough. It stops accepting connections and closes the Engine.IO server,
     * but sockets that are *already* connected keep their underlying transports open, and Fastify's
     * `app.close()` waits for open connections to drain — so a shutdown with one player still on the
     * page hangs until that player leaves. Found by the P10 restart scenario, which timed out; without
     * a forced disconnect, a `docker stop` mid-event would have waited out the grace period and then
     * been killed, losing whatever the shutdown hook wanted to flush.
     *
     * Disconnecting explicitly makes the order deterministic: clients are told, their transports are
     * closed, and then the server closes.
     */
    close: async () => {
      io.disconnectSockets(true);
      await io.close();
    },
  };
}
