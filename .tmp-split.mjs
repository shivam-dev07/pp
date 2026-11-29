/** Split the storm's 8 s into "opening 200 sockets" vs "the 200 joins on top of them". */
import { io } from 'socket.io-client';

const BASE = process.env.BASE ?? 'http://127.0.0.1:4000';

const send = (socket, type, payload) =>
  new Promise((resolve, reject) => {
    const opId = `split-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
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

const N = 200;

const host = await connect();
const created = await send(host, 'room.create', { hostName: 'Split Host' });
const code = created.roomCode;
console.log('room:', code);

// Phase 1: open N sockets and leave them connected, as the storm does before it "returns".
let t0 = Date.now();
const sockets = await Promise.all(Array.from({ length: N }, () => connect()));
console.log(`open ${N} sockets:      ${Date.now() - t0} ms`);

// Phase 2: the joins on top of those live sockets.
t0 = Date.now();
await Promise.all(sockets.map((s, i) => send(s, 'room.join', { code, name: `S${String(i)}` })));
console.log(`join ${N} on live sockets: ${Date.now() - t0} ms`);

// Phase 3: a fresh socket + join each, which is what joinRoom actually does.
for (const s of sockets) s.disconnect();
await new Promise((r) => setTimeout(r, 500));

t0 = Date.now();
const fresh = await Promise.all(Array.from({ length: N }, () => connect()));
const connectMs = Date.now() - t0;
t0 = Date.now();
await Promise.all(fresh.map((s, i) => send(s, 'room.join', { code, name: `F${String(i)}` })));
const joinMs = Date.now() - t0;
console.log(
  `fresh connect+join:     ${connectMs + joinMs} ms  (connect ${connectMs} ms + join ${joinMs} ms)`,
);

for (const s of fresh) s.disconnect();
host.disconnect();
process.exit(0);
