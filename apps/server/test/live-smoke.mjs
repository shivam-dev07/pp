/**
 * Live smoke test against a running server: creates a room, joins with a player, refreshes
 * (reconnect), kicks, and locks. Proves the shipped `dist` build behaves like the test harness.
 *
 * Usage: node test/live-smoke.mjs http://127.0.0.1:3999
 */
import { io } from 'socket.io-client';

const url = process.argv[2] ?? 'http://127.0.0.1:3999';
const makeEnvelope = (t, payload, opId) => ({ v: 1, ...(opId ? { opId } : {}), t, payload });

let failures = 0;
function check(label, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${label}${extra ? ` :: ${extra}` : ''}`);
  if (!cond) failures += 1;
}

function connect(clientUrl) {
  return new Promise((resolve, reject) => {
    const s = io(clientUrl, { transports: ['websocket'], reconnection: false, forceNew: true });
    s.once('connect', () => {
      resolve(s);
    });
    s.once('connect_error', reject);
    setTimeout(() => {
      reject(new Error('connect timeout'));
    }, 4000);
  });
}

const uuid = () => crypto.randomUUID();

function call(socket, type, payload) {
  const opId = uuid();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`ack timeout ${type}`));
    }, 5000);
    const onAck = (ack) => {
      if (ack.opId !== opId) return;
      clearTimeout(timer);
      socket.off('ack', onAck);
      socket.off('message', onMsg);
      resolve(ack);
    };
    const onMsg = (m) => {
      if (m.t !== 'error') return;
      clearTimeout(timer);
      socket.off('ack', onAck);
      socket.off('message', onMsg);
      resolve({ ok: false, ...m.payload });
    };
    socket.on('ack', onAck);
    socket.on('message', onMsg);
    socket.emit('message', makeEnvelope(type, payload, opId));
  });
}

/** Applies snapshots + deltas exactly like the browser client. */
function trackView(socket) {
  const view = { snap: null };
  socket.on('message', (msg) => {
    if (msg.t === 'state.snapshot') view.snap = msg.payload;
    if (msg.t === 'state.delta' && view.snap) {
      if (msg.payload.fromVersion !== view.snap.room.stateVersion) return;
      for (const p of msg.payload.patches) {
        const parts = p.path.split('.');
        let cursor = view.snap;
        for (const key of parts.slice(0, -1)) cursor = cursor[key];
        cursor[parts.at(-1)] = p.value;
      }
    }
  });
  return view;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const host = await connect(url);
const hostView = trackView(host);
const created = await call(host, 'room.create', { hostName: 'Live Screen' });
check('room created', created.ok === true, created.roomCode);
const code = created.roomCode;

const player = await connect(url);
const playerView = trackView(player);
const joined = await call(player, 'room.join', { code, name: 'Smoke Player' });
check('player joined', joined.ok === true);
check(
  'player got a token',
  typeof joined.sessionToken === 'string' && joined.sessionToken.length > 20,
);

await sleep(200);
check(
  'host sees 2 players',
  hostView.snap?.room.players.length === 2,
  JSON.stringify(hostView.snap?.room.players.map((p) => p.name)),
);
check('player cannot see PIN', playerView.snap?.room.settings.facilitatorPin === undefined);
check('host can see PIN', /^\d{4}$/.test(hostView.snap?.room.settings.facilitatorPin ?? ''));

// Simulated refresh: drop the socket, reconnect with the stored token.
player.close();
await sleep(200);
const player2 = await connect(url);
const player2View = trackView(player2);
const resumed = await call(player2, 'room.join', {
  code,
  name: 'ignored',
  sessionToken: joined.sessionToken,
});
check(
  'refresh resumes same seat',
  resumed.ok === true && resumed.resumed === true && resumed.playerId === joined.playerId,
);
await sleep(200);
check('resumed player sees the lobby', player2View.snap?.room.players.length === 2);

// Kick from the host. The client listens before the intent: a fatal error can arrive in the same
// tick as the broadcast, so a listener attached afterwards would miss it.
const kickedErrPromise = new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), 3000);
  player2.on('message', (m) => {
    if (m.t === 'error') {
      clearTimeout(t);
      resolve(m.payload);
    }
  });
});
const kick = await call(host, 'player.kick', { playerId: joined.playerId });
check('host can kick', kick.ok === true);
const kickedErr = await kickedErrPromise;
check('kicked client told why', kickedErr?.code === 'KICKED', JSON.stringify(kickedErr));

// Reconnect attempt is refused after a kick.
const afterKick = await call(player2, 'room.join', {
  code,
  name: 'Smoke Player',
  sessionToken: joined.sessionToken,
});
check(
  'kicked seat cannot resume',
  afterKick.ok === false && afterKick.code === 'KICKED',
  afterKick.code,
);

await sleep(200);
check('host sees 1 player after kick', hostView.snap?.room.players.length === 1);

const locked = await call(host, 'room.lock', { locked: true });
check('host can lock', locked.ok === true);

const late = await connect(url);
const lateJoin = await call(late, 'room.join', { code, name: 'Late' });
check(
  'locked room refuses new joins',
  lateJoin.ok === false && lateJoin.code === 'ROOM_LOCKED',
  lateJoin.code,
);

// Bad input is rejected, not crashed on.
const bad = await call(host, 'room.join', { code: '!!!', name: '' });
check('malformed intent rejected', bad.ok === false);

for (const s of [host, player2, late]) s.close();
console.log(failures === 0 ? '\nALL LIVE CHECKS PASSED' : `\n${failures} LIVE CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
