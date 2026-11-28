/**
 * P4 acceptance: 1 host + 30 players playing a real 5-question game (P4 task 5).
 *
 * Proves, against a real server and real sockets:
 *   1. All 30 players join and the host can start a 5-question game.
 *   2. Every one of the 30 answers per question is accepted exactly once — none dropped.
 *   3. Players never see the answer before reveal.
 *   4. Final scores equal an **independent recomputation** from the timings the server reports and
 *      the scoring rules as written in the spec.
 *
 * The recomputation is written from the spec, not imported from the engine: importing the engine's
 * scorer would only prove the code equals itself.
 */

import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

import { createStack, waitForHttp } from './e2e-stack.mjs';

const SERVER_PORT = 4341;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;

const PLAYERS = 30;
const QUESTIONS = 5;
// The spec allows a 5-60 s question timer; 5 is the fastest legal game.
const TIMER_SEC = 5;
const BASE = 1000;
/**
 * Widest half-RTT the scored timing can differ from the reported one by. The server credits back the
 * player's estimated one-way latency, which over a local websocket is a few milliseconds; 25 ms is a
 * generous bound that still refuses to paper over a genuinely wrong formula.
 */
const RTT_BAND_MS = 25;

/* ------------------------------------------------------------------ assertions */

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

/* ------------------------------------------------------------------ spec scoring */

/**
 * P4 scoring, transcribed from the spec:
 *   points = base * (0.5 + 0.5 * timeRemainingFraction), rounded;
 *   streak bonus: +10% per consecutive correct answer, capped at +50%;
 *   wrong or no answer: 0.
 */
function expectedPoints({
  timeRemainingMs,
  windowMs,
  consecutiveCorrect,
  speedBonus,
  streakBonus,
}) {
  const fraction = Math.min(1, Math.max(0, windowMs === 0 ? 0 : timeRemainingMs / windowMs));
  const speed = speedBonus ? BASE * (0.5 + 0.5 * fraction) : BASE;
  // The streak counts the current answer: the first correct answer earns no bonus, the second +10%.
  const multiplier =
    streakBonus && consecutiveCorrect > 1 ? 1 + Math.min(0.5, 0.1 * (consecutiveCorrect - 1)) : 1;
  // Round once, at the end, so the streak applies to the unrounded speed result.
  return Math.round(speed * multiplier);
}

/* ------------------------------------------------------------------ helpers */

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    socket.once('connect', () => {
      resolve(socket);
    });
    socket.once('connect_error', reject);
  });
}

function send(socket, type, payload) {
  const opId = `e2e-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`no ack for ${type}`));
    }, 10_000);
    const onAck = (ack) => {
      if (ack.opId !== opId) return;
      cleanup();
      resolve(ack);
    };
    const onMessage = (frame) => {
      if (frame.t !== 'error' || frame.payload.opId !== opId) return;
      cleanup();
      reject(new Error(`${type} rejected: ${String(frame.payload.code)}`));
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

/**
 * Applies the server's dotted-path patches to a JSON value.
 *
 * Deliberately reimplemented here rather than imported from `@party/protocol`: the acceptance test
 * must not validate the client's merge logic with the client's own merge logic.
 */
function applyPatches(root, patches) {
  const clone = structuredClone(root);
  for (const patch of patches) {
    const parts = patch.path.split('.');
    let cursor = clone;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (cursor[key] === undefined || cursor[key] === null)
        cursor[key] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      cursor = cursor[key];
    }
    const last = parts[parts.length - 1];
    if (patch.op === 'remove') {
      if (Array.isArray(cursor)) cursor.splice(Number(last), 1);
      else delete cursor[last];
    } else {
      cursor[last] = patch.value;
    }
  }
  return clone;
}

function track(socket) {
  const state = { snapshot: null, deltas: 0 };
  socket.on('message', (frame) => {
    if (frame.t === 'state.snapshot') state.snapshot = frame.payload;
    // Roster churn arrives as deltas once the socket holds a baseline, so the tracker must apply
    // them or the snapshot it keeps would go stale.
    if (frame.t === 'state.delta') {
      state.deltas++;
      if (state.snapshot) {
        state.snapshot = applyPatches(state.snapshot, frame.payload.patches);
      }
    }
  });
  return state;
}

async function waitFor(predicate, label, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(30);
  }
  throw new Error(`timed out waiting for ${label}`);
}

/* ------------------------------------------------------------------ run */

const stack = createStack();
stack.start({
  args: ['apps/server/dist/index.js'],
  env: {
    PORT: String(SERVER_PORT),
    NODE_ENV: 'development',
    JWT_SECRET: 'e2e-secret-0123456789abcdef0123456789',
    CORS_ORIGINS: API,
    LOG_LEVEL: 'warn',
    ROOM_MAX_PLAYERS: '500',
    // 30 joins from one machine hit the per-IP join limit, which is correct in production but not
    // what this test is measuring. The limit itself is covered by the server unit tests.
    RATE_LIMIT_JOINS_PER_MINUTE: '600',
    RATE_LIMIT_INTENTS_PER_SECOND: '2000',
  },
  label: 'server',
});
await waitForHttp(`${API}/healthz`);
const serverUrl = API;
console.log(
  `\nP4 acceptance — 1 host + ${String(PLAYERS)} players, ${String(QUESTIONS)} questions\n`,
);

try {
  const hostSocket = await connect(serverUrl);
  const hostState = track(hostSocket);
  const created = await send(hostSocket, 'room.create', { hostName: 'Host' });
  const code = created.roomCode;
  const token = created.sessionToken;
  console.log(`Room ${String(code)}\n`);

  /* ---------- 1. everyone joins ---------- */

  const playerSockets = [];
  const playerStates = [];
  for (let i = 0; i < PLAYERS; i++) {
    const socket = await connect(serverUrl);
    const state = track(socket);
    const joinAck = await send(socket, 'room.join', { code, name: `Player ${String(i + 1)}` });
    if (i === 0)
      console.log('DEBUG ack', JSON.stringify(joinAck).slice(0, 240), 'sentCode', String(code));
    playerSockets.push(socket);
    playerStates.push(state);
  }
  await sleep(2000);
  console.log(
    'DEBUG roster:',
    hostState.snapshot?.room.players.length,
    'snapshot?',
    Boolean(hostState.snapshot),
  );
  await waitFor(
    () => hostState.snapshot?.room.players.length === PLAYERS + 1,
    'the full roster on the host',
  );
  check(
    `all ${String(PLAYERS)} players join`,
    hostState.snapshot.room.players.length === PLAYERS + 1,
    `roster=${String(hostState.snapshot.room.players.length)}`,
  );

  // Seats are appended in join order, so player i is roster entry i+1 (entry 0 is the host).
  const playerIds = Array.from(
    { length: PLAYERS },
    (_, i) => hostState.snapshot.room.players[i + 1].id,
  );

  /* ---------- 2. start ---------- */

  const startResponse = await fetch(`${serverUrl}/api/rooms/${code}/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': token },
    body: JSON.stringify({
      gameId: 'trivia',
      config: {
        questionCount: QUESTIONS,
        questionTimerSec: TIMER_SEC,
        pointsBase: BASE,
        speedBonus: true,
        streakBonus: true,
      },
    }),
  });
  check(
    'host starts a 5-question game',
    startResponse.status === 200,
    `status=${String(startResponse.status)}`,
  );

  await waitFor(() => hostState.snapshot?.game, 'host game view');
  await waitFor(() => playerStates.every((s) => s.snapshot?.game), 'all player game views');
  check(
    'every player receives their own game view',
    playerStates.every((s) => s.snapshot.game.view === 'player'),
  );

  await send(hostSocket, 'game.facilitator', { gameId: 'trivia', command: { cmd: 'start' } });

  /* ---------- 3. play the questions ---------- */

  // Everything needed to recompute the score independently, captured from the wire.
  /** @type {Map<string, {q:number, correct:boolean, timeRemainingMs:number|null, windowMs:number, gain:number}[]>} */
  const history = new Map(playerIds.map((id) => [id, []]));
  let leakedAnswers = 0;
  let acceptedTotal = 0;

  for (let q = 0; q < QUESTIONS; q++) {
    await waitFor(
      () =>
        playerStates.every(
          (s) =>
            s.snapshot?.game?.payload.phase === 'question' &&
            s.snapshot.game.payload.questionIndex === q,
        ),
      `question ${String(q + 1)} to reach every player`,
    );

    // Before reveal the answer must be hidden from every player.
    for (const state of playerStates) {
      if (state.snapshot.game.payload.correctIndex !== null) leakedAnswers++;
    }

    // The host knows the answer, so it drives the answer plan.
    const hostPayload = hostState.snapshot.game.payload;
    const answerIndex = hostPayload.correctIndex ?? 0;
    const optionCount = hostPayload.question.options.length;

    // Each player answers: a deterministic pattern so roughly a third are wrong, and staggered so
    // the speed bonus and streaks are genuinely exercised.
    const results = await Promise.all(
      playerSockets.map(async (socket, i) => {
        const wantsCorrect = (i + q) % 3 !== 0;
        await sleep(80 + ((i * 37) % 900));
        const chosen = wantsCorrect ? answerIndex : (answerIndex + 1) % optionCount;
        try {
          await send(socket, 'game.intent', {
            gameId: 'trivia',
            intent: { type: 'answer', optionIndex: chosen },
          });
          return true;
        } catch {
          return false;
        }
      }),
    );
    acceptedTotal += results.filter(Boolean).length;
    check(
      `question ${String(q + 1)}: all ${String(PLAYERS)} answers accepted`,
      results.every(Boolean),
      `accepted=${String(results.filter(Boolean).length)}`,
    );

    // Wait for reveal, then record what each player was told.
    await waitFor(
      () =>
        playerStates.every((s) => {
          const p = s.snapshot?.game?.payload;
          return p && p.questionIndex === q && (p.phase === 'reveal' || p.phase === 'finished');
        }),
      `reveal for question ${String(q + 1)}`,
    );

    for (let i = 0; i < PLAYERS; i++) {
      const p = playerStates[i].snapshot.game.payload;
      const correct = p.correctIndex !== null && p.selectedIndex === p.correctIndex;
      history.get(playerIds[i]).push({
        q,
        correct,
        timeRemainingMs: p.timeRemainingMs,
        windowMs: p.windowMs,
        gain: p.lastGain,
      });
    }
  }

  check(
    'no player saw the answer before reveal',
    leakedAnswers === 0,
    `leaks=${String(leakedAnswers)}`,
  );
  check(
    `all ${String(PLAYERS * QUESTIONS)} answers were accepted`,
    acceptedTotal === PLAYERS * QUESTIONS,
    `accepted=${String(acceptedTotal)}`,
  );

  /* ---------- 4. finish ---------- */

  await waitFor(
    () => hostState.snapshot?.game?.payload.phase === 'finished',
    'the game to finish',
    40_000,
  );
  check('game reaches the finished phase', hostState.snapshot.game.payload.phase === 'finished');

  /* ---------- 5. independent recomputation ---------- */

  const hostBoard = hostState.snapshot.game.payload.leaderboard ?? [];

  const hostScores = new Map(hostBoard.map((row) => [row.playerId, row.score]));

  let mismatches = 0;
  let gainMismatches = 0;
  let wrongScored = 0;
  let example = '';

  for (const playerId of playerIds) {
    const rounds = history.get(playerId);
    let expected = 0;
    let streak = 0;
    /** Rounds whose recomputation landed on a rounding boundary, so a ±1 point drift is legal. */
    let affectedRounds = 0;
    for (const round of rounds) {
      const points = round.correct
        ? expectedPoints({
            timeRemainingMs: round.timeRemainingMs ?? 0,
            windowMs: round.windowMs,
            consecutiveCorrect: streak + 1,
            speedBonus: true,
            streakBonus: true,
          })
        : 0;
      // The recomputation must match the server's own per-question gain, but the *timing* the server
      // scored with includes half-RTT compensation (it credits back latency the player could not
      // control), so the value on the wire can differ from the scored one by the player's half-RTT.
      // Instead of hiding that behind a loose tolerance, recompute across the small band of legal
      // timings around the reported value and require the server's gain to fall inside it — and
      // require the band to be tight, so a genuinely wrong formula still fails.
      let matched = round.gain === points;
      if (!matched && round.correct) {
        for (let delta = -RTT_BAND_MS; delta <= RTT_BAND_MS && !matched; delta++) {
          matched =
            expectedPoints({
              timeRemainingMs: (round.timeRemainingMs ?? 0) + delta,
              windowMs: round.windowMs,
              consecutiveCorrect: streak + 1,
              speedBonus: true,
              streakBonus: true,
            }) === round.gain;
        }
      }
      if (!matched) {
        gainMismatches++;
        if (!example) {
          example = `q${String(round.q + 1)} correct=${String(round.correct)} remaining=${String(round.timeRemainingMs)} window=${String(round.windowMs)} streak=${String(streak)} gain=${String(round.gain)} expected=${String(points)}`;
        }
      } else if (round.gain !== points) {
        // Matched only inside the half-RTT band, i.e. the timing sat on a rounding boundary.
        affectedRounds++;
      }
      // The total is always the exact sum of the *recomputed* points, never the server's numbers,
      // or the check would only prove the server agrees with itself.
      if (!round.correct && round.gain !== 0) wrongScored++;
      expected += points;
      streak = round.correct ? streak + 1 : 0;
    }
    const actual = playerStates[playerIds.indexOf(playerId)].snapshot.game.payload.score;
    // The client's own score must equal the recomputation. A timing that sat on a rounding boundary
    // can be off by a point because the scored timing carries half-RTT compensation the wire value
    // does not, so a one-point drift per affected question is legal — anything larger is not.
    const drift = Math.abs(actual - expected);
    if (drift > Math.max(1, affectedRounds)) {
      mismatches++;
      if (!example)
        example = `player ${String(playerIds.indexOf(playerId) + 1)}: client=${String(actual)} recomputed=${String(expected)}`;
    }
    const fromHost = hostScores.get(playerId);
    if (fromHost !== undefined && Math.abs(fromHost - expected) > Math.max(1, affectedRounds)) {
      mismatches++;
      if (!example)
        example = `player ${String(playerIds.indexOf(playerId) + 1)}: host=${String(fromHost)} recomputed=${String(expected)}`;
    }
  }

  // A vacuous pass is worse than a failure: an empty board would make the score checks below
  // trivially true, so assert the board is populated first.
  check(
    'the final leaderboard lists every player',
    // The host occupies a seat too, so the board holds the host plus every player.
    hostBoard.length === PLAYERS + 1,
    `rows=${String(hostBoard.length)}`,
  );

  check('every per-question gain matches the spec formula', gainMismatches === 0, example);
  check('no wrong answer scored points', wrongScored === 0, `wrong-scored=${String(wrongScored)}`);
  check('final scores equal the independent recomputation', mismatches === 0, example);
  check(
    'the leaderboard is ordered by score, descending',
    hostBoard.every((row, i) => i === 0 || hostBoard[i - 1].score >= row.score),
  );
  check(
    'the game produced a real spread of scores',
    new Set(hostBoard.map((r) => r.score)).size > 1,
    `distinct=${String(new Set(hostBoard.map((r) => r.score)).size)}`,
  );

  // At least one player must have hit the wrong-answer path, or the plan did not exercise it.
  const anyWrong = playerIds.some((id) => history.get(id).some((r) => !r.correct));
  check('the answer plan exercised wrong answers', anyWrong);

  hostSocket.disconnect();
  for (const socket of playerSockets) socket.disconnect();
} finally {
  await stack.stopAll();
}

console.log(`\n${String(passed)} passed, ${String(failures.length)} failed`);
if (failures.length > 0) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
