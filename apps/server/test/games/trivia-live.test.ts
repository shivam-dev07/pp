import { io, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.js';
import { envSchema } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';

/**
 * End-to-end over a real HTTP server and real Socket.IO clients (P4).
 *
 * The point is the wiring: HTTP start → session → gateway intents → per-role projections. The game
 * rules themselves live in the game-engine suite, so this test asserts the integration only.
 */

let closeFn: (() => Promise<void>) | null = null;
const sockets: Socket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  if (closeFn) await closeFn();
  closeFn = null;
});

async function startApp(): Promise<{ base: string }> {
  const env = envSchema.parse({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    JWT_SECRET: 'integration-secret-0123456789abcdef',
    CORS_ORIGINS: 'http://localhost',
    ROOM_IDLE_TTL_SECONDS: '60',
  });
  const built = await buildApp({ env, logger: createLogger(env), startTimers: false });
  closeFn = built.close;
  await built.app.listen({ port: 0, host: '127.0.0.1' });
  const address = built.app.server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  return { base: `http://127.0.0.1:${String(address.port)}` };
}

async function connect(base: string): Promise<Socket> {
  const socket = io(base, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return socket;
}

type Frame = { t: string; payload: Record<string, unknown> };
type IntentResult = {
  ok: boolean;
  data?: Record<string, unknown>;
  code?: string;
  message?: string;
};

/**
 * Sends an intent and resolves with either the `ack` event or the `error` frame carrying the same
 * `opId`. Both are separate Socket.IO events rather than callbacks — the gateway deliberately routes
 * every frame through `message` so validation, rate limiting and metrics cannot be bypassed.
 */
function intent(
  socket: Socket,
  type: string,
  payload: Record<string, unknown>,
): Promise<IntentResult> {
  const opId = `op-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`no ack/error for ${type}`));
    }, 4000);
    const onAck = (ack: Record<string, unknown>) => {
      if (ack.opId !== opId) return;
      cleanup();
      resolve({ ok: true, data: ack });
    };
    const onMessage = (frame: Frame) => {
      if (frame.t !== 'error' || frame.payload.opId !== opId) return;
      cleanup();
      resolve({
        ok: false,
        code: frame.payload.code as string,
        message: frame.payload.message as string,
      });
    };
    function cleanup() {
      clearTimeout(timer);
      socket.off('ack', onAck);
      socket.off('message', onMessage);
    }
    socket.on('ack', onAck);
    socket.on('message', onMessage);
    socket.emit('message', { v: 1, t: type, opId, payload });
  });
}

/** Waits for a snapshot that satisfies `predicate`. */
function waitForSnapshot(
  socket: Socket,
  predicate: (snap: Record<string, unknown>) => boolean,
  label: string,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error(`timed out waiting for snapshot: ${label}`));
    }, 8000);
    const onMessage = (frame: Frame) => {
      if (frame.t !== 'state.snapshot' || !predicate(frame.payload)) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(frame.payload);
    };
    socket.on('message', onMessage);
  });
}

type Pass = { token: string; playerId: string };

async function seat(socket: Socket, payload: Record<string, unknown>): Promise<Pass> {
  const ack = await intent(socket, 'room.join', payload);
  expect(ack.ok, JSON.stringify(ack)).toBe(true);
  return {
    token: ack.data?.sessionToken as string,
    playerId: ack.data?.playerId as string,
  };
}

type StartedRoom = { code: string; token: string };

async function createRoom(socket: Socket): Promise<StartedRoom> {
  const ack = await intent(socket, 'room.create', { hostName: 'Host' });
  expect(ack.ok, JSON.stringify(ack)).toBe(true);
  return {
    code: ack.data?.roomCode as string,
    token: ack.data?.sessionToken as string,
  };
}

function startGame(
  base: string,
  code: string,
  token: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${base}/api/rooms/${code}/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': token },
    body: JSON.stringify(body),
  });
}

describe('playing trivia over the wire', () => {
  it('starts a game over HTTP and projects a different view to each role', async () => {
    const { base } = await startApp();
    const hostSocket = await connect(base);
    const room = await createRoom(hostSocket);

    const playerSocket = await connect(base);
    await seat(playerSocket, { code: room.code, name: 'Ada' });

    const hostSnap = waitForSnapshot(hostSocket, (s) => Boolean(s.game), 'host game view');
    const playerSnap = waitForSnapshot(playerSocket, (s) => Boolean(s.game), 'player game view');

    const started = await startGame(base, room.code, room.token, {
      gameId: 'trivia',
      config: { questionCount: 1, questionTimerSec: 5 },
    });
    expect(started.status).toBe(200);

    const host = (await hostSnap).game as { view: string; payload: Record<string, unknown> };
    const player = (await playerSnap).game as { view: string; payload: Record<string, unknown> };
    expect(host.view).toBe('host');
    expect(player.view).toBe('player');
    // The host sees the aggregate; the player sees their own selection.
    expect(host.payload).toHaveProperty('answered');
    expect(player.payload).toHaveProperty('selectedIndex');
    // Neither view exposes the answer before the question is locked.
    expect(host.payload.correctIndex).toBeNull();
    expect(player.payload.correctIndex).toBeNull();
  }, 20_000);

  it('rejects a game intent when no game is running, correlated to the intent', async () => {
    const { base } = await startApp();
    const socket = await connect(base);
    await createRoom(socket);

    const result = await intent(socket, 'game.intent', {
      gameId: 'trivia',
      intent: { type: 'answer', optionIndex: 0 },
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('NOT_ALLOWED');
    expect(result.message).toBe('No game is running.');
  }, 15_000);

  it('a late answer is a phase problem, not a permission problem', async () => {
    const { base } = await startApp();
    const hostSocket = await connect(base);
    const room = await createRoom(hostSocket);

    const playerSocket = await connect(base);
    await seat(playerSocket, { code: room.code, name: 'Ada' });

    await startGame(base, room.code, room.token, {
      gameId: 'trivia',
      config: { questionCount: 1, questionTimerSec: 5 },
    });

    // The game is still in `intro`, so no answer is legal yet. Before the mapping this surfaced as
    // NOT_ALLOWED, which reads as an auth failure and sent a real diagnosis hunt down the wrong path.
    const result = await intent(playerSocket, 'game.intent', {
      gameId: 'trivia',
      intent: { type: 'answer', optionIndex: 0 },
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('PHASE_MISMATCH');
    expect(result.message).toBe('Answers are closed.');
  }, 20_000);

  it('players cannot start a game (host seat only)', async () => {
    const { base } = await startApp();
    const hostSocket = await connect(base);
    const room = await createRoom(hostSocket);

    const playerSocket = await connect(base);
    const pass = await seat(playerSocket, { code: room.code, name: 'Ada' });

    const attempt = await startGame(base, room.code, pass.token, { gameId: 'trivia' });
    expect(attempt.status).toBe(403);
  }, 15_000);

  it('starting a game without a session token is unauthorised', async () => {
    const { base } = await startApp();
    const hostSocket = await connect(base);
    const room = await createRoom(hostSocket);

    const response = await fetch(`${base}/api/rooms/${room.code}/games`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: 'trivia' }),
    });
    expect(response.status).toBe(401);
  }, 15_000);

  it('a token from another room cannot start this room’s game', async () => {
    const { base } = await startApp();
    const a = await connect(base);
    const roomA = await createRoom(a);
    const b = await connect(base);
    const roomB = await createRoom(b);

    const crossRoom = await startGame(base, roomA.code, roomB.token, { gameId: 'trivia' });
    expect(crossRoom.status).toBe(403);
  }, 15_000);

  it('rejects an unknown game id at the HTTP boundary', async () => {
    const { base } = await startApp();
    const hostSocket = await connect(base);
    const room = await createRoom(hostSocket);

    const response = await startGame(base, room.code, room.token, { gameId: 'karaoke' });
    expect(response.status).toBe(400);
  }, 15_000);
});
