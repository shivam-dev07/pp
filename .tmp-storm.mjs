/**
 * Replicate the chaos storm exactly - fill 200, drop all, return all - and time each phase, to find
 * where the 8 s goes.
 */
import { io } from 'socket.io-client';

const BASE = process.env.BASE ?? 'http://127.0.0.1:4000';

const send = (socket, type, payload) =>
  new Promise((resolve, reject) => {
    const opId = `storm-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const timer = setTimeout(() => reject(new Error(`timeout ${type}`)), 90000);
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
      reject(new Error(`${frame.payload.code}: ${frame.payload.message}`));
    };
    socket.on('ack', onAck);
    socket.on('message', onMsg);
    socket.emit('message', { v: 1, t: type, opId, payload });
  });

const connect = async () => {
  const s = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((res, rej) => {
    s.once('connect', res);
    s.once('connect_error', (e) => rej(new Error(e.message)));
    setTimeout(() => rej(new Error('connect timeout')), 30000);
  });
  return s;
};

const joinRoom = async (code, name) => {
  const socket = await connect();
  const ack = await send(socket, 'room.join', { code, name });
  return { socket, playerId: ack.playerId };
};

const N = 200;

const hostSocket = await connect();
const created = await send(hostSocket, 'room.create', { hostName: 'Storm Host' });
const code = created.roomCode;
console.log('room:', code);

// Fill, in waves, like the real scenario.
let t0 = Date.now();
const sockets = [];
for (let wave = 0; wave < N; wave += 50) {
  const batch = await Promise.all(
    Array.from({ length: Math.min(50, N - wave) }, (_, i) =>
      joinRoom(code, `Storm${String(wave + i)}`),
    ),
  );
  sockets.push(...batch.map((b) => b.socket));
}
console.log(`fill ${N} (50/wave):     ${Date.now() - t0} ms`);

// The storm: drop every connection at once.
t0 = Date.now();
for (const s of sockets) s.disconnect();
console.log(`disconnect ${N}:          ${Date.now() - t0} ms (issued)`);

await new Promise((r) => setTimeout(r, 1500));

// The return.
t0 = Date.now();
const returned = await Promise.all(
  Array.from({ length: N }, (_, i) => joinRoom(code, `Storm${String(i)}`)),
);
console.log(`RETURN ${N}:             ${Date.now() - t0} ms`);

// How many did the server actually seat?
const snap = await send(hostSocket, 'state.requestSnapshot', {});
console.log('players in room now:', snap.room?.players?.length);

for (const r of returned) r.socket.disconnect();
hostSocket.disconnect();
process.exit(0);
