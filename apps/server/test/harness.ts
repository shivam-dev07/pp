import type { AddressInfo } from 'node:net';

import { applyPatches, makeEnvelope, type DeltaPatch } from '@party/protocol';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach } from 'vitest';

import { buildApp } from '../src/app.js';
import { envSchema } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { MemorySnapshotStore } from '../src/rooms/snapshot-store.js';

/**
 * Integration harness: a real Fastify + Socket.IO server on an ephemeral port, driven by real
 * socket.io-client instances (Section P1 "integration (spin up server in-process ...)").
 */

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    try {
      await fn?.();
    } catch {
      // best effort teardown
    }
  }
});

export async function startServer(overrides: Record<string, string> = {}) {
  const env = envSchema.parse({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    JWT_SECRET: 'integration-test-secret-0123456789abcdef',
    RATE_LIMIT_INTENTS_PER_SECOND: '200',
    RATE_LIMIT_JOINS_PER_MINUTE: '5000',
    ...overrides,
  });
  const store = new MemorySnapshotStore();
  const log = createLogger(env);
  const built = await buildApp({ env, logger: log, snapshotStore: store });
  await built.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = built.app.server.address() as AddressInfo;
  const url = `http://127.0.0.1:${addr.port}`;
  built.ctx.ready = true;

  const stop = async () => {
    await built.close();
  };

  return { ...built, url, store, env, stop };
}

export type TestClient = ClientSocket;

export async function connect(url: string): Promise<ClientSocket> {
  const socket = ioClient(url, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  cleanups.push(() => {
    socket.close();
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('connect timeout')), 5000);
    socket.once('connect', () => {
      clearTimeout(t);
      resolve();
    });
    socket.once('connect_error', (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
  return socket;
}

/** Sends an intent and resolves with the matching ack (by opId) or the next error frame. */
export function send(
  socket: ClientSocket,
  type: string,
  payload: unknown,
  opId?: string,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const id = opId ?? crypto.randomUUID();
    const timer = setTimeout(() => {
      socket.off('ack', onAck);
      socket.off('message', onMsg);
      reject(new Error(`ack timeout for ${type}`));
    }, 8000);
    function onAck(ack: Record<string, unknown>) {
      if (ack.opId !== id) return;
      clearTimeout(timer);
      socket.off('ack', onAck);
      socket.off('message', onMsg);
      resolve(ack);
    }
    function onMsg(msg: { t: string; payload: Record<string, unknown> }) {
      if (msg.t !== 'error') return;
      clearTimeout(timer);
      socket.off('ack', onAck);
      socket.off('message', onMsg);
      resolve({ ok: false, code: msg.payload.code, message: msg.payload.message });
    }
    socket.on('ack', onAck);
    socket.on('message', onMsg);
    socket.emit('message', makeEnvelope(type, payload, id));
  });
}

/** Waits for the next state.snapshot on a socket (deltas are ignored). */
export function waitForSnapshot(
  socket: ClientSocket,
  predicate: (snap: SnapshotLike) => boolean = () => true,
  timeoutMs = 8000,
): Promise<SnapshotLike> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMsg);
      reject(new Error('snapshot timeout'));
    }, timeoutMs);
    function onMsg(msg: { t: string; payload: SnapshotLike }) {
      if (msg.t !== 'state.snapshot') return;
      if (!predicate(msg.payload)) return;
      clearTimeout(timer);
      socket.off('message', onMsg);
      resolve(msg.payload);
    }
    socket.on('message', onMsg);
  });
}

/**
 * Reconstructs the room view a client holds, exactly like the real client: applies
 * `state.delta` patches on top of the last `state.snapshot`. Small changes arrive as deltas, so
 * predicates must see the merged view, not just full snapshots.
 *
 * A viewer created mid-stream simply starts from the first snapshot it sees; a delta that does not
 * chain onto the held version is treated as a gap and a fresh snapshot is requested.
 */
export class ClientView {
  current: SnapshotLike | null = null;
  private listeners = new Set<(snap: SnapshotLike) => void>();
  private readonly socket: ClientSocket;

  constructor(socket: ClientSocket) {
    this.socket = socket;
    socket.on('message', (msg: { t: string; payload: unknown }) => {
      if (msg.t === 'state.snapshot') {
        this.current = msg.payload as SnapshotLike;
        this.emit();
      } else if (msg.t === 'state.delta') {
        if (!this.current) return;
        const delta = msg.payload as {
          fromVersion: number;
          toVersion: number;
          patches: DeltaPatch[];
        };
        // Gap detection: a delta must chain from the version we hold.
        if (delta.fromVersion !== this.current.room.stateVersion) {
          this.current = null;
          this.socket.emit('message', makeEnvelope('state.requestSnapshot', {}));
          return;
        }
        try {
          this.current = applyPatches(this.current, delta.patches);
          this.emit();
        } catch {
          // A missed snapshot invalidates the view; the next snapshot rebuilds it.
          this.current = null;
        }
      }
    });
  }

  private emit() {
    if (!this.current) return;
    const snap = this.current;
    for (const l of [...this.listeners]) l(snap);
  }

  wait(predicate: (snap: SnapshotLike) => boolean, timeoutMs = 8000): Promise<SnapshotLike> {
    if (this.current && predicate(this.current)) return Promise.resolve(this.current);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error('view timeout'));
      }, timeoutMs);
      const listener = (snap: SnapshotLike) => {
        if (!predicate(snap)) return;
        clearTimeout(timer);
        this.listeners.delete(listener);
        resolve(snap);
      };
      this.listeners.add(listener);
    });
  }
}

export function viewer(socket: ClientSocket): ClientView {
  return new ClientView(socket);
}

/** Sends a raw frame with a caller-chosen opId and resolves with its ack (no error coalescing). */
export function sendAckedRaw(
  socket: ClientSocket,
  type: string,
  payload: unknown,
  opId: string,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('ack', onAck);
      reject(new Error(`raw ack timeout for ${type}`));
    }, 8000);
    function onAck(ack: Record<string, unknown>) {
      if (ack.opId !== opId) return;
      clearTimeout(timer);
      socket.off('ack', onAck);
      resolve(ack);
    }
    socket.on('ack', onAck);
    socket.emit('message', makeEnvelope(type, payload, opId));
  });
}

export type SnapshotLike = {
  room: {
    code: string;
    status: string;
    settings: { locked: boolean; facilitatorPin?: string; maxPlayers: number };
    players: { id: string; name: string; seat: number; connected: boolean }[];
    stateVersion: number;
  };
  self: { playerId: string; role: string; name: string } | null;
  serverTs: number;
};

export async function createRoom(socket: ClientSocket) {
  const ack = await send(socket, 'room.create', { hostName: 'Big Screen' });
  if (ack.ok !== true) throw new Error(`create failed: ${JSON.stringify(ack)}`);
  return {
    code: ack.roomCode as string,
    playerId: ack.playerId as string,
    token: ack.sessionToken as string,
    pin: ack.facilitatorPin as string,
  };
}

export async function joinRoom(
  socket: ClientSocket,
  code: string,
  name: string,
  extra: Record<string, unknown> = {},
) {
  const ack = await send(socket, 'room.join', { code, name, ...extra });
  return ack;
}
