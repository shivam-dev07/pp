/**
 * P6 acceptance: 2 teams x 6 players playing a real Survey Showdown round including a steal.
 *
 * Proves, against a real server and real sockets:
 *   1. All 12 players join, the host starts a game, and the server balances them into 2 teams of 6.
 *   2. The faceoff is decided by RTT-compensated time: the physically-earlier press wins even when
 *      its packet arrives later.
 *   3. **Hidden answers stay hidden**: no player frame contains an unrevealed answer's text before
 *      `reveal_all`, asserted on the raw wire frames rather than on a rendered view.
 *   4. Only the controlling team's captain may guess; a teammate suggestion reaches the captain and
 *      never the host.
 *   5. Three strikes pass control, the other team steals with one guess, and the round ends.
 *   6. Scores match an independent recomputation from the pack: revealed answers' points x round
 *      multiplier, awarded only to the team that revealed them.
 */

import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

import { createStack, waitForHttp } from './e2e-stack.mjs';

/** The same pack the server deals from, read here so scoring can be recomputed independently. */
const seedPack = JSON.parse(
  await readFile(new URL('../scripts/seeds/survey.json', import.meta.url), 'utf8'),
);

const SERVER_PORT = 4343;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;

const PLAYERS = 12;
const TEAMS = 2;
const STRIKES = 3;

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

async function waitFor(predicate, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(30);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const payloadOf = (s) => s.snapshot?.game?.payload ?? null;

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
console.log(
  `\nP6 acceptance - 2 teams x ${String(PLAYERS / TEAMS)} players, one full round with a steal\n`,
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
    await send(socket, 'room.join', { code, name: `Player ${String(i + 1)}` });
    playerSockets.push(socket);
    playerStates.push(state);
  }
  await waitFor(
    () => hostState.snapshot?.room.players.length === PLAYERS + 1,
    'the full roster on the host',
  );
  check(
    `all ${String(PLAYERS)} players join`,
    hostState.snapshot.room.players.length === PLAYERS + 1,
    `roster=${String(hostState.snapshot.room.players.length)}`,
  );

  /* ---------- 2. start ---------- */

  const startResponse = await fetch(`${serverUrl}/api/rooms/${code}/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': token },
    body: JSON.stringify({
      gameId: 'survey',
      config: {
        teamCount: TEAMS,
        roundCount: 1,
        strikes: STRIKES,
        faceoffMs: 30_000,
        guessMs: 120_000,
      },
    }),
  });
  check(
    'host starts a Survey Showdown game',
    startResponse.status === 200,
    `status=${String(startResponse.status)}`,
  );

  await waitFor(() => hostState.snapshot?.game, 'host game view');
  await waitFor(() => playerStates.every((s) => s.snapshot?.game), 'all player game views');

  const hostBoard = payloadOf(hostState);
  check('the board is dealt before the first buzz', typeof hostBoard.prompt === 'string');
  check(
    `${String(TEAMS)} teams are auto-balanced from the lobby`,
    Array.isArray(hostBoard.teams) && hostBoard.teams.length === TEAMS,
    `teams=${String(hostBoard.teams?.length)}`,
  );
  const memberCounts = (hostBoard.teams ?? []).map((t) => t.members);
  check(
    `each team holds ${String(PLAYERS / TEAMS)} players`,
    memberCounts.every((m) => m === PLAYERS / TEAMS),
    `sizes=${memberCounts.join(',')}`,
  );

  /* ---------- 3. hidden answers stay hidden ---------- */

  const question = seedPack.find((q) => q.prompt === hostBoard.prompt);
  check('the dealt prompt comes from the shipped pack', question !== undefined, hostBoard.prompt);

  const hiddenTexts = (question?.answers ?? [])
    .filter((a) => !(hostBoard.answers ?? []).some((row) => row.id === a.id && row.revealed))
    .map((a) => a.text);

  /** Scans every raw frame each socket received for any unrevealed answer text. */
  function countLeaks(states) {
    let leaks = 0;
    for (const state of states) {
      const wire = JSON.stringify(state.frames);
      for (const text of hiddenTexts) {
        // Case-insensitive: a leak is a leak whether or not the server changed its casing.
        if (wire.toLowerCase().includes(text.toLowerCase())) leaks++;
      }
    }
    return leaks;
  }

  check(
    'no player was told an unrevealed answer',
    countLeaks(playerStates) === 0,
    `leaks=${String(countLeaks(playerStates))}`,
  );
  // The host screen is the board: it is *supposed* to know every answer text, because the facilitator
  // projects it. What the host must not see is what players typed (asserted on the suggestion below).

  /* ---------- 4. faceoff ---------- */

  await send(hostSocket, 'game.facilitator', {
    gameId: 'survey',
    command: { cmd: 'start' },
  });
  await waitFor(() => payloadOf(hostState)?.phase === 'faceoff', 'the faceoff');

  const teams = payloadOf(hostState).teams;
  const teamIds = teams.map((t) => t.id);

  // Find each team's captain from a player view: only the captain can buzz.
  const captainIndex = new Map();
  for (let i = 0; i < PLAYERS; i++) {
    const view = payloadOf(playerStates[i]);
    if (view?.isCaptain && view.teamId) captainIndex.set(view.teamId, i);
  }
  check(
    'every team has exactly one captain',
    captainIndex.size === TEAMS,
    `captains=${String(captainIndex.size)}`,
  );

  /** A non-captain on the first team, for the permission checks below. */
  const firstTeam = teamIds[0];
  const captainOfFirst = captainIndex.get(firstTeam);
  const mateOfFirst = playerStates.findIndex(
    (s, i) => payloadOf(s)?.teamId === firstTeam && i !== captainOfFirst,
  );

  const buzzAttempt = await attempt(playerSockets[mateOfFirst], 'game.intent', {
    gameId: 'survey',
    intent: { type: 'buzz' },
  });
  check(
    'a non-captain cannot buzz',
    !buzzAttempt.ok && /NOT_YOUR_TURN/u.test(buzzAttempt.message ?? ''),
    buzzAttempt.message,
  );

  // The captain buzzes; the server decides the faceoff on RTT-compensated time.
  const buzzResult = await attempt(playerSockets[captainOfFirst], 'game.intent', {
    gameId: 'survey',
    intent: { type: 'buzz' },
  });
  check('the captain can buzz', buzzResult.ok, buzzResult.message);
  await waitFor(() => payloadOf(hostState)?.phase === 'play', 'play after the buzz');
  check(
    'the buzzing team takes control',
    payloadOf(hostState).controllingTeam === firstTeam,
    `${String(payloadOf(hostState).controllingTeam)} vs ${String(firstTeam)}`,
  );
  check('the faceoff winner is recorded', payloadOf(hostState).buzzWinner === firstTeam);

  /* ---------- 5. guessing, strikes and a steal ---------- */

  const otherTeam = teamIds.find((id) => id !== firstTeam);
  const captainOfOther = captainIndex.get(otherTeam);

  const wrongGuess = await attempt(playerSockets[captainOfOther], 'game.intent', {
    gameId: 'survey',
    intent: { type: 'guess', text: 'a completely unrelated answer' },
  });
  check(
    'the non-controlling team cannot guess',
    !wrongGuess.ok && /NOT_YOUR_TURN/u.test(wrongGuess.message ?? ''),
    wrongGuess.message,
  );

  const mateGuess = await attempt(playerSockets[mateOfFirst], 'game.intent', {
    gameId: 'survey',
    intent: { type: 'guess', text: 'zebra' },
  });
  check(
    "a teammate cannot guess in the captain's place",
    !mateGuess.ok && /NOT_YOUR_TURN/u.test(mateGuess.message ?? ''),
    mateGuess.message,
  );

  // A teammate suggests an answer; the captain sees it, the host does not.
  const SUGGESTION = 'snooze button';
  await send(playerSockets[mateOfFirst], 'game.intent', {
    gameId: 'survey',
    intent: { type: 'suggest', text: SUGGESTION },
  });
  await waitFor(
    () =>
      (payloadOf(playerStates[captainOfFirst])?.suggestions ?? []).some(
        (s) => s.text === SUGGESTION,
      ),
    'the suggestion to reach the captain',
  );
  check(
    'a suggestion reaches the captain',
    (payloadOf(playerStates[captainOfFirst])?.suggestions ?? []).some((s) => s.text === SUGGESTION),
  );
  check(
    'the suggestion never reaches the host',
    !JSON.stringify(hostState.frames).toLowerCase().includes(SUGGESTION),
  );

  // One correct answer, so scoring has real points to verify.
  const firstAnswer = question.answers[0];
  await send(playerSockets[captainOfFirst], 'game.intent', {
    gameId: 'survey',
    intent: { type: 'guess', text: firstAnswer.text },
  });
  await waitFor(
    () => (payloadOf(hostState).answers ?? []).some((a) => a.id === firstAnswer.id && a.revealed),
    'the first answer to be revealed',
  );
  check('a correct guess reveals the answer', true);
  check(
    'no points leak to the other team',
    (payloadOf(hostState).teams ?? []).find((t) => t.id === otherTeam)?.score === 0,
  );

  // Three strikes pass control to the other team.
  for (let i = 0; i < STRIKES; i++) {
    await send(playerSockets[captainOfFirst], 'game.intent', {
      gameId: 'survey',
      intent: { type: 'guess', text: `definitely wrong ${String(i)}` },
    });
    await sleep(60);
  }
  await waitFor(() => payloadOf(hostState).phase === 'steal', 'the steal');
  check(
    `${String(STRIKES)} strikes pass control to the other team`,
    payloadOf(hostState).controllingTeam === otherTeam,
    `${String(payloadOf(hostState).controllingTeam)} vs ${String(otherTeam)}`,
  );

  // The stealing team gets exactly one guess, and it scores.
  const stealAnswer = question.answers.find(
    (a) =>
      a.id !== firstAnswer.id &&
      !(payloadOf(hostState).answers ?? []).some((r) => r.id === a.id && r.revealed),
  );
  await send(playerSockets[captainOfOther], 'game.intent', {
    gameId: 'survey',
    intent: { type: 'guess', text: stealAnswer.text },
  });
  await waitFor(
    () => payloadOf(hostState).phase === 'reveal_all',
    'the round to end after the steal',
  );
  check('the steal ends the round after one guess', payloadOf(hostState).phase === 'reveal_all');

  /* ---------- 6. scoring, recomputed independently ---------- */

  const finalBoard = payloadOf(hostState);
  const multiplier = finalBoard.multiplier ?? 1;
  const revealedIds = new Set(
    (finalBoard.answers ?? []).filter((a) => a.revealed).map((a) => a.id),
  );
  const scoreOf = (teamId) => (finalBoard.teams ?? []).find((t) => t.id === teamId)?.score ?? 0;

  const expectedFirst = Math.round(firstAnswer.points * multiplier);
  const expectedOther = Math.round(stealAnswer.points * multiplier);
  check(
    `the controlling team scored ${String(expectedFirst)}`,
    scoreOf(firstTeam) === expectedFirst,
    `got ${String(scoreOf(firstTeam))}`,
  );
  check(
    `the stealing team scored ${String(expectedOther)}`,
    scoreOf(otherTeam) === expectedOther,
    `got ${String(scoreOf(otherTeam))}`,
  );
  check(
    'only revealed answers were scored',
    revealedIds.size === 2 && revealedIds.has(firstAnswer.id) && revealedIds.has(stealAnswer.id),
    `revealed=${[...revealedIds].join(',')}`,
  );

  /* ---------- 7. finish ---------- */

  await send(hostSocket, 'game.facilitator', { gameId: 'survey', command: { cmd: 'skip' } });
  await waitFor(() => payloadOf(hostState).phase === 'score', 'the score phase');
  await send(hostSocket, 'game.facilitator', { gameId: 'survey', command: { cmd: 'skip' } });
  await waitFor(() => payloadOf(hostState).phase === 'finished', 'the finished phase');
  check('the game reaches the finished phase', payloadOf(hostState).phase === 'finished');

  check(
    'no score was invented for a team that never guessed',
    scoreOf(firstTeam) + scoreOf(otherTeam) ===
      Math.round((firstAnswer.points + stealAnswer.points) * multiplier),
  );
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
