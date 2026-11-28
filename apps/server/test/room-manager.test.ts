import { describe, expect, it } from 'vitest';

import { RoomManager, deserializeRoom, serializeRoom } from '../src/rooms/room-manager.js';

const SECRET = 'unit-test-secret-at-least-16-chars';

function makeManager(overrides: Partial<ConstructorParameters<typeof RoomManager>[0]> = {}) {
  let clock = 1_000_000;
  const manager = new RoomManager({
    sessionTtlSeconds: 3600,
    secret: SECRET,
    now: () => clock,
    ...overrides,
  });
  return { manager, tick: (ms: number) => (clock += ms) };
}

describe('room manager — create', () => {
  it('creates a lobby with a host seat and a facilitator PIN', () => {
    const { manager } = makeManager();
    const created = manager.create({ hostName: 'Big Screen' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.room.status).toBe('lobby');
    expect(created.host.seat).toBe(0);
    expect(created.facilitatorPin).toMatch(/^\d{4}$/);
    expect(created.token).toBeTruthy();
    expect(manager.get(created.room.code)).toBeDefined();
  });

  it('never reuses an active code', () => {
    const { manager } = makeManager();
    const codes = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const r = manager.create({});
      if (r.ok) codes.add(r.room.code);
    }
    expect(codes.size).toBe(50);
  });

  it('clamps maxPlayers to the configured cap', () => {
    const { manager } = makeManager({ maxPlayers: 10 });
    const r = manager.create({ maxPlayers: 999 });
    expect(r.ok && r.room.maxPlayers).toBe(10);
  });
});

describe('room manager — join', () => {
  it('rejects unknown and malformed codes', () => {
    const { manager } = makeManager();
    expect(manager.join({ code: 'ZZZZ', name: 'Ada' })).toMatchObject({
      ok: false,
      code: 'ROOM_NOT_FOUND',
    });
    expect(manager.join({ code: 'OO11', name: 'Ada' })).toMatchObject({
      ok: false,
      code: 'ROOM_NOT_FOUND',
    });
  });

  it('accepts lowercase codes and assigns increasing seats', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    const a = manager.join({ code: created.room.code.toLowerCase(), name: 'Ada' });
    const b = manager.join({ code: created.room.code, name: 'Bo' });
    expect(a.ok && a.member.seat).toBe(1);
    expect(b.ok && b.member.seat).toBe(2);
  });

  it('de-duplicates display names', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    manager.join({ code: created.room.code, name: 'Rahul' });
    const second = manager.join({ code: created.room.code, name: 'Rahul' });
    expect(second.ok && second.member.name).toBe('Rahul 2');
  });

  it('rejects short or empty names', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    expect(manager.join({ code: created.room.code, name: ' ' })).toMatchObject({
      ok: false,
      code: 'NAME_INVALID',
    });
    expect(manager.join({ code: created.room.code, name: 'A' })).toMatchObject({
      ok: false,
      code: 'NAME_INVALID',
    });
  });

  it('enforces the player cap', () => {
    const { manager } = makeManager({ maxPlayers: 3 });
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    manager.join({ code: created.room.code, name: 'One' });
    manager.join({ code: created.room.code, name: 'Two' });
    // Host + 2 players = 3 seats.
    expect(manager.join({ code: created.room.code, name: 'Three' })).toMatchObject({
      ok: false,
      code: 'ROOM_FULL',
    });
  });

  it('blocks new joins when locked but lets a token holder resume', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    const joined = manager.join({ code: created.room.code, name: 'Ada', socketId: 's1' });
    if (!joined.ok) throw new Error('join failed');
    manager.disconnectSocket('s1');
    manager.setLocked(created.room.code, true);
    expect(manager.join({ code: created.room.code, name: 'Bo' })).toMatchObject({
      ok: false,
      code: 'ROOM_LOCKED',
    });
    const resumed = manager.join({
      code: created.room.code,
      name: 'Ada',
      sessionToken: joined.token,
      socketId: 's2',
    });
    expect(resumed.ok && resumed.resumed).toBe(true);
    expect(resumed.ok && resumed.member.id).toBe(joined.member.id);
  });

  it('resumes the same seat after a disconnect', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    const joined = manager.join({ code: created.room.code, name: 'Ada', socketId: 's1' });
    if (!joined.ok) throw new Error('join failed');
    const gone = manager.disconnectSocket('s1');
    expect(gone?.id).toBe(joined.member.id);
    expect(manager.get(created.room.code)?.members.get(joined.member.id)?.connected).toBe(false);
    const back = manager.join({
      code: created.room.code,
      name: 'Someone Else',
      sessionToken: joined.token,
      socketId: 's2',
    });
    expect(back.ok && back.member.name).toBe('Ada');
    expect(back.ok && back.member.socketId).toBe('s2');
  });

  it('ignores an expired or foreign token and joins fresh', () => {
    const { manager, tick } = makeManager({ sessionTtlSeconds: 10 });
    const created = manager.create({});
    const other = manager.create({});
    if (!created.ok || !other.ok) throw new Error('setup failed');
    const joined = manager.join({ code: created.room.code, name: 'Ada' });
    if (!joined.ok) throw new Error('join failed');
    // Foreign room token: treated as a fresh join with the requested name.
    const fresh = manager.join({
      code: other.room.code,
      name: 'Newbie',
      sessionToken: joined.token,
    });
    expect(fresh.ok && fresh.resumed).toBe(false);
    expect(fresh.ok && fresh.member.name).toBe('Newbie');
    // Expired token: same behaviour.
    tick(20_000);
    const later = manager.join({
      code: created.room.code,
      name: 'Newbie',
      sessionToken: joined.token,
    });
    expect(later.ok && later.resumed).toBe(false);
  });

  it('requires the facilitator PIN', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    expect(
      manager.join({
        code: created.room.code,
        name: 'Fac',
        role: 'facilitator',
        facilitatorPin: '0000',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_ALLOWED' });
    const ok = manager.join({
      code: created.room.code,
      name: 'Fac',
      role: 'facilitator',
      facilitatorPin: created.facilitatorPin,
    });
    expect(ok.ok && ok.member.isFacilitator).toBe(true);
  });

  it('rejects joins to an ended room', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    manager.markEnded(created.room.code);
    expect(manager.join({ code: created.room.code, name: 'Late' })).toMatchObject({
      ok: false,
      code: 'ROOM_ENDED',
    });
  });
});

describe('room manager — moderation', () => {
  function setup() {
    const { manager, tick } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    const joined = manager.join({ code: created.room.code, name: 'Troll', socketId: 's9' });
    if (!joined.ok) throw new Error('join failed');
    return { manager, tick, room: created.room, player: joined.member, token: joined.token };
  }

  it('kicks a player and blocks their token', () => {
    const { manager, room, player, token } = setup();
    const kicked = manager.kick(room.code, player.id, { ban: false });
    expect(kicked.ok).toBe(true);
    expect(manager.get(room.code)?.members.has(player.id)).toBe(false);
    expect(manager.join({ code: room.code, name: 'Troll', sessionToken: token })).toMatchObject({
      ok: false,
      code: 'KICKED',
    });
  });

  it('bans and blocks rejoin by name', () => {
    const { manager, room, player } = setup();
    manager.kick(room.code, player.id, { ban: true });
    expect(manager.join({ code: room.code, name: 'Troll' })).toMatchObject({
      ok: false,
      code: 'BANNED',
    });
    expect(manager.join({ code: room.code, name: 't r o l l' })).toMatchObject({
      ok: false,
      code: 'BANNED',
    });
  });

  it('cannot kick the host', () => {
    const { manager, room } = setup();
    const host = [...room.members.values()].find((m) => m.seat === 0);
    expect(manager.kick(room.code, host?.id ?? 'x', { ban: false })).toMatchObject({
      ok: false,
      code: 'NOT_ALLOWED',
    });
  });

  it('mutes a player', () => {
    const { manager, room, player } = setup();
    expect(manager.setMuted(room.code, player.id, true)?.muted).toBe(true);
  });

  it('removes the seat on explicit leave', () => {
    const { manager, room, player } = setup();
    expect(manager.leave(room.code, player.id)).toBe(true);
    expect(manager.get(room.code)?.members.has(player.id)).toBe(false);
  });
});

describe('room manager — host reclaim', () => {
  it('reclaims the host seat with a token', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    manager.disconnectSocket(manager.get(created.room.code)?.hostSocketId ?? '');
    const res = manager.reclaimHost(created.room.code, 'new-socket', created.token);
    expect(res.ok).toBe(true);
    expect(manager.get(created.room.code)?.hostSocketId).toBe('new-socket');
  });

  it('refuses reclaim outside the grace window without a token', () => {
    const { manager, tick } = makeManager({ hostReclaimGraceMs: 1000 });
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    // Bind a socket so the host looks connected, then drop it.
    manager.reclaimHost(created.room.code, 'sock-1', created.token);
    manager.disconnectSocket('sock-1');
    expect(manager.hostGraceExpired(created.room.code)).toBe(false);
    expect(manager.reclaimHost(created.room.code, 'sock-2').ok).toBe(true);
    manager.disconnectSocket('sock-2');
    tick(2000);
    expect(manager.hostGraceExpired(created.room.code)).toBe(true);
    expect(manager.reclaimHost(created.room.code, 'sock-3').ok).toBe(false);
    // A valid host token still wins after the grace window.
    expect(manager.reclaimHost(created.room.code, 'sock-4', created.token).ok).toBe(true);
  });
});

describe('room manager — lifecycle', () => {
  it('removes idle and ended rooms on cleanup', () => {
    const { manager, tick } = makeManager({ idleTtlMs: 1000, endedTtlMs: 500 });
    const a = manager.create({});
    const b = manager.create({});
    if (!a.ok || !b.ok) throw new Error('setup failed');
    manager.markEnded(b.room.code);
    tick(1200);
    const removed = manager.cleanup();
    expect(removed).toContain(a.room.code);
    expect(removed).toContain(b.room.code);
    expect(manager.size()).toBe(0);
  });

  it('keeps active rooms during cleanup', () => {
    const { manager, tick } = makeManager({ idleTtlMs: 1000 });
    const a = manager.create({});
    if (!a.ok) throw new Error('setup failed');
    tick(600);
    manager.join({ code: a.room.code, name: 'Ada' });
    tick(600);
    expect(manager.cleanup()).toEqual([]);
  });

  it('round-trips through a snapshot', () => {
    const { manager } = makeManager();
    const created = manager.create({ hostName: 'Screen' });
    if (!created.ok) throw new Error('setup failed');
    manager.join({ code: created.room.code, name: 'Ada' });
    manager.join({ code: created.room.code, name: 'Troll' });
    const room = manager.get(created.room.code);
    if (!room) throw new Error('room missing');
    const restored = deserializeRoom(serializeRoom(room));
    expect(restored.code).toBe(room.code);
    expect(restored.members.size).toBe(3);
    expect(restored.stateVersion).toBe(room.stateVersion);
    for (const member of restored.members.values()) expect(member.connected).toBe(false);
  });

  it('bumps stateVersion on every mutation', () => {
    const { manager } = makeManager();
    const created = manager.create({});
    if (!created.ok) throw new Error('setup failed');
    const v1 = created.room.stateVersion;
    manager.join({ code: created.room.code, name: 'Ada' });
    const v2 = manager.get(created.room.code)?.stateVersion ?? 0;
    manager.setLocked(created.room.code, true);
    const v3 = manager.get(created.room.code)?.stateVersion ?? 0;
    expect(v2).toBeGreaterThan(v1);
    expect(v3).toBeGreaterThan(v2);
  });
});
