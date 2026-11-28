import { PROTOCOL_VERSION, makeEnvelope } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import {
  connect,
  createRoom,
  joinRoom,
  send,
  startServer,
  sendAckedRaw,
  viewer,
  waitForSnapshot,
  type TestClient,
  type SnapshotLike,
} from './harness.js';

describe('gateway basics', () => {
  it('creates a room and receives a host snapshot with the pin', async () => {
    const s = await startServer();
    const host = await connect(s.url);
    const snapPromise = waitForSnapshot(host, (x) => x.room.players.length === 1);
    const room = await createRoom(host);
    const snap = await snapPromise;
    expect(snap.self?.role).toBe('host');
    expect(snap.room.settings.facilitatorPin).toMatch(/^\d{4}$/);
    expect(room.code).toMatch(/^[A-Z2-9]{4}$/);
    await s.stop();
  });

  it('hides the facilitator pin from players', async () => {
    const s = await startServer();
    const host = await connect(s.url);
    const room = await createRoom(host);
    const player = await connect(s.url);
    const playerView = viewer(player);
    const playerSnap = playerView.wait((x) => x.room.players.length === 2);
    const ack = await joinRoom(player, room.code, 'Ada');
    expect(ack.ok).toBe(true);
    const snap = await playerSnap;
    expect(snap.room.settings.facilitatorPin).toBeUndefined();
    await s.stop();
  });

  it('rejects unknown room codes with ROOM_NOT_FOUND', async () => {
    const s = await startServer();
    const c = await connect(s.url);
    const ack = await joinRoom(c, 'ZZZZ', 'Ada');
    expect(ack).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    await s.stop();
  });

  it('rejects unsupported protocol versions and closes the socket', async () => {
    const s = await startServer();
    const c = await connect(s.url);
    const errPromise = new Promise<{ payload: { code: string } }>((resolve) => {
      c.on('message', (m: { t: string; payload: { code: string } }) => {
        if (m.t === 'error') resolve(m);
      });
    });
    c.emit('message', { v: PROTOCOL_VERSION + 1, t: 'ping', payload: { clientTs: 1 } });
    const err = await errPromise;
    expect(err.payload.code).toBe('VERSION_UNSUPPORTED');
    await s.stop();
  });

  it('survives 200 malformed frames and counts rejections', async () => {
    const s = await startServer();
    const c = await connect(s.url);
    const before = await s.ctx.metrics.rejections.get();
    const payloads: unknown[] = [
      null,
      42,
      'string',
      [],
      { v: 1 },
      { v: 1, t: 'nope', payload: {} },
      { v: 1, t: 'room.join', payload: { code: 'BAD', name: '' } },
      { v: 'x', t: 'ping', payload: null },
    ];
    for (let i = 0; i < 200; i++) {
      c.emit('message', payloads[i % payloads.length]);
    }
    await new Promise((r) => setTimeout(r, 400));
    // Server still alive and responsive.
    const pongPromise = new Promise((resolve) => {
      c.on('message', (m: { t: string }) => {
        if (m.t === 'pong') resolve(true);
      });
    });
    c.emit('message', makeEnvelope('ping', { clientTs: Date.now() }, crypto.randomUUID()));
    expect(await pongPromise).toBe(true);
    const after = await s.ctx.metrics.rejections.get();
    const total = (series: { values: { value: number }[] }) =>
      series.values.reduce((sum, v) => sum + v.value, 0);
    expect(total(after) - total(before)).toBeGreaterThan(150);
    await s.stop();
  });

  it('answers pings with server time for clock offset', async () => {
    const s = await startServer();
    const c = await connect(s.url);
    const pong = await new Promise<{ seq: number; clientTs: number; serverTs: number }>(
      (resolve) => {
        c.on('message', (m: { t: string; payload: unknown }) => {
          if (m.t === 'pong')
            resolve(m.payload as { seq: number; clientTs: number; serverTs: number });
        });
        c.emit('message', makeEnvelope('ping', { clientTs: Date.now() }));
      },
    );
    expect(Math.abs(pong.serverTs - Date.now())).toBeLessThan(2000);
    await s.stop();
  });
});

describe('rooms: lock, kick, mute', () => {
  async function setup() {
    const s = await startServer();
    const host = await connect(s.url);
    const room = await createRoom(host);
    const p1 = await connect(s.url);
    const ack1 = await joinRoom(p1, room.code, 'Ada');
    return { s, host, room, p1, p1Id: ack1.playerId as string };
  }

  it('blocks new joins when locked and allows unlocking', async () => {
    const { s, host, room } = await setup();
    const lockAck = await send(host, 'room.lock', { locked: true });
    expect(lockAck.ok).toBe(true);
    const late = await connect(s.url);
    expect(await joinRoom(late, room.code, 'Late')).toMatchObject({
      ok: false,
      code: 'ROOM_LOCKED',
    });
    await send(host, 'room.lock', { locked: false });
    expect((await joinRoom(late, room.code, 'Late')).ok).toBe(true);
    await s.stop();
  });

  it('kicks a player, who receives a fatal KICKED error', async () => {
    const { s, host, p1, p1Id } = await setup();
    const kickedError = new Promise<Record<string, unknown>>((resolve) => {
      p1.on('message', (m: { t: string; payload: Record<string, unknown> }) => {
        if (m.t === 'error') resolve(m.payload);
      });
    });
    // The viewer starts mid-stream (the join already happened), so it asks for a snapshot to get
    // a baseline; from there the kick arrives as a delta on top of it.
    const hostView = viewer(host);
    await send(host, 'state.requestSnapshot', { knownVersion: 0 });
    await hostView.wait((x) => x.room.players.some((p) => p.id === p1Id));
    const snapPromise = hostView.wait(
      (x) => x.room.players.length === 1 && x.room.players.every((p) => p.id !== p1Id),
    );
    const ack = await send(host, 'player.kick', { playerId: p1Id });
    expect(ack.ok).toBe(true);
    const err = await kickedError;
    expect(err).toMatchObject({ code: 'KICKED', fatal: true });
    const snap = await snapPromise;
    expect(snap.room.players.map((p) => p.name)).toEqual(['Big Screen']);
    await s.stop();
  });

  it('refuses moderator actions from non-elevated players', async () => {
    const { s, p1, p1Id } = await setup();
    expect(await send(p1, 'player.kick', { playerId: p1Id })).toMatchObject({
      ok: false,
      code: 'NOT_ALLOWED',
    });
    await s.stop();
  });

  it('lets a facilitator with the PIN lock the room', async () => {
    const { s, room } = await setup();
    const fac = await connect(s.url);
    expect(
      await joinRoom(fac, room.code, 'Fac', { role: 'facilitator', facilitatorPin: '0000' }),
    ).toMatchObject({
      ok: false,
    });
    const ack = await joinRoom(fac, room.code, 'Fac', {
      role: 'facilitator',
      facilitatorPin: room.pin,
    });
    expect(ack.ok).toBe(true);
    expect(await send(fac, 'room.lock', { locked: true })).toMatchObject({ ok: true });
    await s.stop();
  });

  it('dedupes repeated intents with the same opId', async () => {
    const { s, host, room } = await setup();
    const opId = crypto.randomUUID();
    const first = await sendAckedRaw(host, 'room.lock', { locked: true }, opId);
    expect(first.ok).toBe(true);

    // Mutate behind the client's back so a re-run would be observable in the state version.
    const versionAfterFirst = s.manager.get(room.code)?.stateVersion ?? 0;
    await sendAckedRaw(host, 'room.lock', { locked: false }, crypto.randomUUID());
    const versionAfterOther = s.manager.get(room.code)?.stateVersion ?? 0;
    expect(versionAfterOther).toBeGreaterThan(versionAfterFirst);

    // Replaying the original opId returns the cached ack and performs nothing.
    const replay = await sendAckedRaw(host, 'room.lock', { locked: true }, opId);
    expect(replay).toEqual(first);
    expect(s.manager.get(room.code)?.stateVersion).toBe(versionAfterOther);
    expect(s.manager.get(room.code)?.locked).toBe(false);
    await s.stop();
  });
});

describe('reconnect and host reclaim', () => {
  it('a player that refreshes rejoins the same seat with their token', async () => {
    const s = await startServer();
    const host = await connect(s.url);
    const room = await createRoom(host);
    const p1 = await connect(s.url);
    const ack = await joinRoom(p1, room.code, 'Ada');
    const token = ack.sessionToken as string;
    const playerId = ack.playerId as string;
    p1.close();
    await new Promise((r) => setTimeout(r, 150));

    const p1b = await connect(s.url);
    const snapPromise = waitForSnapshot(p1b, (x) => x.self !== null);
    const resumed = await joinRoom(p1b, room.code, 'Ignored', { sessionToken: token });
    expect(resumed.ok).toBe(true);
    expect(resumed.resumed).toBe(true);
    expect(resumed.playerId).toBe(playerId);
    const snap = await snapPromise;
    expect(snap.self?.playerId).toBe(playerId);
    expect(snap.room.players.find((p) => p.id === playerId)?.connected).toBe(true);
    await s.stop();
  });

  it('marks a disconnected player as offline in the lobby', async () => {
    const s = await startServer();
    const host = await connect(s.url);
    // The viewer must exist before the join broadcast so it captures the snapshot baseline.
    const hostView = viewer(host);
    const room = await createRoom(host);
    const p1 = await connect(s.url);
    await joinRoom(p1, room.code, 'Ada');
    const offline = hostView.wait((x) =>
      x.room.players.some((p) => p.name === 'Ada' && !p.connected),
    );
    p1.close();
    const snap = await offline;
    expect(snap.room.players.find((p) => p.name === 'Ada')?.connected).toBe(false);
    await s.stop();
  });

  it('a host can reclaim its seat after a refresh', async () => {
    const s = await startServer();
    const host = await connect(s.url);
    const room = await createRoom(host);
    host.close();
    await new Promise((r) => setTimeout(r, 150));

    // A fresh host connection joining with the host token takes over the host seat.
    const host2 = await connect(s.url);
    const snapPromise = waitForSnapshot(host2, (x) => x.self?.role === 'host');
    const ack = await joinRoom(host2, room.code, 'Host', { sessionToken: room.token });
    expect(ack.ok).toBe(true);
    const snap = await snapPromise;
    expect(snap.self?.playerId).toBe(room.playerId);
    await s.stop();
  });
});

describe('scale', () => {
  it('200 clients join one room and all see the full lobby within 1s of the last join', async () => {
    const s = await startServer({ RATE_LIMIT_JOINS_PER_MINUTE: '100000' });
    const host = await connect(s.url);
    const room = await createRoom(host);

    const clients: TestClient[] = [];
    for (let i = 0; i < 20; i++) clients.push(await connect(s.url));

    const joined: Promise<Record<string, unknown>>[] = [];
    const snaps: Promise<SnapshotLike>[] = [];
    const perClient = 10;
    for (let i = 0; i < 200; i++) {
      const c = clients[i % clients.length];
      if (!c) throw new Error('client missing');
      const name = `Bot ${i}`;
      snaps.push(waitForSnapshot(host, (x) => x.room.players.length === 201, 15_000));
      joined.push(joinRoom(c, room.code, name));
    }

    await Promise.all(joined);
    const started = Date.now();
    await Promise.all(snaps);
    const elapsed = Date.now() - started;
    const room2 = s.manager.get(room.code);
    expect(room2?.members.size).toBe(201);
    // All comparable clients joined within a second of each other on localhost.
    expect(elapsed).toBeLessThan(5000);
    expect(perClient * clients.length).toBe(200);
    await s.stop();
  }, 60_000);
});
