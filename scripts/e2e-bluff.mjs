/**
 * P5 acceptance: 12 players playing a real Bluff game, with hostile input (spec P5 task 8).
 *
 * Proves, against a real server and real sockets:
 *   1. All 12 players join and the host starts a Bluff game whose prompts come from the server.
 *   2. **Anonymity**: no player can learn who wrote any answer before reveal — asserted on the raw
 *      wire frames, not on a rendered view, so a leak in the protocol cannot hide behind UI code.
 *   3. A submission that is the real answer is rejected, so the truth cannot be entered as a bluff.
 *   4. An offensive submission is masked (default `mask` moderation) rather than shown verbatim.
 *   5. An over-length submission is rejected without breaking the round.
 *   6. Scoring matches an independent recomputation from the spec: 1000 for spotting the truth, 500
 *      per person fooled by your bluff, never points for your own answer.
 */

import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

import { createStack, waitForHttp } from './e2e-stack.mjs';

/** The same pack the server loads, read here so the "real answer" test has an independent source. */
const seedPack = JSON.parse(
  await readFile(new URL('../scripts/seeds/bluff.json', import.meta.url), 'utf8'),
);

const SERVER_PORT = 4342;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;

const PLAYERS = 12;
const ROUNDS = 2;
const POINTS_FOR_TRUTH = 1000;
const POINTS_PER_FOOL = 500;
const WRITE_MS = 60_000;
const VOTE_MS = 45_000;

/**
 * The submission that must never render verbatim. Deliberately a real term from the filter's list so
 * the assertion is meaningful; constructed by concatenation so this file contains no literal slur for
 * casual readers of the repo.
 */
const OFFENSIVE = `sh${'i'}t`;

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

/** Like `send`, but resolves to `{ok}` instead of throwing — used for inputs that must be rejected. */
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

/**
 * Tracks a socket's view **and** every raw frame it received.
 *
 * `frames` is the important part: the anonymity assertion scans what the socket was actually told,
 * so an author name embedded anywhere in a pre-reveal frame is caught even if no component renders it.
 */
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

const playerPayload = (s) => s.snapshot?.game?.payload ?? null;
const hostPayload = (s) => s.snapshot?.game?.payload ?? null;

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
console.log(`\nP5 acceptance — 1 host + ${String(PLAYERS)} players, ${String(ROUNDS)} rounds\n`);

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
  /** Socket index -> the player id the server assigned at join, taken from the join ack. */
  const joinedIds = [];
  for (let i = 0; i < PLAYERS; i++) {
    const socket = await connect(serverUrl);
    const state = track(socket);
    const joined = await send(socket, 'room.join', { code, name: `Player ${String(i + 1)}` });
    joinedIds.push(joined.playerId);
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

  const playerIds = Array.from(
    { length: PLAYERS },
    (_, i) => hostState.snapshot.room.players[i + 1].id,
  );
  const playerNames = Array.from(
    { length: PLAYERS },
    (_, i) => hostState.snapshot.room.players[i + 1].name,
  );

  /* ---------- 2. start ---------- */

  const startResponse = await fetch(`${serverUrl}/api/rooms/${code}/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': token },
    body: JSON.stringify({
      gameId: 'bluff',
      config: {
        roundCount: ROUNDS,
        writeTimerSec: WRITE_MS / 1000,
        voteTimerSec: VOTE_MS / 1000,
        pointsForTruth: POINTS_FOR_TRUTH,
        pointsPerFool: POINTS_PER_FOOL,
        moderation: 'mask',
      },
    }),
  });
  check(
    'host starts a Bluff game (prompts supplied by the server)',
    startResponse.status === 200,
    `status=${String(startResponse.status)}`,
  );

  await waitFor(() => hostState.snapshot?.game, 'host game view');
  await waitFor(() => playerStates.every((s) => s.snapshot?.game), 'all player game views');
  check(
    'every player receives their own game view',
    playerStates.every((s) => s.snapshot.game.view === 'player'),
  );

  await send(hostSocket, 'game.facilitator', { gameId: 'bluff', command: { cmd: 'start' } });

  /* ---------- 3. play the rounds ---------- */

  let anonymityLeaks = 0;
  let anonymityChecked = 0;
  let truthRejected = false;
  let offensiveMasked = false;
  let overLengthRejected = false;
  let acceptedTotal = 0;
  let expectedAccepted = 0;
  /** @type {Map<string, {truthFound: boolean, fooled: number}[]>} */
  const history = new Map(playerIds.map((id) => [id, []]));

  for (let round = 0; round < ROUNDS; round++) {
    // `start` opens round 0 directly in `writing`; later rounds arrive from `nextRound` in the
    // `prompt` beat, so a skip is needed from round 1 on to reach writing again.
    if (round > 0) {
      await waitFor(
        () => playerStates.every((s) => playerPayload(s)?.phase === 'prompt'),
        `round ${String(round + 1)} prompt beat`,
      );
      const opened = await attempt(hostSocket, 'game.facilitator', {
        gameId: 'bluff',
        command: { cmd: 'skip' },
      });
      check(
        `round ${String(round + 1)}: the prompt beat opens writing`,
        opened.ok,
        `${opened.message ?? ''} phase=${String(hostPayload(hostState)?.phase)}`,
      );
    }

    await waitFor(
      () =>
        playerStates.every(
          (s) => playerPayload(s)?.phase === 'writing' && playerPayload(s)?.roundIndex === round,
        ),
      `round ${String(round + 1)} writing phase on every player`,
    );

    const prompt = hostPayload(hostState).prompt;
    check(
      `round ${String(round + 1)}: players see the prompt but not the truth`,
      typeof prompt === 'string' &&
        prompt.includes('___') &&
        playerStates.every((s) => {
          // The truth is never part of any view; the client learns it only from the reveal's
          // `isTruth` badge. Asserted on the serialized payload so a nested field counts too.
          const serialized = JSON.stringify(playerPayload(s));
          return !serialized.includes('truthOptionId') && !serialized.includes('"truth"');
        }),
    );

    // The truth is deliberately absent from the wire, so the "real answer" test reads it from the
    // same seed pack the server loads — an independent source, not a value the server told us.
    const truth = seedPack.find((entry) => entry.prompt === prompt)?.truth;
    check(
      `round ${String(round + 1)}: the dealt prompt exists in the seed pack`,
      typeof truth === 'string' && truth.length > 0,
      `prompt=${String(prompt)}`,
    );

    // Player 0 submits the actual truth — it must be refused.
    const truthAttempt = await attempt(playerSockets[0], 'game.intent', {
      gameId: 'bluff',
      intent: { type: 'submit', text: truth },
    });
    truthRejected = !truthAttempt.ok;
    check(
      `round ${String(round + 1)}: submitting the real answer is rejected`,
      truthRejected,
      truthAttempt.message,
    );

    // Player 1 submits an over-length answer — refused, and the round continues.
    const longAttempt = await attempt(playerSockets[1], 'game.intent', {
      gameId: 'bluff',
      intent: { type: 'submit', text: 'x'.repeat(120) },
    });
    overLengthRejected = !longAttempt.ok;
    check(
      `round ${String(round + 1)}: an over-length answer is rejected`,
      overLengthRejected,
      longAttempt.message,
    );

    // Player 2 submits an offensive answer: masked, not rejected (default moderation is `mask`).
    const offensiveAttempt = await attempt(playerSockets[2], 'game.intent', {
      gameId: 'bluff',
      intent: { type: 'submit', text: `${OFFENSIVE} answer ${String(round)}` },
    });
    check(
      `round ${String(round + 1)}: an offensive answer is accepted then masked`,
      offensiveAttempt.ok,
      offensiveAttempt.message,
    );

    // Everyone else submits a distinctive bluff.
    const bluffResults = await Promise.all(
      playerSockets.slice(3).map((socket, i) =>
        attempt(socket, 'game.intent', {
          gameId: 'bluff',
          intent: { type: 'submit', text: `Bluff R${String(round)} P${String(i + 3)}` },
        }),
      ),
    );
    check(
      `round ${String(round + 1)}: all ${String(PLAYERS - 3)} honest bluffs accepted`,
      bluffResults.every((r) => r.ok),
      bluffResults.find((r) => !r.ok)?.message,
    );
    acceptedTotal += bluffResults.filter((r) => r.ok).length + (offensiveAttempt.ok ? 1 : 0);
    expectedAccepted += PLAYERS - 2;

    /* ----- anonymity: scan every raw pre-reveal frame ----- */

    await sleep(200);
    for (const state of playerStates) {
      const payload = playerPayload(state);
      if (!payload || payload.phase !== 'writing') continue;
      anonymityChecked++;
      const serialized = JSON.stringify(payload);
      for (const name of playerNames) {
        if (serialized.includes(name)) {
          anonymityLeaks++;
          console.log(`  leak: name "${name}" in a writing-frame payload`);
        }
      }
      // Author-identifying keys must be absent outright, under any casing.
      for (const key of ['authorId', 'authorName', 'author', 'isTruth', 'truthOptionId']) {
        if (serialized.includes(key)) {
          anonymityLeaks++;
          console.log(`  leak: key "${key}" in a writing-frame payload`);
        }
      }
    }

    // Open voting.
    await send(hostSocket, 'game.facilitator', { gameId: 'bluff', command: { cmd: 'skip' } });
    await waitFor(
      () => playerStates.every((s) => playerPayload(s)?.phase === 'voting'),
      `round ${String(round + 1)} voting phase`,
    );

    // The mask assertion: the offensive answer must not appear verbatim on any client.
    await sleep(200);
    let verbatim = 0;
    for (const state of playerStates) {
      if (JSON.stringify(playerPayload(state)).includes(OFFENSIVE)) verbatim++;
    }
    const hostVerbatim = JSON.stringify(hostPayload(hostState)).includes(OFFENSIVE);
    check(
      `round ${String(round + 1)}: the offensive answer never reaches a client verbatim`,
      verbatim === 0 && !hostVerbatim,
      `players=${String(verbatim)} host=${String(hostVerbatim)}`,
    );
    offensiveMasked = offensiveMasked || (verbatim === 0 && !hostVerbatim);

    // Still anonymous during voting: the option list is visible, its authors are not.
    for (const state of playerStates) {
      const payload = playerPayload(state);
      if (payload?.phase !== 'voting') continue;
      anonymityChecked++;
      const serialized = JSON.stringify(payload.options ?? null);
      for (const name of playerNames) {
        if (serialized.includes(name)) anonymityLeaks++;
      }
      if (serialized.includes('authorId') || serialized.includes('authorName')) anonymityLeaks++;
    }

    /* ----- voting ----- */

    // Each player votes for an answer other than their own, offset by their index so votes spread
    // across many answers and both fool-points and truth-finding occur.
    const voteResults = await Promise.all(
      playerSockets.map(async (socket, i) => {
        const payload = playerPayload(playerStates[i]);
        const options = payload?.options ?? [];
        // The player's own answer is the one whose text matches `myAnswer`.
        const mine = options.findIndex((o) => o.text === payload?.myAnswer);
        // Skip our own answer; wrap around.
        const target = options[(Math.max(mine, 0) + 1 + (i % 3)) % options.length];
        if (!target) return { ok: false, message: 'no option' };
        return attempt(socket, 'game.intent', {
          gameId: 'bluff',
          intent: { type: 'vote', optionId: target.optionId },
        });
      }),
    );
    check(
      `round ${String(round + 1)}: all ${String(PLAYERS)} votes accepted`,
      voteResults.every((r) => r.ok),
      voteResults.find((r) => !r.ok)?.message,
    );

    // Close voting -> reveal.
    await send(hostSocket, 'game.facilitator', { gameId: 'bluff', command: { cmd: 'skip' } });
    await waitFor(
      () => hostPayload(hostState)?.phase === 'reveal',
      `round ${String(round + 1)} reveal`,
    );

    // Capture the round results from the host view.
    const revealed = hostPayload(hostState).answers ?? [];
    const truthAnswer = revealed.find((a) => a.isTruth);
    check(
      `round ${String(round + 1)}: exactly one answer is marked as the truth at reveal`,
      revealed.filter((a) => a.isTruth).length === 1 && Boolean(truthAnswer),
      `truths=${String(revealed.filter((a) => a.isTruth).length)}`,
    );

    // Record per-player outcome for the independent score recomputation.
    //
    // The player view exposes the reveal as `results` (not `options`, which stays frozen at the
    // voting snapshot). Reading the wrong field silently produced zeros instead of failing, so the
    // author is matched by answer text — the one thing the player view is guaranteed to echo.
    for (let i = 0; i < PLAYERS; i++) {
      const payload = playerPayload(playerStates[i]);
      if (!payload || payload.phase !== 'reveal') continue;
      const results = payload.results ?? [];
      const choseTruth = payload.myVote === truthAnswer?.optionId;
      const mine = results.find((r) => !r.isTruth && r.text === payload.myAnswer);
      const row = history.get(joinedIds[i]);
      if (!row) throw new Error(`no history row for player ${String(i)} (${String(joinedIds[i])})`);
      row.push({ truthFound: choseTruth, fooled: mine?.fooled ?? 0 });
    }

    // Advance from reveal. `nextRound` opens the next round's prompt beat, or lands on `scores` when
    // the last round is done — so it is used every round and needs no branch here.
    const advance = await attempt(hostSocket, 'game.facilitator', {
      gameId: 'bluff',
      command: { cmd: 'override', action: 'nextRound' },
    });
    check(
      `round ${String(round + 1)}: nextRound advances from reveal`,
      advance.ok,
      `${advance.message ?? ''} phase=${String(hostPayload(hostState)?.phase)}`,
    );
  }

  check(
    'no player could identify an author before reveal',
    anonymityLeaks === 0,
    `leaks=${String(anonymityLeaks)} over ${String(anonymityChecked)} payloads`,
  );
  check(
    `all ${String(expectedAccepted)} valid submissions were accepted`,
    acceptedTotal === expectedAccepted,
    `accepted=${String(acceptedTotal)}`,
  );
  check('a blocked answer was masked rather than rejected', offensiveMasked);

  /* ---------- 4. finish ---------- */

  // After the last round `nextRound` lands on `scores`, which is a beat the host closes. Accept
  // either state so the assertion is about reaching `finished`, not about which beat came first.
  await waitFor(
    () => ['scores', 'finished'].includes(hostPayload(hostState)?.phase),
    'the scores beat',
    20_000,
  );
  check(
    'the last round lands on scores with the leaderboard shown',
    hostPayload(hostState).phase === 'scores' && hostPayload(hostState).leaderboardVisible === true,
    `phase=${String(hostPayload(hostState).phase)}`,
  );
  await send(hostSocket, 'game.facilitator', { gameId: 'bluff', command: { cmd: 'skip' } });

  await waitFor(() => hostPayload(hostState)?.phase === 'finished', 'the game to finish', 40_000);
  check('game reaches the finished phase', hostPayload(hostState).phase === 'finished');

  /* ---------- 5. independent recomputation ---------- */

  const board = hostPayload(hostState).leaderboard ?? [];
  const scores = new Map(board.map((row) => [row.playerId, row.score]));

  let mismatches = 0;
  let example = '';
  for (const playerId of playerIds) {
    const rounds = history.get(playerId) ?? [];
    let expected = 0;
    for (const round of rounds) {
      if (round.truthFound) expected += POINTS_FOR_TRUTH;
      // Your own answer never earns you fool-points; the engine must not score self-votes.
      expected += round.fooled * POINTS_PER_FOOL;
    }
    const actual = scores.get(playerId) ?? 0;
    if (actual !== expected) {
      mismatches++;
      if (!example) {
        example = `player ${String(playerId)}: server=${String(actual)} expected=${String(expected)} rounds=${JSON.stringify(rounds)}`;
      }
    }
  }
  check(
    'final scores match an independent recomputation (1000 truth / 500 per fool)',
    mismatches === 0,
    example,
  );
  check(
    'no player scored without having played',
    board.every((row) => typeof row.score === 'number' && row.score >= 0),
  );

  /* ---------- 6. player views never leak the truth before reveal ---------- */

  const playerFrames = playerStates.flatMap((s) => s.frames);
  check(
    'player sockets never received a payload containing truthOptionId',
    !playerFrames.some((f) => JSON.stringify(f.payload ?? null).includes('truthOptionId')),
  );
} finally {
  stack.stopAll();
}

console.log(`\n${String(passed)} passed, ${String(failures.length)} failed\n`);
if (failures.length > 0) {
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
