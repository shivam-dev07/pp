import console from 'node:console';
import { performance } from 'node:perf_hooks';
import { setInterval, clearInterval } from 'node:timers';

import { init, restore, tick, present, input, view, command, start } from './engine.js';
const active = new WeakMap();
export function hasConsole(room) {
  return active.has(room) || !!room.consoleSave;
}
export function consoleRequest(room, p, m, id) {
  let e = active.get(room);
  if (!e && room.consoleSave) e = open(room, restore(room.consoleSave));
  if (p.seat === 0) {
    if (!e && m.action === 'open' && m.g === 5)
      e = open(room, init(parseInt(id().replaceAll('-', '').slice(0, 8), 16), id()));
    if (e && m.action === 'close' && m.id === e.s.matchId) {
      e.stop(true);
      return {};
    }
  }
  return e ? { id: e.s.matchId, console: true } : {};
}
function open(room, s) {
  const sockets = new Map(),
    photos = new Map();
  const e = {
    s,
    sockets,
    photos,
    stop(clear = false) {
      active.delete(room);
      if (clear) {
        delete room.consoleSave;
        e.save?.();
      }
      for (const socket of sockets.values()) socket.disconnect(true);
      photos.clear();
    },
  };
  active.set(room, e);
  room.consoleSave = JSON.stringify(s);
  return e;
}
export function attachConsole(
  io,
  manager,
  save = (_room) => undefined,
  measure = (_ms) => undefined,
) {
  const ns = io.of('/mela');
  ns.use((socket, next) => {
    const { token, id } = socket.handshake.auth || {};
    const v = typeof token === 'string' && manager.verifyToken(token);
    const room = v?.ok && manager.get(v.claims.r),
      p = room?.members?.get(v.claims.p);
    const e = active.get(room);
    if (!e || id !== e.s.matchId || !p?.connected || p.kicked)
      return next(Error('Seat unavailable'));
    socket.data = { room, p, e };
    next();
  });
  ns.on('connection', (socket) => {
    const { room, p, e } = socket.data,
      { s, sockets, photos } = e,
      host = p.seat === 0 || p.isFacilitator;
    const old = sockets.get(p.id);
    sockets.set(p.id, socket);
    if (old) {
      old.emit('replaced');
      old.disconnect(true);
    }
    if (!host && !present(s, p.id, p.name, true)) {
      socket.emit('full');
      socket.disconnect(true);
      return;
    }
    let budget = 45,
      last = performance.now(),
      photoTime = -Infinity;
    const send = () => socket.emit('state', view(s, host ? null : p.id));
    socket.on('disconnect', () => {
      if (sockets.get(p.id) !== socket) return;
      sockets.delete(p.id);
      if (!host) present(s, p.id, p.name, false);
    });
    socket.on('act', (m) => {
      if (!m || typeof m !== 'object' || sockets.get(p.id) !== socket || !p.connected || p.kicked)
        return;
      const now = performance.now();
      budget = Math.min(45, budget + (now - last) * 0.04);
      last = now;
      if (budget < 1) return;
      budget--;
      if (m.matchId !== s.matchId || m.roundId !== s.roundId || !Number.isSafeInteger(m.seq))
        return;
      if (host) {
        if (m.seq <= (socket.data.seq || 0)) return;
        socket.data.seq = m.seq;
        if (m.op === 'kick' && s.players.some((x) => x.id === m.target)) {
          manager.kick(room.code, m.target, { ban: false });
          sockets.get(m.target)?.disconnect(true);
          photos.delete(m.target);
        } else if (m.op === 'remove') {
          photos.delete(m.target);
          sockets.get(room.hostId)?.emit('photo', { id: m.target });
        } else if (m.op === 'start' && ['menu', 'awards'].includes(s.phase)) start(s, m.game);
        else command(s, m.op, m.target);
        if (!s.photos) {
          for (const id of photos.keys()) sockets.get(room.hostId)?.emit('photo', { id });
          photos.clear();
        }
      } else if (
        m.op === 'photo' &&
        s.photos &&
        now - photoTime > 3000 &&
        typeof m.url === 'string' &&
        m.url.length < 45000 &&
        /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(m.url)
      ) {
        photos.set(p.id, m.url);
        photoTime = now;
        sockets.get(room.hostId)?.emit('photo', { id: p.id, url: m.url });
      } else if (input(s, p.id, m) && s.launch !== undefined) {
        sockets.get(room.hostId)?.emit('launch', s.launch);
        delete s.launch;
      }
    });
    if (p.seat === 0) for (const [id, url] of photos) socket.emit('photo', { id, url });
    send();
  });
  let time = performance.now(),
    acc = 0,
    count = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    acc += Math.min(120, now - time);
    time = now;
    while (acc >= 1000 / 60) {
      acc -= 1000 / 60;
      count++;
      for (const room of manager.all()) {
        const e = active.get(room);
        if (!e) continue;
        try {
          const { s, sockets } = e;
          e.save = () => save(room);
          if (room.status !== 'lobby') {
            e.stop(true);
            continue;
          }
          const a = performance.now();
          tick(s);
          measure(performance.now() - a);
          if (s.empty >= 36000 && s.players.length) {
            e.stop(true);
            manager.end(room.code);
            continue;
          }
          const key = [s.phase, s.roundId, s.paused].join('/');
          if (e.key !== key || count % 300 === 0) {
            if (s.leader) room.lastActivityAt = Date.now();
            e.key = key;
            room.consoleSave = JSON.stringify(s);
            save(room);
          }
          if (count % 3 === 0) {
            for (const [id, socket] of sockets) {
              const p = room.members.get(id);
              if (!p?.connected || p.kicked) {
                socket.disconnect(true);
                continue;
              }
              if (p.seat === 0 || p.isFacilitator)
                socket.volatile.emit('state', { ...view(s, null), hostSeq: socket.data.seq || 0 });
              else if (count % 12 === 0) socket.volatile.emit('state', view(s, id));
            }
          }
        } catch (error) {
          console.error('Console room paused', room.code, String(error));
          e.s.paused = true;
        }
      }
    }
  }, 1000 / 60);
  timer.unref();
  return () => {
    clearInterval(timer);
    for (const room of manager.all()) active.get(room)?.stop();
  };
}
