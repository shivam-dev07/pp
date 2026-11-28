import { describe, expect, it } from 'vitest';

import { applyPatch, applyPatches, nameKey, normalizeName } from '../src/index.js';

describe('state patches', () => {
  const base = {
    room: {
      players: [
        { id: 'a', name: 'Ada', connected: true },
        { id: 'b', name: 'Bo', connected: false },
      ],
      status: 'lobby',
      hash: {},
    },
  };

  it('replaces nested values without mutating the input', () => {
    const next = applyPatches(base, [
      { op: 'replace', path: 'room.players.1.connected', value: true },
      { op: 'replace', path: 'room.status', value: 'in_game' },
    ]);
    expect(next.room.players[1]?.connected).toBe(true);
    expect(next.room.status).toBe('in_game');
    expect(base.room.players[1]?.connected).toBe(false);
    expect(base.room.status).toBe('lobby');
  });

  it('adds and removes array elements by index', () => {
    const added = applyPatches(base, [{ op: 'add', path: 'room.players.0', value: { id: 'z' } }]);
    expect(added.room.players.map((p) => p.id)).toEqual(['z', 'a', 'b']);
    const removed = applyPatches(base, [{ op: 'remove', path: 'room.players.0' }]);
    expect(removed.room.players.map((p) => p.id)).toEqual(['b']);
  });

  it('rejects missing paths and non-containers', () => {
    expect(() =>
      applyPatch(structuredClone(base), { op: 'replace', path: 'room.nope.x', value: 1 }),
    ).toThrow();
    expect(() =>
      applyPatch(structuredClone(base), { op: 'replace', path: 'room.status.x', value: 1 }),
    ).toThrow();
    expect(() =>
      applyPatch(structuredClone(base), { op: 'replace', path: '', value: 1 }),
    ).toThrow();
    expect(() =>
      applyPatch(structuredClone(base), { op: 'replace', path: 'room.players.x', value: 1 }),
    ).toThrow();
  });
});

describe('name hardening', () => {
  it('strips bidi overrides and control characters', () => {
    // A classic filename-spoofing payload: RTL override plus a fake extension.
    expect(normalizeName('Ada\u202Egnp.exe')).toBe('Adagnp.exe');
    expect(normalizeName('P\u0000ri\u009Fya')).toBe('Priya');
  });

  it('keys ignore punctuation and case', () => {
    expect(nameKey('O’Brien-Smith')).toBe(nameKey('obriensmith'));
  });
});
