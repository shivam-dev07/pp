import type { ClientMessageTypeSchema } from '@party/protocol';
import {
  ErrorCode,
  isServerMessageType,
  makeEnvelope,
  type ClientMessageType,
} from '@party/protocol/runtime';
import { io, type Socket } from 'socket.io-client';

/**
 * The single typed socket service (P3 task 4).
 *
 * Responsibilities, all in one place so no component ever touches a raw socket:
 *  - connect with exponential backoff **plus jitter** (so 500 phones do not reconnect in lockstep)
 *  - queue intents while disconnected and flush them on (re)connect
 *  - generate an `opId` per mutating intent and resolve/reject a promise from the server `ack`,
 *    which is what makes retries idempotent server-side
 *  - reject structurally invalid frames before they reach the store
 *  - measure RTT and maintain the server clock offset for countdowns
 */

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

export type AckResult = { ok: true } & Record<string, unknown>;

/** A failed intent. Extends `Error` so it can be thrown/rejected with a stack trace. */
export class IntentError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'IntentError';
    this.code = code;
  }
}

/** The shape an `IntentError` has at a catch site, including codes from the server. */
export type AckFailure = { ok: false; code: string; message: string };

export type InboundHandlers = {
  onSnapshot: (payload: unknown, serverTs: number) => void;
  onDelta: (payload: unknown) => void;
  onStatus: (status: ConnectionStatus, info: { attempt: number; retryInMs: number | null }) => void;
  onError: (error: AckFailure) => void;
  onGameEvent: (payload: unknown) => void;
  onRoomRestore: (payload: unknown) => void;
};

export type IntentOptions = {
  /** Milliseconds before the pending ack is rejected. */
  timeoutMs?: number;
  /** Skip the queue and fail immediately when offline. */
  requireConnection?: boolean;
};

type Pending = {
  resolve: (value: AckResult) => void;
  reject: (reason: IntentError) => void;
  timer: ReturnType<typeof setTimeout>;
  type: ClientMessageType;
};

const DEFAULTS = { timeoutMs: 10_000, requireConnection: false };

/** 64-bit-ish random id for `opId` (hex, 24 chars). */
export function newOpId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Attempt n → delay, with full jitter: `random(0, min(cap, base * 2^n))`. */
export function backoffDelay(
  attempt: number,
  base = 500,
  cap = 15_000,
  random = Math.random,
): number {
  const exponential = Math.min(cap, base * 2 ** Math.max(0, attempt));
  // Full jitter, but never below a quarter of the window so retries stay reasonably prompt.
  return Math.round(exponential * (0.25 + random() * 0.75));
}

/** Narrow an unknown catch value to the `AckFailure` shape the UI reads. */
export function toAckFailure(err: unknown): AckFailure {
  if (err instanceof IntentError) {
    return { ok: false, code: err.code, message: err.message };
  }
  return {
    ok: false,
    code: ErrorCode.INTERNAL,
    message: err instanceof Error ? err.message : 'Unexpected error',
  };
}

/**
 * Base URL for HTTP calls to the API.
 *
 * Resolution order matches the socket: an explicit override → `VITE_API_URL` (split deployments) →
 * same origin (the nginx/proxy in production, and the dev/preview proxy locally). Keeping the socket
 * and the fetches on the same base means a split deployment only has to set one variable.
 */
export function resolveApiBase(): string {
  const fromEnv = import.meta.env.VITE_API_URL;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
  return typeof window === 'undefined' ? 'http://localhost:3001' : window.location.origin;
}

export class SocketService {
  private socket: Socket | null = null;
  private handlers: InboundHandlers | null = null;
  private pending = new Map<string, Pending>();
  /** Drawing-op subscribers (P7). A set, because the host canvas and a mirrored controller can both listen. */
  private strokeHandlers = new Set<(op: unknown) => void>();
  private queue: {
    type: ClientMessageType;
    payload: unknown;
    opId: string;
    options: IntentOptions;
  }[] = [];
  private attempt = 0;
  private status: ConnectionStatus = 'idle';
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly url: string;
  private rttMs = 0;
  /** serverTs - clientTs, smoothed. Add to `Date.now()` to get server time. */
  private clockOffsetMs = 0;
  private seq = 0;

  constructor(url?: string) {
    // Resolution order: explicit arg → VITE_API_URL (split deployments) → same origin (behind the
    // nginx/proxy in production, and the dev/preview proxy locally).
    const fromEnv = import.meta.env.VITE_API_URL;
    this.url =
      url ??
      (typeof fromEnv === 'string' && fromEnv.length > 0 ? fromEnv : undefined) ??
      (typeof window === 'undefined' ? 'http://localhost:3001' : window.location.origin);
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  /** Round-trip time (EWMA) in ms. */
  getRtt(): number {
    return this.rttMs;
  }

  /** Current server time estimate in epoch ms. */
  serverNow(): number {
    return Date.now() + this.clockOffsetMs;
  }

  /** True while intents are buffered instead of sent. */
  get queuedCount(): number {
    return this.queue.length;
  }

  connect(handlers: InboundHandlers): void {
    this.handlers = handlers;
    if (this.socket) return;
    this.openSocket();
  }

  /**
   * Subscribes to drawing ops (P7). Returns an unsubscribe function.
   *
   * Ops are broadcast to the room and carry no recipient information, so a subscriber gets every op
   * including its own; the drawer's canvas ignores echoes of strokes it is already painting.
   */
  onStroke(handler: (op: unknown) => void): () => void {
    this.strokeHandlers.add(handler);
    return () => {
      this.strokeHandlers.delete(handler);
    };
  }

  private openSocket(): void {
    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting', null);

    const socket = io(this.url, {
      transports: ['websocket', 'polling'],
      reconnection: false, // we own the retry schedule so we can add jitter
      timeout: 10_000,
      autoConnect: true,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.attempt = 0;
      this.setStatus('connected', null);
      this.flushQueue();
      this.startPing();
    });

    socket.on('disconnect', (reason) => {
      this.stopPing();
      if (reason === 'io client disconnect') {
        this.setStatus('idle', null);
        return;
      }
      this.scheduleReconnect();
    });

    socket.on('connect_error', () => {
      this.scheduleReconnect();
    });

    socket.on('message', (raw: unknown) => {
      this.handleInbound(raw);
    });

    // Drawing ops arrive on their own event (D-058): they are far too frequent to carry as state
    // deltas, and they carry no per-recipient projection, so there is nothing to validate beyond the
    // envelope. Subscribers filter for the game they are rendering.
    socket.on('stroke', (raw: unknown) => {
      const record = (raw ?? {}) as { t?: unknown; payload?: unknown };
      if (typeof record.t === 'string' && record.t !== 'draw.stroke') return;
      const op = record.payload;
      if (typeof op !== 'object' || op === null) return;
      for (const handler of this.strokeHandlers) handler(op);
    });

    socket.on('ack', (raw: unknown) => {
      const record = (raw ?? {}) as { opId?: unknown; ok?: unknown };
      const opId = typeof record.opId === 'string' ? record.opId : null;
      if (!opId) return;
      const entry = this.pending.get(opId);
      if (!entry) return; // Late ack for a timed-out intent: harmless, the op already ran.
      clearTimeout(entry.timer);
      this.pending.delete(opId);
      if (record.ok === true) {
        entry.resolve(record as AckResult);
      } else {
        const failure = record as { code?: unknown; message?: unknown };
        entry.reject(
          new IntentError(
            typeof failure.code === 'string' ? failure.code : ErrorCode.INTERNAL,
            typeof failure.message === 'string' ? failure.message : 'Request failed',
          ),
        );
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.retryTimer) return;
    const delay = backoffDelay(this.attempt);
    this.attempt = Math.min(this.attempt + 1, 12);
    this.setStatus(navigator.onLine ? 'reconnecting' : 'offline', delay);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!navigator.onLine) {
        this.scheduleReconnect();
        return;
      }
      this.closeSocket();
      this.openSocket();
    }, delay);
  }

  private setStatus(status: ConnectionStatus, retryInMs: number | null): void {
    this.status = status;
    this.handlers?.onStatus(status, { attempt: this.attempt, retryInMs });
  }

  private startPing(): void {
    this.stopPing();
    const beat = () => {
      this.seq += 1;
      this.emitRaw('ping', { clientTs: Date.now() }, newOpId());
    };
    beat();
    this.pingTimer = setInterval(beat, 5_000);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private emitRaw(type: ClientMessageType, payload: unknown, opId: string): void {
    const socket = this.socket;
    if (!socket?.connected) {
      this.queue.push({ type, payload, opId, options: DEFAULTS });
      return;
    }
    socket.emit('message', makeEnvelope(type, payload, opId));
  }

  private flushQueue(): void {
    const queued = this.queue;
    this.queue = [];
    for (const item of queued) {
      this.emitRaw(item.type, item.payload, item.opId);
    }
  }

  private handleInbound(raw: unknown): void {
    // Structural check only, on purpose: the full Zod schemas cost ~146 kB of bundle (measured), and
    // the browser has no reason not to trust its own server. The server still validates every
    // client intent with Zod, which is where untrusted input actually originates.
    const frame: { t?: unknown; payload?: unknown } =
      typeof raw === 'object' && raw !== null ? raw : {};
    if (typeof frame.t !== 'string' || !isServerMessageType(frame.t)) {
      this.handlers?.onError({
        ok: false,
        code: ErrorCode.INVALID_PAYLOAD,
        message: 'Received a malformed frame from the server',
      });
      return;
    }
    const t = frame.t;
    const payload = frame.payload;
    switch (t) {
      case 'state.snapshot': {
        const snap = payload as { serverTs?: unknown };
        const serverTs = typeof snap.serverTs === 'number' ? snap.serverTs : Date.now();
        this.handlers?.onSnapshot(payload, serverTs);
        break;
      }
      case 'state.delta':
        this.handlers?.onDelta(payload);
        break;
      case 'pong': {
        const pong = payload as { clientTs?: unknown; serverTs?: unknown };
        if (typeof pong.clientTs === 'number' && typeof pong.serverTs === 'number') {
          const now = Date.now();
          const rtt = Math.max(0, now - pong.clientTs);
          // EWMA, damped so one slow frame cannot jump the clock.
          this.rttMs = this.rttMs === 0 ? rtt : this.rttMs * 0.8 + rtt * 0.2;
          const offset = pong.serverTs + rtt / 2 - now;
          this.clockOffsetMs =
            this.clockOffsetMs === 0 ? offset : this.clockOffsetMs * 0.8 + offset * 0.2;
        }
        break;
      }
      case 'error': {
        const err = payload as { code?: unknown; message?: unknown; opId?: unknown };
        const failure: AckFailure = {
          ok: false,
          code: typeof err.code === 'string' ? err.code : ErrorCode.INTERNAL,
          message: typeof err.message === 'string' ? err.message : 'Server error',
        };
        // The server echoes the intent's opId, so a failed intent rejects immediately instead of
        // waiting for its timeout.
        if (typeof err.opId === 'string') {
          const entry = this.pending.get(err.opId);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(err.opId);
            entry.reject(new IntentError(failure.code, failure.message));
          }
        }
        this.handlers?.onError(failure);
        break;
      }
      /*
       * A server-initiated notice, not a reply to anything this client asked for.
       *
       * It carries a terminal code ("the host ended the room", "you were removed") and used to fall
       * through to `default` and be discarded, so the client sat on a dead room: the host pressed
       * End room, the server closed the room and broadcast this, and the host screen stayed exactly
       * as it was. Routing it through `onError` is what the terminal handling already understands.
       */
      case 'server.notice': {
        const notice = payload as { code?: unknown; message?: unknown };
        this.handlers?.onError({
          ok: false,
          code: typeof notice.code === 'string' ? notice.code : ErrorCode.INTERNAL,
          message: typeof notice.message === 'string' ? notice.message : 'The room has closed',
        });
        break;
      }
      case 'game.event':
        this.handlers?.onGameEvent(payload);
        break;
      case 'room.restore':
        this.handlers?.onRoomRestore(payload);
        break;
      default:
        break;
    }
  }

  /**
   * Sends an intent and resolves when the server acknowledges it.
   * Rejects with an `IntentError` carrying the server's code, or `TIMEOUT`/`DISCONNECTED`.
   */
  intent<K extends ClientMessageType>(
    type: K,
    payload: ClientMessageTypeSchema[K],
    options: IntentOptions = DEFAULTS,
  ): Promise<AckResult> {
    const opId = newOpId();
    const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;

    if (!this.socket?.connected) {
      if (options.requireConnection) {
        return Promise.reject(
          new IntentError(ErrorCode.DISCONNECTED, 'Not connected to the server'),
        );
      }
      // Queue a promise that settles once the queued intent is acked (or times out).
      return new Promise<AckResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(opId);
          this.queue = this.queue.filter((q) => q.opId !== opId);
          reject(new IntentError(ErrorCode.TIMEOUT, 'Request timed out while offline'));
        }, timeoutMs);
        this.pending.set(opId, { resolve, reject, timer, type });
        this.queue.push({ type, payload, opId, options });
      });
    }

    return new Promise<AckResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(opId);
        reject(new IntentError(ErrorCode.TIMEOUT, 'Request timed out'));
      }, timeoutMs);
      this.pending.set(opId, { resolve, reject, timer, type });
      this.socket?.emit('message', makeEnvelope(type, payload, opId));
    });
  }

  /** Fires an intent without waiting for its ack (fire-and-forget game actions). */
  send<K extends ClientMessageType>(type: K, payload: ClientMessageTypeSchema[K]): string {
    const opId = newOpId();
    this.emitRaw(type, payload, opId);
    return opId;
  }

  private closeSocket(): void {
    const socket = this.socket;
    if (!socket) return;
    this.socket = null;
    socket.removeAllListeners();
    socket.close();
  }

  /** Tears everything down. Pending intents are rejected rather than left hanging. */
  disconnect(): void {
    this.stopPing();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempt = 0;
    for (const [opId, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new IntentError(ErrorCode.DISCONNECTED, 'Disconnected'));
      this.pending.delete(opId);
    }
    this.queue = [];
    this.closeSocket();
    this.setStatus('idle', null);
  }
}
