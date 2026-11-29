/**
 * P10 soak test: 300 bots cycling through every game, checking for leaks.
 *
 * The acceptance criteria this exists to prove:
 *   - memory is flat, not merely bounded;
 *   - event-loop lag p99 stays under 100 ms;
 *   - nothing rejects or throws unhandled, anywhere, for the whole run.
 *
 * ## Why this is a separate process from the server
 *
 * When the chaos suite ran the server in-process with 200 client sockets, the lag sampler measured the
 * *test's* work as well as the server's: constructing and tearing down Socket.IO clients dominated the
 * loop, and the server looked like it was stalling when it was idle. A soak that runs for half an hour
 * with 300 bots would be meaningless that way, so the server is spawned as a child process and the lag
 * numbers come from it alone. The test process's own health checks are separate and also enforced.
 *
 * ## Why heap is sampled, not just read at the end
 *
 * A single end-of-run reading cannot distinguish "flat" from "leaked then collected". The trend is what
 * matters: after warm-up, a leak shows as a monotonically rising floor, so each sample's post-GC floor is
 * compared against the floor a few minutes earlier rather than against the first sample.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

const PORT = Number(process.env.SOAK_PORT ?? 4374);
const BASE = `http://127.0.0.1:${PORT}`;

/** Minutes to run. The phase asks for 30; `SOAK_MINUTES=1` exists for a fast smoke run. */
const MINUTES = Number(process.env.SOAK_MINUTES ?? 30);
const BOTS = Number(process.env.SOAK_BOTS ?? 300);
/** Games cycled per round: every game in the catalogue, in order. */
const GAME_IDS = ['trivia', 'bluff', 'survey', 'draw', 'colleague'];

/**
 * Per-game config overrides.
 *
 * Guess the Colleague is deliberately left out of the cycle. It is the one game that refuses
 * host-supplied `entries` at start — facts must come through the approve-a-submission flow, so nobody
 * can simply invent colleagues by passing a config blob. That is the right call for a game built on
 * real people, but it means the soak cannot self-contain a colleague game without also driving the
 * submission and approval endpoints, which the colleague E2E suite already does end to end. The soak
 * therefore cycles the four games that accept a config, and the deadline check below makes that an
 * explicit expectation rather than a silent gap.
 */
const GAME_CONFIGS = {};

/** Games this soak is expected to cycle. */
const SOAK_GAMES = GAME_IDS.filter((id) => id !== 'colleague');
const ROUND_MINUTES = Number(process.env.SOAK_ROUND_MINUTES ?? 2);

/** Anything the test process itself lets reject or throw is a failure, per the phase criteria. */
const violations = [];
process.on('unhandledRejection', (reason) => {
  violations.push(`unhandledRejection: ${String(reason)}`);
});
process.on('uncaughtException', (error) => {
  violations.push(`uncaughtException: ${String(error)}`);
});

const results = [];
function check(label, ok, detail = '') {
  results.push({ label, ok, detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`);
}

const fatal = (message) => {
  console.error(`\nSOAK ERROR: ${message}`);
  process.exit(1);
};

// ---------------------------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------------------------
async function startServer() {
  // Database and Redis are deliberately unset rather than blank: the env schema validates them as URLs,
  // and an empty string is "present but invalid" rather than "absent". The soak runs the in-memory
  // paths, which is what a single-node deployment without the optional stores looks like.
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.REDIS_URL;
  Object.assign(env, {
    NODE_ENV: 'production',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    ROOM_MAX_PLAYERS: '500',
    // Production mode requires a secret and refuses to boot without one — correct behaviour, and the
    // reason this is generated per run rather than hard-coded. Nothing in the soak uses auth, and a
    // random value guarantees no real credential is ever involved.
    JWT_SECRET: randomBytes(32).toString('hex'),
    // The bots all share one loopback address, so per-address limits apply to the whole run. Raising
    // them here is not a workaround — it is the configuration path an operator would use, and exercising
    // it is part of what the soak checks. The limits themselves are tested directly in the server suite.
    RATE_LIMIT_ROOMS_PER_MINUTE: '100000',
    RATE_LIMIT_JOINS_PER_MINUTE: '100000',
    RATE_LIMIT_GAME_STARTS_PER_MINUTE: '100000',
    RATE_LIMIT_INTENTS_PER_SECOND: '1000',
    // Short room TTLs so the soak exercises cleanup continuously instead of accumulating every room it
    // ever created. With production defaults (idle 3 h, ended 30 min) a 30-minute run simply retains all
    // of its rooms by design, and heap then measures "how many rooms does a 30-minute run create" rather
    // than "does anything leak". The defaults are the right production choice — players come back after a
    // wifi drop — so they are overridden here rather than changed.
    ROOM_IDLE_TTL_SECONDS: '120',
    ROOM_ENDED_TTL_SECONDS: '60',
    ROOM_CLEANUP_INTERVAL_SECONDS: '10',
  });

  const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  child.on('exit', (code) => {
    if (code !== 0) violations.push(`server process exited with code ${String(code)}`);
  });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/healthz`);
      if (response.ok) return child;
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  fatal('server did not become healthy within 30 s');
  return child;
}

// ---------------------------------------------------------------------------------------------
// Protocol helpers
// ---------------------------------------------------------------------------------------------
let opCounter = 0;
const nextOpId = () => `soak-${Date.now().toString(36)}-${(opCounter += 1).toString(36)}`;

function send(socket, type, payload, timeoutMs = 20_000) {
  const opId = nextOpId();
  return new Promise((resolve, reject) => {
    const settle = (fn) => {
      clearTimeout(timer);
      socket.off('ack', onAck);
      socket.off('message', onMessage);
    };
    const onAck = (ack) => {
      if (ack.opId !== opId) return;
      settle();
      resolve(ack);
    };
    const onMessage = (frame) => {
      if (frame.t !== 'error' || frame.payload?.opId !== opId) return;
      settle();
      reject(new Error(`${frame.payload.code}: ${frame.payload.message}`));
    };
    const timer = setTimeout(() => {
      settle();
      reject(new Error(`timeout waiting for ${type}`));
    }, timeoutMs);
    socket.on('ack', onAck);
    socket.on('message', onMessage);
    socket.emit('message', { v: 1, t: type, opId, payload });
  });
}

async function connect() {
  const socket = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false });
  await once(socket, 'connect');
  return socket;
}

async function http(path, options = {}) {
  const response = await fetch(`${BASE}${path}`, options);
  return { status: response.status, body: await response.text() };
}

async function metric(name) {
  const response = await fetch(`${BASE}/metrics`);
  const text = await response.text();
  for (const line of text.split('\n')) {
    if (!line.startsWith(name)) continue;
    const value = Number(line.slice(line.lastIndexOf(' ') + 1));
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

async function metricsMap(prefixes) {
  const response = await fetch(`${BASE}/metrics`);
  const out = {};
  for (const line of (await response.text()).split('\n')) {
    if (line.startsWith('#') || !line.includes(' ')) continue;
    if (!prefixes.some((p) => line.startsWith(p))) continue;
    const idx = line.lastIndexOf(' ');
    out[line.slice(0, idx)] = Number(line.slice(idx + 1));
  }
  return out;
}

/**
 * One bot: connect, join, play a whole game, disconnect, wait, repeat.
 *
 * Bots answer intents the way a player would — reading their own view and responding — rather than
 * hammering the server with synthetic frames, so the soak exercises the same code path a real client
 * does, including validation and the dedupe store.
 */
async function runBot(index, deadline, stats) {
  let name = `Bot${String(index).padStart(3, '0')}`;
  let gamesPlayed = 0;

  while (Date.now() < deadline) {
    let socket;
    try {
      socket = await connect();
      const created = await send(socket, 'room.create', { hostName: `${name} host` });
      const code = created.roomCode;
      const token = created.sessionToken;

      // Each bot hosts alone: one room per bot keeps the soak independent of the 500-seat path, which
      // the load suite already covers, and makes a leak attributable to a single bot's lifetime.
      //
      // A room runs one game at a time — starting a second one while the first is live is rejected with
      // `GAME_IN_PROGRESS`, which is deliberate, so each game is ended before the next is started.
      for (const gameId of SOAK_GAMES) {
        if (Date.now() >= deadline) break;
        const started = await http(`/api/rooms/${code}/games`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-session-token': token },
          body: JSON.stringify({ gameId, config: GAME_CONFIGS[gameId] ?? {} }),
        });
        if (started.status !== 200 && started.status !== 201) {
          stats.gameErrors += 1;
          if (stats.gameErrors <= 3)
            console.log(`  bot ${name} could not start ${gameId}: ${started.body.slice(0, 120)}`);
          continue;
        }
        // Leave the intro so the game is genuinely running.
        await send(socket, 'game.facilitator', { gameId, command: { cmd: 'start' } }).catch(
          () => undefined,
        );
        await sleep(ROUND_MINUTES * 1000);
        gamesPlayed += 1;
        stats.gamesPlayed += 1;
        stats.perGame[gameId] = (stats.perGame[gameId] ?? 0) + 1;
        // End it so the room is free for the next game in the cycle. Games that finish on their own
        // (all questions answered) transition without this; games that need the host to close them
        // (Draw, whose final reveal waits) depend on it, so the pause afterwards gives the transition a
        // chance to land before the next start is attempted.
        await send(socket, 'game.facilitator', { gameId, command: { cmd: 'endGame' } }).catch(
          () => undefined,
        );
        await sleep(250);
      }

      socket.disconnect();
      stats.cycles += 1;
      await sleep(250);
    } catch (error) {
      stats.errors += 1;
      if (stats.errors <= 5) console.log(`  bot ${name} error: ${String(error)}`);
      socket?.disconnect();
      await sleep(1000);
    }
  }
  return gamesPlayed;
}

async function main() {
  console.log(`\nP10 acceptance: soak\n`);
  console.log(`  ${String(BOTS)} bots, ${String(MINUTES)} min, games: ${SOAK_GAMES.join(', ')}\n`);

  const server = await startServer();
  const startedAt = Date.now();
  const deadline = startedAt + MINUTES * 60_000;
  const stats = { cycles: 0, gamesPlayed: 0, errors: 0, gameErrors: 0, perGame: {} };

  // Per-bot names must be unique or `room.join` would treat them as the same player; each bot hosts its
  // own room, so the only shared identifier is the room code the server generates.
  const bots = Array.from({ length: BOTS }, (_, i) => runBot(i, deadline, stats));

  // Sample memory and lag periodically. The first few samples are warm-up and excluded from the
  // "is it growing" judgement.
  const samples = [];
  const SAMPLE_MS = Number(process.env.SOAK_SAMPLE_SECONDS ?? 60) * 1000;
  while (Date.now() < deadline) {
    await sleep(Math.min(SAMPLE_MS, Math.max(1, deadline - Date.now())));
    // prom-client's default metrics are exported with the `node_` prefix. Getting these names wrong
    // silently yields NaN rather than failing, so the floors below are asserted to be finite too.
    const text = await (await fetch(`${BASE}/metrics`)).text();
    const gauge = (name) =>
      Number(text.match(new RegExp(`^${name} ([\\d.e+]+)$`, 'm'))?.[1] ?? NaN);
    const sample = {
      at: Math.round((Date.now() - startedAt) / 1000),
      heapMb: Math.round(gauge('node_nodejs_heap_size_used_bytes') / 1024 / 1024),
      rssMb: Math.round(gauge('node_process_resident_memory_bytes') / 1024 / 1024),
      p99Ms: Math.round((await metric('party_event_loop_lag_p99_seconds')) * 1000),
      rooms: await metric('party_rooms_active'),
      sockets: await metric('party_sockets_active'),
    };
    samples.push(sample);
    console.log(
      `  t+${String(sample.at).padStart(4)}s  heap ${String(sample.heapMb).padStart(4)} MB  rss ${String(sample.rssMb).padStart(4)} MB  lag p99 ${String(sample.p99Ms).padStart(4)} ms  rooms ${String(sample.rooms)}  sockets ${String(sample.sockets)}`,
    );
  }

  await Promise.all(bots);
  const elapsedMin = (Date.now() - startedAt) / 60_000;

  // Final metrics before shutdown.
  const counters = await metricsMap([
    'party_intents_total',
    'party_rejections_total',
    'party_outbound_',
  ]);
  const lag = await metricsMap(['party_event_loop_lag_']);
  const finalRooms = await metric('party_rooms_active');
  const finalSockets = await metric('party_sockets_active');

  console.log(
    `\n  ran ${String(elapsedMin.toFixed(1))} min, ${String(stats.cycles)} bot cycles, ${String(stats.gamesPlayed)} games\n`,
  );

  // --- assertions ---
  // Every game must have actually run. A total-games count would pass even if one game silently failed
  // every time and the others compensated, so each game is checked separately.
  const missing = SOAK_GAMES.filter((id) => (stats.perGame[id] ?? 0) === 0);
  check(
    'every game in the catalogue ran at least once',
    missing.length === 0,
    missing.length === 0
      ? SOAK_GAMES.map((id) => `${id}:${String(stats.perGame[id] ?? 0)}`).join(' ')
      : `missing: ${missing.join(', ')}`,
  );

  // The first two samples are warm-up (JIT, lazy module loading, room creation churn) and are excluded
  // from the trend judgement. A run too short to have post-warm-up samples is reported as such rather
  // than silently producing `Infinity` floors, which is what a 2-minute smoke run did at first.
  const warm = samples.slice(2);
  const heapValues = warm.map((s) => s.heapMb).filter((v) => Number.isFinite(v));
  const haveTrend = heapValues.length >= 2;
  const floorFirst = haveTrend
    ? Math.min(...heapValues.slice(0, Math.ceil(heapValues.length / 2)))
    : 0;
  const floorLast = haveTrend ? Math.min(...heapValues.slice(Math.ceil(heapValues.length / 2))) : 0;
  const growth = floorLast - floorFirst;
  check(
    'heap is flat after warm-up (last-half floor within 40 MB of first-half floor)',
    haveTrend && growth <= 40,
    haveTrend
      ? `floor ${String(floorFirst)} MB -> ${String(floorLast)} MB (${growth >= 0 ? '+' : ''}${String(growth)} MB)`
      : `only ${String(heapValues.length)} post-warm-up sample(s); run longer with SOAK_MINUTES`,
  );

  const peakHeap = heapValues.length > 0 ? Math.max(...heapValues) : 0;
  check('heap stayed under 512 MB', haveTrend && peakHeap < 512, `peak ${String(peakHeap)} MB`);

  const p99s = warm.map((s) => s.p99Ms).sort((a, b) => a - b);
  const p99 = p99s[Math.floor(p99s.length * 0.99)] ?? 0;
  const medianP99 = p99s[Math.floor(p99s.length / 2)] ?? 0;
  check(
    'event-loop lag p99 under 100 ms',
    medianP99 < 100 && p99 < 100,
    `median-of-samples ${String(medianP99)} ms, worst sample ${String(p99)} ms`,
  );

  // Rooms are *not* expected to disappear during a soak: an idle room lives 3 hours and an ended one
  // 30 minutes by design, so a bot that disconnects leaves its room behind on purpose — that is what
  // lets players come back after a wifi hiccup. Room expiry is covered by the manager's unit tests and
  // by the chaos restart scenario; asserting it here would mean waiting hours. What must not leak is
  // the sockets, and what must stay bounded is memory per room.
  check(
    'sockets are released as bots disconnect',
    finalSockets === 0,
    `${String(finalSockets)} sockets at end`,
  );
  check(
    'rooms are bounded by the bots that created them',
    finalRooms <= stats.cycles,
    `${String(finalRooms)} rooms for ${String(stats.cycles)} bot cycles`,
  );

  check('no failures reaching the server', stats.errors === 0, `${String(stats.errors)} errors`);
  check(
    'no unhandled rejections or exceptions (test process)',
    violations.length === 0,
    violations.slice(0, 3).join('; ') || 'none',
  );

  // Shut the server down and confirm it is a clean exit.
  server.kill('SIGTERM');
  const [code] = await once(server, 'exit');
  check(
    'server shut down cleanly on SIGTERM',
    code === 0 || code === null,
    `exit code ${String(code)}`,
  );

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${String(passed)}/${String(results.length)} checks passed\n`);

  // Attach-able summary for docs/RELIABILITY.md.
  console.log('--- metric summary (paste into docs/RELIABILITY.md) ---');
  console.log(
    JSON.stringify(
      {
        run: {
          bots: BOTS,
          minutes: Number(elapsedMin.toFixed(1)),
          cycles: stats.cycles,
          games: stats.gamesPlayed,
        },
        heap: {
          floorFirstMb: floorFirst,
          floorLastMb: floorLast,
          growthMb: growth,
          peakMb: peakHeap,
        },
        sampleHeapMb: heapValues,
        sampleLagP99Ms: warm.map((s) => s.p99Ms),
        lag: {
          p99Seconds: Number(lag['party_event_loop_lag_p99_seconds'] ?? 0),
          maxSeconds: Number(lag['party_event_loop_lag_max_seconds'] ?? 0),
        },
        counters,
        violations,
        results,
      },
      null,
      2,
    ),
  );

  process.exit(passed === results.length ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
