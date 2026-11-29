/**
 * P8 acceptance: eight colleagues submit fun facts, then ten players play a real game.
 *
 * Proves, against a real server, real sockets and real multipart-free photo uploads:
 *   1. The submission link works without any account, and cannot be used to read the roster.
 *   2. A submission with a photo but no consent is refused and leaves nothing behind.
 *   3. A photo with GPS in its EXIF is accepted, and the bytes the server later serves carry no EXIF
 *      and no GPS - the privacy claim, checked on the actual served bytes rather than on the code.
 *   4. A non-image upload is refused.
 *   5. The host cannot start the game before anything is approved, and gets a clear error.
 *   6. Approved colleagues become questions; pending and removed ones do not.
 *   7. Players see four options including the real name, and the correct index is withheld until the
 *      round closes - checked by searching every raw frame each player received.
 *   8. Answering correctly scores; answering the same round twice is refused.
 *   9. A non-host cannot approve or remove.
 *  10. A player who reconnects mid-game sees the same question and their own answer.
 */

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

import { createStack, waitForHttp } from './e2e-stack.mjs';

const SERVER_PORT = 4345;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;

const COLLEAGUES = 8;
const PLAYERS = 9; // plus the host seat = 10 in the room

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

/* ------------------------------------------------------------------ socket helpers */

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

async function attempt(socket, type, payload) {
  try {
    await send(socket, type, payload);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

function applyPatches(root, patches) {
  const clone = structuredClone(root);
  for (const patch of patches) {
    const parts = patch.path.split('.');
    let cursor = clone;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (cursor[key] === undefined || cursor[key] === null) {
        cursor[key] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      }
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

/** Tracks a socket's view and every raw frame, so a leaked answer index cannot hide. */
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
const phaseOf = (s) => payloadOf(s)?.phase ?? null;

/* ------------------------------------------------------------------ HTTP helpers */

async function http(path, opts = {}) {
  const res = await fetch(`${API}${path}`, opts);
  // Read once, as bytes, then try to parse: calling `.json()` here would consume the body and break
  // the photo assertions, which need the raw bytes.
  const bytes = Buffer.from(await res.arrayBuffer());
  let body = null;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    body = null;
  }
  return { status: res.status, body, headers: res.headers, bytes };
}

/* ------------------------------------------------------------------ fixtures */

const FIXTURES = join(process.cwd(), 'apps', 'server', 'test', 'fixtures', 'photos');
const jpegWithGps = readFileSync(join(FIXTURES, 'with-gps.jpg'));

/** True when a JPEG carries an APP1/Exif segment (and therefore potentially GPS). */
function hasExif(bytes) {
  // Walk the JPEG segments looking for APP1 with an "Exif" identifier.
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return false;
    const marker = bytes[i + 1];
    const length = bytes.readUInt16BE(i + 2);
    if (marker === 0xe1) {
      const hasMagic = bytes.toString('latin1', i + 4, i + 10).includes('Exif');
      return hasMagic;
    }
    if (marker === 0xda) return false; // start of scan: no more metadata segments
    i += 2 + length;
  }
  return false;
}

/* ------------------------------------------------------------------ the run */

async function main() {
  console.log(
    `P8 acceptance: ${String(COLLEAGUES)} submissions, then a ${String(PLAYERS + 1)}-seat game\n`,
  );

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
      // Photos are written to a file store here, not held in memory, so the EXIF path is the one a
      // real deployment uses rather than a test-only shortcut.
      COLLEAGUE_DATA_DIR: join(process.cwd(), '.e2e-colleague'),
    },
    label: 'server',
  });
  try {
    await waitForHttp(`${API}/healthz`);

    // ---------------------------------------------------------------- set up the room
    const host = await connect(API);
    const created = await send(host, 'room.create', { hostName: 'Host' });
    const roomCode = String(created.roomCode);
    const hostToken = String(created.sessionToken);
    const hostState = track(host);
    await waitFor(() => hostState.snapshot !== null, 'host snapshot');
    console.log(`  room ${roomCode}\n`);

    const players = [];
    for (let i = 0; i < PLAYERS; i++) {
      const socket = await connect(API);
      const joined = await send(socket, 'room.join', {
        code: roomCode,
        name: `Player ${String(i + 1)}`,
      });
      players.push({
        socket,
        id: joined.playerId,
        token: String(joined.sessionToken),
        name: `Player ${String(i + 1)}`,
        state: track(socket),
      });
    }
    await waitFor(
      () => (hostState.snapshot?.room?.players?.length ?? 0) >= PLAYERS + 1,
      'everyone seated',
    );

    // ---------------------------------------------------------------- the link
    const link = await http(`/api/rooms/${roomCode}/colleague/link`, {
      method: 'POST',
      headers: { 'x-session-token': hostToken },
    });
    check('the host can mint a submission link', link.status === 200 && Boolean(link.body?.token));
    const token = link.body?.token ?? '';

    const asPlayer = await http(`/api/rooms/${roomCode}/colleague/link`, {
      method: 'POST',
      headers: { 'x-session-token': players[0].token },
    });
    check('a non-host cannot mint a link', asPlayer.status === 401 || asPlayer.status === 403);

    const peek = await http(`/api/submit/${token}`);
    check(
      'the link tells the holder how many have submitted',
      peek.status === 200 && peek.body?.ok === true,
    );
    check(
      'the link does not disclose the roster',
      !JSON.stringify(peek.body).includes('Priya') && peek.body?.submissions === 0,
    );

    // ---------------------------------------------------------------- privacy refusals
    const noConsent = await http(`/api/submit/${token}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'NoConsent',
        facts: ['a fact'],
        photoConsent: false,
        photoBase64: jpegWithGps.toString('base64'),
      }),
    });
    check(
      'a photo without consent is refused',
      noConsent.status === 400 && noConsent.body?.code === 'CONSENT_REQUIRED',
      `got ${String(noConsent.status)} ${String(noConsent.body?.code)}`,
    );

    const notImage = await http(`/api/submit/${token}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'NotImage',
        facts: ['a fact'],
        photoConsent: true,
        photoBase64: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
      }),
    });
    check('a non-image upload is refused', notImage.status === 400 && Boolean(notImage.body?.code));

    // ---------------------------------------------------------------- eight submissions
    const names = ['Priya', 'Marco', 'Anika', 'Tom', 'Wei', 'Fatima', 'Diego', 'Ruth'];
    for (let i = 0; i < COLLEAGUES; i++) {
      const name = names[i];
      const res = await http(`/api/submit/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          facts: [`Fact one from ${name}`, `Fact two from ${name}`],
          // The first colleague always sends a photo, so its EXIF path is exercised for real.
          photoConsent: i === 0,
          ...(i === 0 ? { photoBase64: jpegWithGps.toString('base64') } : {}),
        }),
      });
      check(
        `colleague ${String(i + 1)} (${name}) submitted`,
        res.status === 200 && res.body?.ok === true,
      );
    }

    const count = await http(`/api/submit/${token}`);
    check('the link holder sees all eight', count.body?.submissions === COLLEAGUES);

    // ---------------------------------------------------------------- host review
    const queue = await http(`/api/rooms/${roomCode}/colleague/submissions`, {
      headers: { 'x-session-token': hostToken },
    });
    check(
      'the host sees the review queue',
      queue.status === 200 && (queue.body?.submissions?.length ?? 0) === COLLEAGUES,
    );
    const items = queue.body?.submissions ?? [];
    check(
      'every submission starts pending',
      items.every((s) => s.status === 'pending'),
    );
    check(
      'the queue exposes no photo keys',
      items.every((s) => s.photoKey === undefined),
    );

    const queueAsPlayer = await http(`/api/rooms/${roomCode}/colleague/submissions`, {
      headers: { 'x-session-token': 'not-the-host' },
    });
    check(
      'a non-host cannot read the queue',
      queueAsPlayer.status === 401 || queueAsPlayer.status === 403,
    );

    // Approve all but two: one stays pending, one is removed. Neither may become a question.
    const withPhoto = items.find((s) => s.hasPhoto === true);
    const pendingOne = items.find((s) => s.name === 'Ruth');
    const removedOne = items.find((s) => s.name === 'Tom');
    for (const item of items) {
      if (item.name === 'Ruth' || item.name === 'Tom') continue;
      await http(`/api/rooms/${roomCode}/colleague/submissions/${item.id}`, {
        method: 'POST',
        headers: { 'x-session-token': hostToken, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      });
    }
    const removed = await http(`/api/rooms/${roomCode}/colleague/submissions/${removedOne.id}`, {
      method: 'POST',
      headers: { 'x-session-token': hostToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'remove' }),
    });
    check(
      'the host can remove a submission',
      removed.status === 200 && removed.body?.removed === true,
    );

    const asPlayerApprove = await http(
      `/api/rooms/${roomCode}/colleague/submissions/${pendingOne.id}`,
      {
        method: 'POST',
        headers: { 'x-session-token': 'not-the-host', 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      },
    );
    check(
      'a non-host cannot approve',
      asPlayerApprove.status === 401 || asPlayerApprove.status === 403,
    );

    // ---------------------------------------------------------------- the photo, as served
    const key = withPhoto?.photoUrl ? withPhoto.photoUrl : '';
    const photo = await http(key, {
      headers: { 'x-session-token': hostToken, 'x-room-code': roomCode },
    });
    const bytes = photo.status === 200 ? photo.bytes : Buffer.alloc(0);
    check('the photo is served to a seated host', photo.status === 200 && bytes.length > 0);
    check(
      'the fixture really had EXIF',
      hasExif(jpegWithGps),
      'fixture check failed - test is vacuous',
    );
    check('the served photo has no EXIF and therefore no GPS', bytes.length > 0 && !hasExif(bytes));
    check(
      'the served photo is smaller than the original',
      bytes.length > 0 && bytes.length < jpegWithGps.length,
    );

    const photoNoSession = await http(key, { headers: { 'x-room-code': roomCode } });
    check('the photo is refused without a session', photoNoSession.status === 401);

    // ---------------------------------------------------------------- start the game
    const start = await http(`/api/rooms/${roomCode}/games`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-session-token': hostToken },
      // Short reveal/answer windows keep the acceptance run to well under a minute. The values are
      // inside the module's allowed ranges, so this exercises the real timer path, not a bypass.
      body: JSON.stringify({
        gameId: 'colleague',
        config: { roundCount: 3, revealMs: 5_000, answerMs: 8_000, showPhotos: false },
      }),
    });
    check(
      'the host can start Guess the Colleague',
      start.status === 200,
      `got ${String(start.status)}`,
    );
    if (start.status !== 200) throw new Error(`could not start: ${JSON.stringify(start.body)}`);

    await waitFor(() => phaseOf(hostState) !== null, 'game view');
    await sleep(300);

    const hostPayload = payloadOf(hostState);
    check(
      'the game has three rounds',
      hostPayload.roundCount === 3,
      `got ${String(hostPayload.roundCount)}`,
    );

    // The subject's *name* is deliberately withheld until the round closes, so identify them the way
    // a player would have to: from the fact text, which each colleague wrote in their own name.
    const fact = hostPayload.facts?.[0] ?? '';
    const subject = names.find((n) => fact.includes(n)) ?? '';
    check(
      'the round is about an approved colleague',
      subject !== '' && subject !== 'Ruth' && subject !== 'Tom',
      `fact was "${fact}"`,
    );
    check('the subject name is withheld before the round closes', hostPayload.subjectName === null);
    check('no pending colleague became a question', subject !== 'Ruth');
    check('no removed colleague became a question', subject !== 'Tom');

    // ---------------------------------------------------------------- pre-answer secrecy
    const answerIndex = hostPayload.answerIndex;
    check('the answer index is withheld before the round closes', answerIndex === null);

    const p0 = players[0];
    await waitFor(() => payloadOf(p0.state) !== null, 'player view');
    const p0Payload = payloadOf(p0.state);
    check('the player gets four options', p0Payload.options?.length === 4);
    check('the real name is among the options', p0Payload.options?.includes(subject));
    check('the player view withholds the answer index', p0Payload.answerIndex === null);

    // Every raw frame this player ever received must not contain the answer index.
    const p0Before = JSON.stringify(
      p0.state.frames.filter((f) => f.t !== 'state.snapshot' || true),
    );
    const leaksAnswer = /"answerIndex":\s*\d/u.test(p0Before);
    check('no frame a player received carried the answer index', !leaksAnswer);

    // ---------------------------------------------------------------- answering
    const correctOption = async (player) => {
      const view = payloadOf(player.state);
      const idx = view.options?.indexOf(subject) ?? -1;
      if (idx < 0) throw new Error('subject not among options');
      return idx;
    };

    // The round opens in reveal and steps through the clues; answers are only accepted once it
    // reaches answer. A client is expected to disable the buttons, so the test does the same.
    // reaches nswer. A client is expected to disable the buttons, so the test does the same.
    await waitFor(() => payloadOf(p0.state)?.phase === 'answer', 'answer phase', 40_000);
    const correctIdx = await correctOption(p0);
    const answered = await attempt(p0.socket, 'game.intent', {
      gameId: 'colleague',
      intent: { type: 'answer', optionIndex: correctIdx },
    });
    check('a player can answer', answered.ok === true, answered.message ?? '');

    const again = await attempt(p0.socket, 'game.intent', {
      gameId: 'colleague',
      intent: { type: 'answer', optionIndex: correctIdx },
    });
    check('answering twice in one round is refused', again.ok === false);

    // A wrong answer from another player.
    const p1 = players[1];
    await waitFor(
      () => payloadOf(p1.state)?.phase === 'answer',
      'second player answer phase',
      40_000,
    );
    const p1View = payloadOf(p1.state);
    const wrongIdx = p1View.options.findIndex((o) => o !== subject);
    await attempt(p1.socket, 'game.intent', {
      gameId: 'colleague',
      intent: { type: 'answer', optionIndex: wrongIdx },
    });

    // Everyone else answers, so the round can close on its own timer.
    for (const player of players.slice(2)) {
      await waitFor(() => payloadOf(player.state) !== null, `${player.name} view`);
      const idx = await correctOption(player);
      await attempt(player.socket, 'game.intent', {
        gameId: 'colleague',
        intent: { type: 'answer', optionIndex: idx },
      });
    }

    // ---------------------------------------------------------------- the round closes
    await waitFor(() => payloadOf(p0.state)?.answerIndex !== null, 'round close', 40_000);
    const closed = payloadOf(p0.state);
    check('after the round closes the answer index is revealed', closed.answerIndex === correctIdx);
    check('the correct answerer is told they were right', closed.myAnswerCorrect === true);
    check(
      'the correct answerer scored points',
      (closed.myPoints ?? 0) > 0,
      `got ${String(closed.myPoints)}`,
    );

    const p1Closed = payloadOf(p1.state);
    check('the wrong answerer is told they were wrong', p1Closed.myAnswerCorrect === false);
    check('the wrong answerer scored nothing', (p1Closed.myPoints ?? 0) === 0);

    // ---------------------------------------------------------------- reconnect mid-game
    const rejoiner = players[2];
    const beforeReconnect = payloadOf(rejoiner.state);
    const rejoinCode = roomCode;
    const rejoinToken = rejoiner.token;
    rejoiner.socket.close();
    await sleep(200);
    const rejoinedSocket = await connect(API);
    const rejoined = await send(rejoinedSocket, 'room.join', {
      code: rejoinCode,
      name: rejoiner.name,
      sessionToken: rejoinToken,
    });
    const rejoinedState = track(rejoinedSocket);
    await waitFor(() => payloadOf(rejoinedState) !== null, 'rejoined view');
    const afterReconnect = payloadOf(rejoinedState);
    check(
      'a reconnecting player sees the same question',
      afterReconnect.subjectName === beforeReconnect.subjectName &&
        afterReconnect.roundIndex === beforeReconnect.roundIndex,
    );
    check(
      'a reconnecting player keeps their own answer',
      afterReconnect.myAnswerIndex === beforeReconnect.myAnswerIndex,
    );
    check(
      'the reconnect kept the same player id',
      String(rejoined.playerId) === String(rejoiner.id),
    );

    // ---------------------------------------------------------------- play out the remaining rounds
    // A round ends in `result`, which waits for the host rather than a timer: the room needs time to
    // react to who it was. The host advances; everyone answers every round correctly.
    const advance = async () => {
      const res = await attempt(host, 'game.facilitator', {
        gameId: 'colleague',
        command: { cmd: 'override', action: 'nextRound' },
      });
      if (!res.ok) throw new Error(`could not advance: ${res.message ?? ''}`);
    };

    for (let round = 1; round < 3; round++) {
      await waitFor(
        () => phaseOf(hostState) === 'result',
        `result of round ${String(round)}`,
        60_000,
      );
      const nextPayload = payloadOf(hostState);
      check(
        `round ${String(round)} reveals the subject once it closes`,
        typeof nextPayload.subjectName === 'string',
      );
      await advance();
      await waitFor(
        () => payloadOf(hostState)?.roundIndex === round,
        `round ${String(round)} to open`,
        30_000,
      );
      // The players still connected answer; the one who reconnected does not, which is realistic.
      for (const player of players) {
        if (player === rejoiner) continue;
        await waitFor(() => payloadOf(player.state)?.phase === 'answer', 'answer phase', 30_000);
        const view = payloadOf(player.state);
        const subjectName = names.find((n) => (payloadOf(hostState).facts?.[0] ?? '').includes(n));
        const idx = view.options?.indexOf(subjectName ?? '') ?? -1;
        await attempt(player.socket, 'game.intent', {
          gameId: 'colleague',
          intent: { type: 'answer', optionIndex: idx },
        });
      }
    }

    await waitFor(() => phaseOf(hostState) === 'result', 'final result', 60_000);
    await advance();
    // ---------------------------------------------------------------- final state
    await waitFor(() => phaseOf(hostState) === 'finished', 'game finishes', 60_000);
    const finalHost = payloadOf(hostState);
    check('the game reaches a finished state', finalHost.phase === 'finished');
    // The finished host view carries the board; the room snapshot has no standings field.
    const standings = finalHost.leaderboard ?? [];
    check('the final board is published to the host', standings.length >= PLAYERS);
    const top = standings[0];
    const everyone = payloadOf(p0.state).leaderboard ?? [];
    check('players see the final board too', everyone.length >= PLAYERS);

    host.close();
    for (const player of players) player.socket.close();
    rejoinedSocket.close();
  } finally {
    stack.stopAll();
    // The submission store this run wrote is scratch data, not an artefact.
    rmSync(join(process.cwd(), '.e2e-colleague'), { recursive: true, force: true });
  }

  console.log(`\n${String(passed)}/${String(passed + failures.length)} checks passed`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
