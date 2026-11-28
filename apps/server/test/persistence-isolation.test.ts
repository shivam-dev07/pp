import { describe, expect, it } from 'vitest';

import { envSchema } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { createMetrics } from '../src/lib/metrics.js';
import { RoomManager } from '../src/rooms/room-manager.js';
import { SnapshotService } from '../src/rooms/snapshot-service.js';
import { MemorySnapshotStore } from '../src/rooms/snapshot-store.js';

import { connect, createRoom, joinRoom, send, startServer, viewer } from './harness.js';

const env = envSchema.parse({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

function makeService(manager: RoomManager, store: MemorySnapshotStore) {
  return new SnapshotService({
    manager,
    store,
    log: createLogger(env),
    metrics: createMetrics(),
    ttlSeconds: 3600,
  });
}

describe('snapshot persistence', () => {
  it('flushes dirty rooms and restores them into a fresh manager', async () => {
    const store = new MemorySnapshotStore();
    const m1 = new RoomManager({ secret: 'snapshot-secret-0123456789', sessionTtlSeconds: 3600 });
    const svc1 = makeService(m1, store);

    const created = m1.create({ hostName: 'Screen' });
    if (!created.ok) throw new Error('create failed');
    m1.join({ code: created.room.code, name: 'Ada' });
    m1.join({ code: created.room.code, name: 'Bo' });

    expect(m1.dirtyCodes().length).toBe(1);
    expect(await svc1.flushNow()).toBe(1);
    expect(m1.dirtyCodes()).toEqual([]);

    // Simulate a restart: brand-new manager, same store.
    const m2 = new RoomManager({ secret: 'snapshot-secret-0123456789', sessionTtlSeconds: 3600 });
    const svc2 = makeService(m2, store);
    const restored = await svc2.restore();

    expect(restored).toBe(1);
    const room = m2.get(created.room.code);
    expect(room?.members.size).toBe(3);
    expect([...(room?.members.values() ?? [])].map((m) => m.name)).toEqual(['Screen', 'Ada', 'Bo']);
    // Restored rooms start with everyone offline: clients must reconnect.
    expect([...(room?.members.values() ?? [])].every((m) => !m.connected)).toBe(true);
  });

  it('skips ended rooms on restore and drops them from the store', async () => {
    const store = new MemorySnapshotStore();
    const m1 = new RoomManager({ secret: 'snapshot-secret-0123456789', sessionTtlSeconds: 3600 });
    const svc1 = makeService(m1, store);
    const live = m1.create({});
    const ended = m1.create({});
    if (!live.ok || !ended.ok) throw new Error('create failed');
    m1.markEnded(ended.room.code);
    expect(await svc1.flushNow()).toBe(2);
    expect(await store.loadAll()).toHaveLength(2);

    const m2 = new RoomManager({ secret: 'snapshot-secret-0123456789', sessionTtlSeconds: 3600 });
    const svc2 = makeService(m2, store);
    expect(await svc2.restore()).toBe(1);
    expect(m2.get(live.room.code)).toBeDefined();
    expect(m2.get(ended.room.code)).toBeUndefined();
    expect((await store.loadAll()).map((r) => r.code)).toEqual([live.room.code]);
  });

  it('removes a deleted room on the next flush', async () => {
    const store = new MemorySnapshotStore();
    let clock = 1_000_000;
    const m = new RoomManager({
      secret: 'snapshot-secret-0123456789',
      sessionTtlSeconds: 3600,
      idleTtlMs: 1000,
      now: () => clock,
    });
    const svc = makeService(m, store);
    const created = m.create({});
    if (!created.ok) throw new Error('create failed');
    await svc.flushNow();
    expect(await store.loadAll()).toHaveLength(1);
    // TTL eviction removes the room from memory; the next flush must delete its snapshot too, or a
    // restart would resurrect a dead room from stale state.
    clock += 5000;
    expect(m.cleanup()).toEqual([created.room.code]);
    await svc.flushNow();
    expect(await store.loadAll()).toHaveLength(0);
  });
});

describe('cross-room isolation', () => {
  it('never delivers one room state to a member of another room', async () => {
    const s = await startServer();
    const hostA = await connect(s.url);
    const roomA = await createRoom(hostA);
    const hostB = await connect(s.url);
    const roomB = await createRoom(hostB);
    expect(roomA.code).not.toBe(roomB.code);

    const aFrames: string[] = [];
    hostA.on('message', (m: { t: string; payload: unknown }) =>
      aFrames.push(JSON.stringify(m.payload)),
    );
    const bFrames: string[] = [];
    hostB.on('message', (m: { t: string; payload: unknown }) =>
      bFrames.push(JSON.stringify(m.payload)),
    );

    const pB = await connect(s.url);
    await joinRoom(pB, roomB.code, 'OnlyInB');
    await new Promise((r) => setTimeout(r, 200));

    expect(aFrames.join()).not.toContain('OnlyInB');
    expect(bFrames.join()).toContain('OnlyInB');
    expect(aFrames.join()).not.toContain(roomB.code);
    await s.stop();
  });

  it('a token from room A cannot resume a seat in room B', async () => {
    const s = await startServer();
    const hostA = await connect(s.url);
    const roomA = await createRoom(hostA);
    const hostB = await connect(s.url);
    const roomB = await createRoom(hostB);

    const ack = await joinRoom(hostB, roomB.code, 'Bee');
    expect(ack.ok).toBe(true);
    const other = await connect(s.url);
    const res = await joinRoom(other, roomB.code, 'Mallory', { sessionToken: roomA.token });
    // A foreign token is ignored for resume, and the requested name is honoured instead.
    expect(res.ok).toBe(true);
    expect(res.resumed).toBe(false);
    expect(res.playerId).not.toBe(roomA.playerId);
    await s.stop();
  });

  it('does not leak the facilitator PIN between rooms', async () => {
    const s = await startServer();
    const hostA = await connect(s.url);
    const roomA = await createRoom(hostA);
    const hostB = await connect(s.url);
    const roomB = await createRoom(hostB);
    const view = viewer(hostB);
    await send(hostB, 'state.requestSnapshot', { knownVersion: 0 });
    const snap = await view.wait(() => true);
    expect(snap.room.code).toBe(roomB.code);
    expect(snap.room.settings.facilitatorPin).toBe(roomB.pin);
    expect(roomB.pin === roomA.pin && roomB.code !== roomA.code ? 'possible' : 'ok').toBe('ok');
    await s.stop();
  });
});

describe('HTTP endpoints', () => {
  it('exposes a public room lookup for the join screen', async () => {
    const s = await startServer();
    const host = await connect(s.url);
    const room = await createRoom(host);
    const ok = await s.app.inject({ method: 'GET', url: `/api/rooms/${room.code.toLowerCase()}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      ok: true,
      room: { code: room.code, status: 'lobby', players: 1 },
    });
    const missing = await s.app.inject({ method: 'GET', url: '/api/rooms/ZZZZ' });
    expect(missing.statusCode).toBe(404);
    await s.stop();
  });

  it('reports readiness with in-memory degraded mode visible', async () => {
    const s = await startServer();
    const res = await s.app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ready', redis: 1, degraded: null });
    await s.stop();
  });
});
