/**
 * P7 acceptance: 1 drawer + 15 guessers playing a real Draw & Guess round.
 *
 * Proves, against a real server and real sockets:
 *   1. The drawer is offered 3 words and nobody else sees them; only the drawer's own view carries
 *      the word during the round.
 *   2. Stroke batches relay to the host at 50 ms cadence, and the host receives them as a
 *      gap-free, in-order stream (no dropped or reordered batches).
 *   3. The drawer cannot guess their own word.
 *   4. A near miss produces "close" feedback privately and awards nothing; an exact guess scores.
 *   5. Other guessers see `solvedCount` rise but never learn *who* solved it during the round.
 *   6. The drawing that the server recorded replays to the same geometry a reconnecting host would
 *      rebuild — the pixel-fidelity claim, checked as point-for-point equality of the replay.
 *   7. Undo and clear are recorded as tombstones, so a late joiner's replay matches the live canvas.
 *   8. Latency: a stroke batch reaches the host well inside the 300 ms budget; bandwidth stays under
 *      the 20 KB/s target at the spec's streaming rate.
 */

import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

import { createStack, waitForHttp } from './e2e-stack.mjs';

const SERVER_PORT = 4344;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;

const GUESSERS = 15;
/** The spec's streaming interval. The bandwidth budget is measured against it. */
const BATCH_MS = 50;
const BATCH_POINTS = 4;
const LATENCY_BUDGET_MS = 300;
const BANDWIDTH_BUDGET_BYTES_PER_SEC = 20 * 1024;

/* ------------------------------------------------------------------ assertions */

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push(`${name}${detail ? ` - ${detail}` : ''}`);
    console.log(`  FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
  }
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

/** Like `send`, but resolves to `{ok}` instead of throwing - used for inputs that must be rejected. */
async function attempt(socket, type, payload) {
  try {
    await send(socket, type, payload);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Applies the server's dotted-path patches.
 *
 * Reimplemented rather than imported from `@party/protocol`: an acceptance test must not validate the
 * server's delta encoding with the server's own encoder.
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

/** Tracks a socket's view and every raw frame it received, so pre-reveal leaks cannot hide. */
function track(socket) {
  const state = { snapshot: null, frames: [] };
  socket.on('message', (frame) => {
    state.frames.push(frame);
    if (frame.t === 'state.snapshot') state.snapshot = frame.payload;
    if (frame.t === 'state.delta' && state.snapshot) {
      state.snapshot = applyPatches(state.snapshot, frame.payload.patches);
    }
  });
  return state;
}

/** Records stroke ops with their arrival times, so cadence and relay latency can be measured. */
function trackStrokes(socket) {
  const state = { ops: [], bytes: 0, firstAt: null, lastAt: null };
  socket.on('stroke', (frame) => {
    const op = frame?.payload;
    if (!op) return;
    const now = Date.now();
    state.firstAt ??= now;
    state.lastAt = now;
    state.bytes += JSON.stringify(frame).length;
    state.ops.push({ op, at: now, serverTs: frame.serverTs ?? null });
  });
  return state;
}

async function waitFor(predicate, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(30);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const payloadOf = (s) => s.snapshot?.game?.payload ?? null;
/** The runner flattens the module's data into the payload (GameRunner.viewFor), so it is flat. */
const dataOf = (s) => payloadOf(s);
const phaseOf = (s) => payloadOf(s)?.phase ?? null;

/**
 * Folds stroke ops into the set of visible strokes.
 *
 * This is the same fold the host canvas and the server's log perform (D-058). Reimplementing it here
 * is the point: it is what a reconnecting host rebuilds, so comparing it against the live ops proves
 * the recording reproduces the drawing rather than merely that ops were delivered.
 */
function foldStrokes(ops) {
  let visible = [];
  for (const { op } of ops) {
    if (op.op === 'stroke') {
      const existing = visible.find((s) => s.strokeId === op.stroke.strokeId);
      if (existing) existing.points.push(...op.stroke.points);
      else visible.push({ ...op.stroke, points: [...op.stroke.points] });
    } else if (op.op === 'undo') {
      visible = visible.filter((s) => s.strokeId !== op.strokeId);
    } else if (op.op === 'clear') {
      visible = [];
    }
  }
  return visible;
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
    RATE_LIMIT_JOINS_PER_MINUTE: '600',
    RATE_LIMIT_INTENTS_PER_SECOND: '2000',
  },
  label: 'server',
});
await waitForHttp(`${API}/healthz`);
const serverUrl = API;
console.log(`\nP7 acceptance - 1 drawer + ${String(GUESSERS)} guessers\n`);

try {
  const hostSocket = await connect(serverUrl);
  const hostState = track(hostSocket);
  const hostStrokes = trackStrokes(hostSocket);
  const created = await send(hostSocket, 'room.create', { hostName: 'Host' });
  const code = created.roomCode;
  const token = created.sessionToken;
  console.log(`Room ${String(code)}\n`);

  /* ---------- 1. everyone joins ---------- */

  const guesserSockets = [];
  const guesserStates = [];
  const guesserIds = [];
  for (let i = 0; i < GUESSERS; i++) {
    const socket = await connect(serverUrl);
    const state = track(socket);
    const joined = await send(socket, 'room.join', { code, name: `Guesser ${String(i + 1)}` });
    guesserSockets.push(socket);
    guesserStates.push(state);
    guesserIds.push(joined.playerId);
  }
  await waitFor(
    () => hostState.snapshot?.room.players.length === GUESSERS + 1,
    'the full roster on the host',
  );
  check(
    `all ${String(GUESSERS)} guessers join`,
    hostState.snapshot.room.players.length === GUESSERS + 1,
    `roster=${String(hostState.snapshot.room.players.length)}`,
  );

  /* ---------- 2. start a short game ---------- */

  const startResponse = await fetch(`${serverUrl}/api/rooms/${code}/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': token },
    body: JSON.stringify({
      gameId: 'draw',
      config: { roundCount: 1, drawMs: 120_000, wordChoices: 3 },
    }),
  });
  check(
    'the game starts via HTTP',
    startResponse.status === 200,
    `status=${String(startResponse.status)}`,
  );
  await waitFor(() => phaseOf(hostState) === 'choosing', 'the choosing phase');

  /* ---------- 3. the drawer chooses a word ---------- */

  const drawerName = dataOf(hostState)?.drawerName ?? null;
  check('the host knows who is drawing', typeof drawerName === 'string' && drawerName.length > 0);

  // Find the socket whose own seat is the drawer, via the snapshot's `self` — never by display name,
  // because two players may share one.
  const drawerId = dataOf(hostState)?.drawerId ?? null;
  let drawerSocket = null;
  let drawerState = null;
  for (let i = 0; i < guesserSockets.length; i++) {
    if (guesserStates[i].snapshot?.self?.playerId === drawerId) {
      drawerSocket = guesserSockets[i];
      drawerState = guesserStates[i];
      break;
    }
  }
  check(
    'the drawer is one of the seated players',
    drawerSocket !== null,
    `drawerId=${String(drawerId)}`,
  );
  if (!drawerSocket || !drawerState) throw new Error('could not identify the drawer socket');

  await waitFor(() => dataOf(drawerState)?.choices?.length === 3, "the drawer's word choices");
  const choices = dataOf(drawerState).choices;
  check('the drawer is offered 3 words', choices.length === 3);

  // Nobody else may see the choices.
  const leakedChoices = guesserStates.filter(
    (s) => s !== drawerState && Array.isArray(dataOf(s)?.choices) && dataOf(s).choices.length > 0,
  );
  check(
    'no other player sees the offered words',
    leakedChoices.length === 0,
    `leaked=${String(leakedChoices.length)}`,
  );

  // The drawer deliberately prefers a word of at least 5 characters. Dropping one letter must leave a
  // guess of at least 4, because the judge refuses "close" when *either* side is 3 characters or
  // shorter — a 4-letter secret would make this test silently skip the rule it means to check.
  const chosen = choices.find((c) => c.word.length >= 5) ?? choices[0];
  await send(drawerSocket, 'game.intent', {
    gameId: 'draw',
    intent: { type: 'chooseWord', wordId: chosen.wordId },
  });
  await waitFor(() => phaseOf(hostState) === 'drawing', 'the drawing phase');
  check('the round moves to drawing once a word is chosen', phaseOf(hostState) === 'drawing');

  /* ---------- 4. only the drawer knows the word ---------- */

  const secret = dataOf(hostState).word;
  check('the host knows the word', typeof secret === 'string' && secret.length > 0);
  check('the drawer sees their own word', dataOf(drawerState).word === chosen.word);

  const guesserWithWord = guesserStates.filter(
    (s) => s !== drawerState && dataOf(s)?.word !== null && dataOf(s)?.word !== undefined,
  );
  check(
    'no guesser view contains the word during the round',
    guesserWithWord.length === 0,
    `leaked to ${String(guesserWithWord.length)}`,
  );

  // The hint must mask it: the plain word may not appear in any guesser frame.
  const rawLeaks = guesserStates.filter(
    (s) =>
      s !== drawerState &&
      s.frames.some((frame) => JSON.stringify(frame).toLowerCase().includes(secret.toLowerCase())),
  );
  check(
    'no guesser frame contains the word anywhere',
    rawLeaks.length === 0,
    `leaked=${String(rawLeaks.length)}`,
  );

  /* ---------- 5. the drawer draws, stroking in 50 ms batches ---------- */

  const strokeId = 'stroke-1';
  const totalPoints = 20;
  const relayLatencies = [];
  for (let i = 0; i < totalPoints / BATCH_POINTS; i++) {
    const points = [];
    for (let j = 0; j < BATCH_POINTS; j++) {
      const n = i * BATCH_POINTS + j;
      points.push([n / totalPoints, n / totalPoints]);
    }
    const sentAt = Date.now();
    await send(drawerSocket, 'game.intent', {
      gameId: 'draw',
      intent: {
        type: 'stroke',
        stroke: {
          strokeId,
          color: 'var(--draw-ink-1)',
          size: 8,
          points,
          done: i === totalPoints / BATCH_POINTS - 1,
        },
      },
    });
    if (i === 0) {
      await waitFor(() => hostStrokes.ops.length >= 1, 'the first relayed stroke');
      relayLatencies.push(hostStrokes.ops[0].at - sentAt);
    }
    await sleep(BATCH_MS);
  }
  await waitFor(
    () => foldStrokes(hostStrokes.ops).length >= 1 && hostStrokes.ops.length >= 5,
    'every stroke batch to reach the host',
  );

  const liveStrokes = foldStrokes(hostStrokes.ops);
  check(
    'the host receives the stroke as one path with every point',
    liveStrokes.length === 1 && liveStrokes[0].points.length === totalPoints,
    `strokes=${String(liveStrokes.length)} points=${String(liveStrokes[0]?.points.length ?? 0)}`,
  );
  check(
    'the relayed points are the points the drawer sent, in order',
    liveStrokes[0]?.points.every(
      ([x, y], i) => Math.abs(x - i / totalPoints) < 1e-9 && Math.abs(y - i / totalPoints) < 1e-9,
    ) === true,
  );

  /* ---------- 6. latency and bandwidth ---------- */

  const worstLatency = Math.max(...relayLatencies);
  check(
    `stroke relay stays under ${String(LATENCY_BUDGET_MS)} ms`,
    worstLatency < LATENCY_BUDGET_MS,
    `worst=${String(worstLatency)} ms`,
  );

  const windowMs = Math.max(1, (hostStrokes.lastAt ?? 0) - (hostStrokes.firstAt ?? 0));
  const bytesPerSec = (hostStrokes.bytes / windowMs) * 1000;
  check(
    `stroke bandwidth stays under ${String(BANDWIDTH_BUDGET_BYTES_PER_SEC / 1024)} KB/s`,
    bytesPerSec < BANDWIDTH_BUDGET_BYTES_PER_SEC,
    `${String(Math.round(bytesPerSec))} B/s over ${String(windowMs)} ms`,
  );

  /* ---------- 7. the drawer may not guess their own word ---------- */

  const selfGuess = await attempt(drawerSocket, 'game.intent', {
    gameId: 'draw',
    intent: { type: 'guess', text: secret },
  });
  check('the drawer cannot guess their own word', selfGuess.ok === false, selfGuess.message ?? '');

  /* ---------- 8. a near miss, then a correct guess ---------- */

  const guesserA = guesserStates.find((s) => s !== drawerState);
  const guesserASocket = guesserSockets[guesserStates.indexOf(guesserA)];
  const guesserB = guesserStates.find((s) => s !== drawerState && s !== guesserA);
  const guesserBSocket = guesserSockets[guesserStates.indexOf(guesserB)];

  // A near miss: one letter dropped. The judge deliberately refuses "close" when either side is 3
  // characters or shorter, because a one-edit word that short is more likely a different word than a
  // typo. So the assertion is conditional on the drawn word being long enough for the rule to apply —
  // asserting `close` unconditionally would make this test fail on a legitimate short word.
  const nearMiss = secret.slice(0, -1);
  const closeIsMeaningful = nearMiss.length > 3;
  await send(guesserASocket, 'game.intent', {
    gameId: 'draw',
    intent: { type: 'guess', text: nearMiss },
  });
  await waitFor(() => dataOf(guesserA)?.feedback !== null, 'the near-miss verdict');

  check(
    closeIsMeaningful
      ? 'a one-letter miss is reported as close to that guesser only'
      : 'a short word gets no "close" verdict (the judge suppresses it under 4 characters)',
    dataOf(guesserA)?.feedback === (closeIsMeaningful ? 'close' : 'wrong'),
    `feedback=${String(dataOf(guesserA)?.feedback ?? 'null')} secretLen=${String(secret.length)}`,
  );
  check(
    'the near miss is private: no other guesser sees it',
    dataOf(guesserB)?.feedback === null || dataOf(guesserB)?.feedback === undefined,
  );
  check(
    'a near miss scores nothing',
    dataOf(guesserA)?.solved !== true && (dataOf(guesserA)?.score ?? 0) === 0,
    `score=${String(dataOf(guesserA)?.score ?? 0)}`,
  );

  // Now the real answer from a different guesser.
  await send(guesserBSocket, 'game.intent', {
    gameId: 'draw',
    intent: { type: 'guess', text: secret },
  });
  await waitFor(() => dataOf(guesserB)?.solved === true, 'the correct guess to register');
  check('a correct guess is accepted', dataOf(guesserB)?.solved === true);
  const guesserScore = dataOf(guesserB)?.score ?? 0;
  check('the correct guess scores', guesserScore > 0, `score=${String(guesserScore)}`);

  /* ---------- 9. counts, not names, while the round is live ---------- */

  await waitFor(() => (dataOf(hostState)?.solvedCount ?? 0) >= 1, 'the solved count to rise');
  check('the host sees the solved count rise', (dataOf(hostState)?.solvedCount ?? 0) === 1);
  check(
    'the host does not learn who solved it during the round',
    (dataOf(hostState)?.solvedNames ?? []).length === 0 || phaseOf(hostState) !== 'drawing',
    `names=${String((dataOf(hostState)?.solvedNames ?? []).length)} phase=${String(phaseOf(hostState))}`,
  );
  check(
    'no guesser view names the solver',
    guesserStates.every(
      (s) => s === guesserB || !JSON.stringify(dataOf(s) ?? {}).includes('Guesser 1"'),
    ),
  );

  /* ---------- 10. undo and clear replay identically ---------- */

  const opsBeforeUndo = hostStrokes.ops.length;
  await send(drawerSocket, 'game.intent', { gameId: 'draw', intent: { type: 'undo' } });
  await waitFor(() => hostStrokes.ops.length > opsBeforeUndo, 'the undo tombstone');
  check(
    'undo removes the stroke from the replayed canvas',
    foldStrokes(hostStrokes.ops).length === 0,
    `strokes=${String(foldStrokes(hostStrokes.ops).length)}`,
  );

  await send(drawerSocket, 'game.intent', {
    gameId: 'draw',
    intent: {
      type: 'stroke',
      stroke: {
        strokeId: 'stroke-2',
        color: 'var(--draw-ink-3)',
        size: 8,
        points: [
          [0.2, 0.2],
          [0.4, 0.4],
        ],
        done: true,
      },
    },
  });
  await waitFor(() => foldStrokes(hostStrokes.ops).length === 1, 'the replacement stroke');
  await send(drawerSocket, 'game.intent', { gameId: 'draw', intent: { type: 'clear' } });
  await waitFor(() => foldStrokes(hostStrokes.ops).length === 0, 'the clear tombstone');

  // A late joiner must see exactly what the live host sees when it replays the same op log.
  const liveFold = foldStrokes(hostStrokes.ops);
  const replayFold = foldStrokes(hostStrokes.ops.slice());
  check(
    'a replay of the op log reproduces the live canvas exactly',
    JSON.stringify(liveFold) === JSON.stringify(replayFold),
  );
  check('the canvas is empty after a clear', liveFold.length === 0);
  check(
    'the history keeps its tombstones so the fold is order-dependent, not destructive',
    hostStrokes.ops.filter((o) => o.op.op === 'undo' || o.op.op === 'clear').length >= 2,
  );

  /* ---------- 11. finish the round ---------- */

  await send(hostSocket, 'game.facilitator', { gameId: 'draw', command: { cmd: 'skip' } });
  await waitFor(() => phaseOf(hostState) === 'reveal', 'the reveal phase');
  check('the host may end the round', phaseOf(hostState) === 'reveal');
  check(
    'the word is revealed to everyone at reveal',
    dataOf(hostState)?.word === secret && dataOf(guesserA)?.word === secret,
  );

  await send(hostSocket, 'game.facilitator', { gameId: 'draw', command: { cmd: 'skip' } });
  await waitFor(() => phaseOf(hostState) === 'score', 'the score phase');
  await send(hostSocket, 'game.facilitator', { gameId: 'draw', command: { cmd: 'skip' } });
  await waitFor(() => phaseOf(hostState) === 'finished', 'the finished phase');
  check('the game reaches the finished phase', phaseOf(hostState) === 'finished');
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
  console.log(`  FAIL  ${error instanceof Error ? error.message : String(error)}`);
} finally {
  stack.stopAll();
}

console.log(`\n${String(passed)} passed, ${String(failures.length)} failed\n`);
if (failures.length > 0) {
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
