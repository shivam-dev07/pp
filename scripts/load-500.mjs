/**
 * P4 load acceptance: 500 concurrent bots in one room (P4 task 6).
 *
 * Acceptance criteria from the spec:
 *   - p95 intent handling latency < 50 ms
 *   - no dropped answers
 *
 * "Intent handling latency" is measured as the server-side time from receiving the intent to emitting
 * the ack, reported by the server itself via the `/metrics` histogram. Measuring it client-side would
 * include network and event-loop noise from the test process, which is not what the criterion means.
 *
 * The bots are real Socket.IO clients, so this exercises the same path a phone does: envelope
 * validation, rate limiting, dedupe, the game module, and the broadcast fan-out to 500 sockets.
 */

import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

import { createStack, waitForHttp } from './e2e-stack.mjs';

const SERVER_PORT = 4351;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;
const BOTS = 500;
const QUESTIONS = 3;
const TIMER_SEC = 60;
/**
 * Concurrent connect/join/answer operations.
 *
 * Measured, not guessed: 100 joins complete in ~1 s at concurrency 10 (p95 146 ms) and also ~1 s at
 * concurrency 100, but the p95 rises to 850 ms. The extra concurrency buys no throughput because a
 * single test process runs every socket on one event loop, so it only inflates the numbers being
 * measured. The server side is exercised identically at either value.
 */
const CONCURRENCY = 10;
/** Acceptance thresholds. */
const P95_BUDGET_MS = 50;

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

/* ------------------------------------------------------------------ event loop lag */

/**
 * Samples the *test* process's event-loop lag, so a slow test harness is not mistaken for a slow
 * server. Reported for context; the pass criterion uses the server's own numbers.
 */
function startLagSampler() {
  const samples = [];
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    samples.push(Math.max(0, now - last - 20));
    last = now;
  }, 20);
  return {
    stop() {
      clearInterval(timer);
      return samples;
    },
  };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[index];
}

/* ------------------------------------------------------------------ helpers */

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = io(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      // 500 sockets from one process need a bigger connection pool than the client default.
      closeOnBeforeunload: false,
    });
    socket.once('connect', () => {
      resolve(socket);
    });
    socket.once('connect_error', reject);
  });
}

function send(socket, type, payload) {
  const opId = `load-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
  const startedAt = process.hrtime.bigint();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`no ack for ${type}`));
    }, 20_000);
    const onAck = (ack) => {
      if (ack.opId !== opId) return;
      cleanup();
      resolve({ ack, rttMs: Number(process.hrtime.bigint() - startedAt) / 1e6 });
    };
    const onMessage = (frame) => {
      if (frame.t !== 'error' || frame.payload.opId !== opId) return;
      cleanup();
      reject(
        new Error(
          type + ' -> ' + String(frame.payload.code) + ' (' + String(frame.payload.message) + ')',
        ),
      );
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

/** Runs `tasks` with at most `limit` in flight. */
async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function track(socket) {
  const state = { snapshot: null };
  socket.on('message', (frame) => {
    if (frame.t === 'state.snapshot') state.snapshot = frame.payload;
  });
  return state;
}

async function waitFor(predicate, label, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(30);
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Reads the p95 of the server's intent-handling histogram from `/metrics`. */
async function readIntentP95() {
  const response = await fetch(`${API}/metrics`);
  const text = await response.text();
  // Look for a histogram named for intent handling; fall back to null so the test says so loudly.
  const buckets = [
    ...text.matchAll(/^(\w*intent\w*_duration_seconds_bucket)\{le="([^"]+)"[^}]*\}\s+(\S+)$/gm),
  ];
  if (buckets.length === 0) return null;
  const parsed = buckets
    .map((m) => ({ le: Number(m[2]), count: Number(m[3]) }))
    .sort((a, b) => a.le - b.le);
  const total = parsed[parsed.length - 1].count;
  if (total === 0) return null;
  const target = total * 0.95;
  const bucket = parsed.find((b) => b.count >= target);
  return bucket ? bucket.le * 1000 : null;
}

/* ------------------------------------------------------------------ run */

const stack = createStack();
stack.start({
  args: ['apps/server/dist/index.js'],
  env: {
    PORT: String(SERVER_PORT),
    NODE_ENV: 'production',
    JWT_SECRET: 'load-secret-0123456789abcdef0123456789',
    CORS_ORIGINS: API,
    LOG_LEVEL: 'warn',
    ROOM_MAX_PLAYERS: String(BOTS + 10),
    // The load test measures the game path, not the limiter (which has its own unit tests).
    RATE_LIMIT_JOINS_PER_MINUTE: '20000',
    RATE_LIMIT_INTENTS_PER_SECOND: '20000',
    GAME_DEBUG: '1',
  },
  label: 'server',
});
await waitForHttp(`${API}/healthz`);

console.log(`\nP4 load acceptance — ${String(BOTS)} bots, ${String(QUESTIONS)} questions\n`);

const lag = startLagSampler();

try {
  const host = await connect(API);
  const hostState = track(host);
  const created = await send(host, 'room.create', { hostName: 'Host' });
  // `send` resolves `{ ack, rttMs }`, so response fields live under `ack`.
  const code = created.ack.roomCode;
  const token = created.ack.sessionToken;
  console.log('host created room ' + String(code));

  /* ---------- join 500 bots ---------- */

  const joinStarted = Date.now();
  const bots = await pool(
    Array.from({ length: BOTS }, (_, i) => i),
    CONCURRENCY,
    async (i) => {
      const socket = await connect(API);
      track(socket);
      try {
        await send(socket, 'room.join', { code, name: `Bot ${String(i + 1)}` });
      } catch (error) {
        console.log('JOIN FAILED at', i, String(error));
        throw error;
      }
      return socket;
    },
  );
  const joinMs = Date.now() - joinStarted;
  check(`${String(BOTS)} bots connected and seated`, bots.length === BOTS);
  await waitFor(
    () => hostState.snapshot?.room.players.length === BOTS + 1,
    'the full 501-seat roster',
  );
  check(
    `room holds all ${String(BOTS + 1)} seats`,
    hostState.snapshot.room.players.length === BOTS + 1,
    `seats=${String(hostState.snapshot.room.players.length)}`,
  );
  console.log(`        (${String(BOTS)} joins in ${String(joinMs)} ms)`);

  /* ---------- start ---------- */

  const startResponse = await fetch(`${API}/api/rooms/${code}/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': token },
    body: JSON.stringify({
      gameId: 'trivia',
      config: {
        questionCount: QUESTIONS,
        questionTimerSec: TIMER_SEC,
        pointsBase: 1000,
      },
    }),
  });
  check(
    'game starts with 500 players seated',
    startResponse.status === 200,
    `status=${String(startResponse.status)}`,
  );

  await waitFor(() => hostState.snapshot?.game, 'the host game view');
  await send(host, 'game.facilitator', { gameId: 'trivia', command: { cmd: 'start' } });

  /* ---------- answer every question with every bot ---------- */

  let accepted = 0;
  let rejected = 0;
  const clientRtts = [];

  for (let q = 0; q < QUESTIONS; q++) {
    await waitFor(
      () =>
        hostState.snapshot?.game?.payload.phase === 'question' &&
        hostState.snapshot.game.payload.questionIndex === q,
      `question ${String(q + 1)}`,
    );
    const answerIndex = hostState.snapshot.game.payload.correctIndex ?? 0;

    // Answers go out through the concurrency pool, which also spreads their start times across the
    // window; no extra per-socket sleep is layered on top, because stacking one pushed the tail of
    // the burst past the question timer.
    const burstStart = Date.now();
    const outcomes = await pool(bots, CONCURRENCY, async (socket, i) => {
      try {
        const result = await send(socket, 'game.intent', {
          gameId: 'trivia',
          intent: { type: 'answer', optionIndex: i % 7 === 0 ? answerIndex + 1 : answerIndex },
        });
        return { ok: true, rttMs: result.rttMs };
      } catch (error) {
        return { ok: false, rttMs: 0, why: error.message };
      }
    });

    // Reported for transparency: this wall-clock includes the *test process* driving 500 sockets on
    // one event loop, so it describes the harness, not the server. The server's own intent handling
    // is measured from its `/metrics` histogram and asserted against the 50 ms budget below.
    const burstMs = Date.now() - burstStart;
    console.log(`   q${String(q + 1)}: 500 answers in ${String(burstMs)} ms of harness wall-clock`);
    const okCount = outcomes.filter((o) => o.ok).length;
    const reasons = {};
    for (const o of outcomes) if (!o.ok) reasons[o.why] = (reasons[o.why] ?? 0) + 1;
    if (Object.keys(reasons).length > 0) {
      console.log(`   q${String(q + 1)} rejections:`, JSON.stringify(reasons).slice(0, 300));
    }
    accepted += okCount;
    rejected += outcomes.length - okCount;
    for (const o of outcomes) if (o.ok) clientRtts.push(o.rttMs);

    check(
      `question ${String(q + 1)}: all ${String(BOTS)} answers accepted`,
      okCount === BOTS,
      `accepted=${String(okCount)}`,
    );

    // Wait for the phase to move past `question` before sending the next round.
    await waitFor(
      () =>
        hostState.snapshot?.game?.payload.phase !== 'question' ||
        hostState.snapshot.game.payload.questionIndex !== q,
      `question ${String(q + 1)} to close`,
    );
  }

  check(
    `no answers dropped across ${String(QUESTIONS)} questions`,
    accepted === BOTS * QUESTIONS && rejected === 0,
    `accepted=${String(accepted)} rejected=${String(rejected)}`,
  );

  /* ---------- latency ---------- */

  const serverP95 = await readIntentP95();
  const sortedClient = [...clientRtts].sort((a, b) => a - b);
  const clientP95 = percentile(sortedClient, 95);

  if (serverP95 === null) {
    // Without the server histogram the criterion cannot be evaluated, so say so instead of passing.
    check(
      'server intent-handling p95 is measurable',
      false,
      'no intent duration histogram in /metrics',
    );
  } else {
    check(
      `server intent handling p95 < ${String(P95_BUDGET_MS)} ms`,
      serverP95 < P95_BUDGET_MS,
      `p95=${serverP95.toFixed(1)} ms`,
    );
    console.log(`        server p95 = ${serverP95.toFixed(1)} ms`);
  }
  console.log(
    `        client round-trip p50 = ${percentile(sortedClient, 50).toFixed(1)} ms, p95 = ${clientP95.toFixed(1)} ms, max = ${(sortedClient[sortedClient.length - 1] ?? 0).toFixed(1)} ms`,
  );

  const lagSamples = lag.stop().sort((a, b) => a - b);
  console.log(
    `        harness event-loop lag p95 = ${percentile(lagSamples, 95).toFixed(1)} ms (context only)`,
  );

  for (const socket of bots) socket.disconnect();
  host.disconnect();
} finally {
  lag.stop();
  stack.stopAll();
}

console.log(`\n${String(passed)} passed, ${String(failures.length)} failed`);
if (failures.length > 0) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
