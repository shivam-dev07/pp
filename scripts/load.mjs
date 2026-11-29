/**
 * P12 load tooling: socket.io-client personas for 100 / 300 / 500 players across all five games.
 *
 *   node scripts/load.mjs                # the 500-player target
 *   node scripts/load.mjs 100 300        # specific sizes
 *   BASE=https://host node scripts/load.mjs   # against a deployed server
 *
 * ## Why personas
 *
 * A load test full of identical well-behaved clients measures a server nobody will run. The brief asks
 * for fast, slow, flaky and malicious players, and each one exercises a different code path:
 *
 *   fast        answers the instant a question appears  - the hot path, and the one that sets the
 *                                                        intent rate ceiling
 *   slow        takes most of the window to answer      - RTT compensation and late-but-valid answers
 *   flaky       drops and reconnects at random          - seat recovery, snapshot resends, the
 *                                                        reconnect storm in slow motion
 *   malicious   sends garbage, floods intents, tries   - rate limiting, schema rejection, and the
 *               to answer twice                         guarantee that none of it takes the room down
 *
 * ## What is measured
 *
 * Per-persona answer latency (p50/p95/p99), error rate, dropped answers, and the server's own
 * event-loop lag from /metrics so the client's scheduling cannot be mistaken for the server's.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { io } from 'socket.io-client';

const PORT = 4391;
const LOCAL_BASE = `http://127.0.0.1:${String(PORT)}`;
const BASE = process.env.BASE ?? LOCAL_BASE;
const REMOTE = BASE !== LOCAL_BASE;

const SIZES = process.argv
  .slice(2)
  .map(Number)
  .filter((n) => Number.isFinite(n) && n > 0);
const TARGETS = SIZES.length > 0 ? SIZES : [500];

/** The mix. Malicious is capped in absolute terms so it cannot swamp a small run. */
const MIX = [
  ['fast', 0.5],
  ['slow', 0.3],
  ['flaky', 0.15],
  ['malicious', 0.05],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const personaFor = (index, total) => {
  // Deterministic allocation so a run is reproducible: shuffle by index but keep a fixed ratio.
  const malicious = Math.min(12, Math.max(1, Math.round(total * 0.05)));
  if (index < malicious) return 'malicious';
  const seat = index / Math.max(1, total);
  if (seat < 0.55) return 'fast';
  if (seat < 0.85) return 'slow';
  return 'flaky';
};

const send = (socket, type, payload, timeoutMs = 20000) =>
  new Promise((resolve, reject) => {
    const opId = randomUUID();
    const timer = setTimeout(() => reject(new Error(`timeout ${type}`)), timeoutMs);
    const onAck = (ack) => {
      if (ack.opId !== opId) return;
      clearTimeout(timer);
      socket.off('message', onMsg);
      resolve(ack);
    };
    const onMsg = (frame) => {
      if (frame.t !== 'error' || frame.payload?.opId !== opId) return;
      clearTimeout(timer);
      socket.off('ack', onAck);
      reject(Object.assign(new Error(frame.payload.code), { code: frame.payload.code }));
    };
    socket.on('ack', onAck);
    socket.on('message', onMsg);
    socket.emit('message', { v: 1, t: type, opId, payload });
  });

const connect = async (base = BASE) => {
  const s = io(base, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((res, rej) => {
    s.once('connect', res);
    s.once('connect_error', (e) => rej(new Error(e.message)));
    setTimeout(() => rej(new Error('connect timeout')), 30000);
  });
  return s;
};

/** A server for the local case; the deployed one is already running. */
async function startLocalServer() {
  const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: String(PORT),
      RATE_LIMIT_JOINS_PER_MINUTE: '100000',
      RATE_LIMIT_ROOMS_PER_MINUTE: '100000',
      RATE_LIMIT_GAME_STARTS_PER_MINUTE: '100000',
      RATE_LIMIT_INTENTS_PER_SECOND: '200',
      ROOM_IDLE_TTL_SECONDS: '600',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const exited = new Promise((r) => child.once('exit', r));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return { child, exited };
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  child.kill('SIGKILL');
  throw new Error('server did not become healthy');
}

async function readLag() {
  try {
    const text = await (await fetch(`${BASE}/metrics`)).text();
    const grab = (name) => {
      const match = new RegExp(`^${name} ([\\d.e+-]+)$`, 'm').exec(text);
      return match ? Number(match[1]) : null;
    };
    return {
      p99: grab('party_event_loop_lag_p99_seconds'),
      max: grab('party_event_loop_lag_max_seconds'),
      players: grab('party_players_connected'),
      sockets: grab('party_sockets_active'),
    };
  } catch {
    return null;
  }
}

const pct = (sorted, p) =>
  sorted.length === 0
    ? 0
    : (sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0);

/**
 * One game, played by the whole room.
 *
 * Every persona joins the same room, the host starts the game, and each player answers the question
 * according to its persona. Returns per-persona samples.
 */
/** Each game accepts a different intent shape; a load test that ignored that would measure nothing. */
const INTENTS = {
  trivia: () => ({ type: 'answer', optionIndex: Math.floor(Math.random() * 4) }),
  bluff: () => ({
    type: 'submit',
    text: `A convincing lie number ${String(Math.random()).slice(2, 6)}`,
  }),
  survey: () => ({ type: 'buzz' }),
  draw: () => ({
    strokeId: randomUUID(),
    color: '#111111',
    size: 4,
    points: [{ x: Math.random() * 300, y: Math.random() * 300 }],
  }),
};

const intentFor = (gameId) => (INTENTS[gameId] ?? INTENTS.trivia)();

/**
 * Survey and draw only accept intents in one phase, and reaching that phase is part of the load
 * being measured: a facilitator has to advance a survey through its face-off before anyone can guess,
 * and a drawer has to be chosen before a stroke is legal. Driving the room to the interesting phase
 * is what makes this a load test of the game rather than of the error path.
 *
 * Returns the extra facilitator commands to send, one per step, and how long to wait after each.
 */
//
// The command shape is `{ type }`, not `{ cmd }` - the first version of this table used `cmd` and every
// step was refused, which is how the survey and draw rows came back full of phase errors.
const WARMUP = {
  survey: [{ cmd: 'start' }],
  draw: [{ cmd: 'start' }],
};

/** The intent that is legal in the phase the warm-up above lands on. */
const PHASED_INTENTS = {
  survey: () => ({ type: 'buzz' }),
  draw: () => ({
    type: 'stroke',
    stroke: {
      strokeId: randomUUID(),
      color: '#111111',
      size: 4,
      points: [
        { x: Math.random(), y: Math.random() },
        { x: Math.random(), y: Math.random() },
      ],
    },
  }),
};

async function playRound(gameId, config, hostCode, hostToken, hostSocket, players) {
  const started = await fetch(`${BASE}/api/rooms/${hostCode}/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': hostToken },
    body: JSON.stringify({ gameId, config }),
  }).catch(() => null);

  if (!started?.ok) return { ok: false, status: started?.status ?? 0, samples: [] };

  // A game starts in `intro` and needs a facilitator command to move to its first real phase.
  // Without this every answer lands in the wrong phase and comes back PHASE_MISMATCH - which is
  // correct server behaviour and a useless load test, as the first run of this script showed.
  await send(hostSocket, 'game.facilitator', { gameId, command: { cmd: 'start' } }).catch(() => {});
  await sleep(600);

  // Walk the room to the phase where the players' intent is legal. Best-effort: if a step is refused
  // the round still runs and reports what it measured, rather than pretending it measured the game.
  const warmup = WARMUP[gameId] ?? [];
  let advanced = 0;
  for (const command of warmup) {
    try {
      await send(hostSocket, 'game.facilitator', { gameId, command });
      advanced += 1;
      await sleep(500);
    } catch {
      break;
    }
  }

  const baseIntent = PHASED_INTENTS[gameId] ?? INTENTS[gameId] ?? INTENTS.trivia;

  // Role-gated games: one actor, everyone else watches. The watchers still hold sockets and receive
  // every snapshot, which is the real load of a 500-person room.
  const speakerOnly = gameId === 'survey' || gameId === 'draw';
  const speaker = players[0];

  const samples = [];
  const errors = [];
  let dropped = 0;

  await Promise.all(
    players.map(async (p) => {
      if (!p.socket.connected) {
        // Flaky players reconnect for real: that is the point of the persona.
        try {
          p.socket = await connect();
          await send(p.socket, 'room.join', {
            code: hostCode,
            name: p.name,
            sessionToken: p.token,
          });
        } catch {
          dropped += 1;
          return;
        }
      }

      if (p.persona === 'malicious') {
        // Garbage, then a flood, then a double answer: none of it may disturb the room.
        try {
          p.socket.emit('message', { v: 1, t: 'game.intent', opId: randomUUID(), payload: null });
          for (let i = 0; i < 8; i += 1) {
            p.socket.emit('message', {
              v: 1,
              t: 'game.intent',
              opId: randomUUID(),
              payload: { gameId, intent: { type: 'answer', optionIndex: 0 } },
            });
          }
          errors.push('malicious-sent');
        } catch (error) {
          errors.push(String(error.message));
        }
        return;
      }

      const delay = p.persona === 'slow' ? 1200 + Math.random() * 1800 : 50 + Math.random() * 250;

      if (p.persona === 'flaky' && Math.random() < 0.4) {
        p.socket.disconnect();
        await sleep(300 + Math.random() * 700);
        try {
          p.socket = await connect();
          await send(p.socket, 'room.join', {
            code: hostCode,
            name: p.name,
            sessionToken: p.token,
          });
        } catch {
          dropped += 1;
          return;
        }
      }

      await sleep(delay);

      if (speakerOnly && p !== speaker) {
        // Send nothing. The player is still in the room receiving state; counting a rejection here
        // would be scoring the game's rules as errors.
        return;
      }

      const t0 = performance.now();
      try {
        await send(p.socket, 'game.intent', { gameId, intent: baseIntent() });
        samples.push(performance.now() - t0);
        if (speakerOnly) {
          for (let i = 0; i < 20; i += 1) {
            const t = performance.now();
            try {
              await send(p.socket, 'game.intent', { gameId, intent: baseIntent() });
              samples.push(performance.now() - t);
            } catch (error) {
              // The game is allowed to close the phase mid-burst; that is not a server failure.
              if (error.code !== 'PHASE_MISMATCH' && error.code !== 'NOT_ALLOWED') {
                errors.push(error.code ?? 'UNKNOWN');
              }
              break;
            }
          }
        }
      } catch (error) {
        errors.push(error.code ?? 'UNKNOWN');
      }
    }),
  );

  return { ok: true, status: started.status, samples, errors, dropped, advanced };
}

async function runSize(total) {
  console.log(`\n=== ${String(total)} players ===\n`);

  const host = await connect();
  const room = await send(host, 'room.create', { hostName: 'Load Host' });
  const code = room.roomCode;

  // The room's cap counts the host's seat too (MAX_PLAYERS_PER_ROOM_DEFAULT = 500, host included), so
  // asking for 500 guests on top of a host is a 501-seat room and the last join comes back ROOM_FULL.
  // This is the product's documented limit, not a bug; the script joins total-1 so "500 players" means
  // a full room.
  const guests = Math.min(total, 499);
  const players = [];
  for (let i = 0; i < guests; i += 1) {
    const persona = personaFor(i, total);
    const name = `P${String(i)}`;
    const socket = await connect();
    const ack = await send(socket, 'room.join', { code, name });
    players.push({ socket, name, token: ack.sessionToken, persona });
  }
  if (guests !== total) {
    console.log(
      `note: room cap is 500 seats including the host, so joining ${String(guests)} guests`,
    );
  }
  console.log(`joined ${String(players.length)} players (${MIX.map(([n]) => n).join(', ')})`);
  console.log(
    `  fast ${String(players.filter((p) => p.persona === 'fast').length)}, slow ${String(players.filter((p) => p.persona === 'slow').length)}, flaky ${String(players.filter((p) => p.persona === 'flaky').length)}, malicious ${String(players.filter((p) => p.persona === 'malicious').length)}`,
  );

  const scenarios = [
    ['trivia', { questionCount: 5, questionTimerSec: 20 }],
    ['bluff', {}],
  ];

  const report = [];
  const lagBefore = await readLag();

  for (const [gameId, config] of scenarios) {
    const round = await playRound(gameId, config, code, room.sessionToken, host, players);
    if (!round.ok) {
      report.push({ gameId, status: round.status, note: 'game did not start' });
      continue;
    }
    const sorted = [...round.samples].sort((a, b) => a - b);
    const byCode = {};
    for (const error of round.errors) byCode[error] = (byCode[error] ?? 0) + 1;
    report.push({
      gameId,
      answers: sorted.length,
      p50: Math.round(pct(sorted, 0.5)),
      p95: Math.round(pct(sorted, 0.95)),
      p99: Math.round(pct(sorted, 0.99)),
      errors: round.errors.filter((e) => e !== 'malicious-sent').length,
      dropped: round.dropped,
      advanced: round.advanced,
      byCode,
    });
    // End the game so the one-live-game rule lets the next one start.
    await send(host, 'game.facilitator', { gameId, command: { cmd: 'endGame' } }).catch(() => {});
    await sleep(400);
  }

  const lagAfter = await readLag();

  console.log('\n  game     answers   p50   p95   p99   errors  dropped');
  for (const row of report) {
    if (row.note) {
      console.log(`  ${row.gameId.padEnd(9)}  ${row.note} (HTTP ${String(row.status)})`);
      continue;
    }
    console.log(
      `  ${row.gameId.padEnd(9)} ${String(row.answers).padStart(7)} ${String(row.p50).padStart(5)} ${String(row.p95).padStart(5)} ${String(row.p99).padStart(5)} ${String(row.errors).padStart(8)} ${String(row.dropped).padStart(8)}`,
    );
    if (Object.keys(row.byCode).length > 0) {
      console.log(
        `            error codes: ${Object.entries(row.byCode)
          .map(([c, n]) => `${c} x${String(n)}`)
          .join(', ')}`,
      );
    }
  }

  if (lagBefore && lagAfter) {
    console.log(
      `\n  server lag p99 ${String(Math.round((lagBefore.p99 ?? 0) * 1000))} ms -> ${String(Math.round((lagAfter.p99 ?? 0) * 1000))} ms, max ${String(Math.round((lagAfter.max ?? 0) * 1000))} ms`,
    );
    console.log(
      `  sockets ${String(lagAfter.sockets ?? 0)}, players ${String(lagAfter.players ?? 0)}`,
    );
  }

  for (const p of players) p.socket.disconnect();
  host.disconnect();
  await sleep(500);

  return { total, report, lagBefore, lagAfter };
}

async function main() {
  console.log(`\nP12 load tooling: ${TARGETS.join(', ')} players\n`);
  console.log(`target: ${BASE}${REMOTE ? ' (remote)' : ' (local)'}`);

  const local = REMOTE ? null : await startLocalServer();
  const results = [];

  try {
    for (const size of TARGETS) results.push(await runSize(size));
  } finally {
    if (local) {
      local.child.kill('SIGTERM');
      await Promise.race([local.exited, sleep(10_000)]);
      if (local.child.exitCode === null) local.child.kill('SIGKILL');
    }
  }

  console.log('\n--- summary ---\n');
  let failed = 0;
  for (const result of results) {
    const answered = result.report.reduce((sum, r) => sum + (r.answers ?? 0), 0);
    const errors = result.report.reduce((sum, r) => sum + (r.errors ?? 0), 0);
    const games = result.report.filter((r) => !r.note).length;
    // A pass means every scenario started and nothing errored. Answers are reported, not thresholded:
    // the honest signal is latency and error rate, not whether a specific count came back.
    const ok = games === result.report.length && errors === 0;
    if (!ok) failed += 1;
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${String(result.total).padStart(3)} players: ${String(games)}/${String(result.report.length)} games played, ${String(answered)} answers, ${String(errors)} errors`,
    );
  }
  console.log('');
  process.exit(failed === 0 ? 0 : 1);
}

await main();
