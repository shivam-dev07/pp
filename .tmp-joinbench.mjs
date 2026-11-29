/**
 * Isolate the concurrent-join cost: how long do N simultaneous joins to one room take, and does it
 * scale linearly or quadratically with N?
 */
import { io } from 'socket.io-client';

const BASE = process.env.BASE ?? 'http://127.0.0.1:4000';

const send = (socket, type, payload) =>
  new Promise((resolve, reject) => {
    const opId = `bench-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const timer = setTimeout(() => reject(new Error(`timeout ${type}`)), 60000);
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

const host = await connect();
const created = await send(host, 'room.create', { hostName: 'Bench Host' });
console.log('room:', created.roomCode);

for (const n of [10, 25, 50, 100, 200]) {
  const sockets = await Promise.all(Array.from({ length: n }, () => connect()));
  const t0 = Date.now();
  await Promise.all(
    sockets.map((s, i) =>
      send(s, 'room.join', { code: created.roomCode, name: `B${String(n)}-${String(i)}` }),
    ),
  );
  const ms = Date.now() - t0;
  const perJoin = (ms / n).toFixed(1);
  console.log(
    `n=${String(n).padStart(3)}  total ${String(ms).padStart(6)} ms   per join ${perJoin} ms`,
  );
  for (const s of sockets) s.disconnect();
  await new Promise((r) => setTimeout(r, 700));
}

host.disconnect();
process.exit(0);
