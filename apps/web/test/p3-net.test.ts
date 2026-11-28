import { ErrorCode } from '@party/protocol/runtime';
import { describe, expect, it } from 'vitest';

import { errorKey, TERMINAL_ERROR_CODES } from '../src/net/error-messages.js';
import { backoffDelay, newOpId } from '../src/net/socket-service.js';
import { normaliseCode } from '../src/routes/play.js';
import { cumulativeStandings, useGameStore } from '../src/state/game-store.js';

describe('newOpId', () => {
  it('produces 24 hex chars', () => {
    expect(newOpId()).toMatch(/^[0-9a-f]{24}$/);
  });

  it('never repeats across many calls', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newOpId()));
    expect(ids.size).toBe(2000);
  });
});

describe('backoffDelay', () => {
  it('grows exponentially and is capped', () => {
    const at0 = backoffDelay(0, 500, 15_000, () => 1);
    const at1 = backoffDelay(1, 500, 15_000, () => 1);
    const at20 = backoffDelay(20, 500, 15_000, () => 1);
    expect(at1).toBeGreaterThan(at0);
    expect(at20).toBe(15_000);
  });

  it('applies jitter within the window', () => {
    const min = backoffDelay(3, 500, 15_000, () => 0);
    const max = backoffDelay(3, 500, 15_000, () => 1);
    expect(min).toBe(1000); // 25% of 4000
    expect(max).toBe(4000);
  });

  it('keeps the retry schedule bounded for every attempt count', () => {
    for (let attempt = 0; attempt <= 40; attempt++) {
      const delay = backoffDelay(attempt);
      expect(delay).toBeGreaterThan(0);
      expect(delay).toBeLessThanOrEqual(15_000);
    }
  });
});

describe('errorKey', () => {
  it('maps known codes to translated keys', () => {
    expect(errorKey(ErrorCode.ROOM_NOT_FOUND)).toBe('errors.roomNotFound');
    expect(errorKey(ErrorCode.ROOM_LOCKED)).toBe('errors.roomLocked');
    expect(errorKey(ErrorCode.NAME_TAKEN)).toBe('errors.nameTaken');
  });

  it('falls back to a generic key for unknown or missing codes', () => {
    expect(errorKey('SOMETHING_NEW')).toBe('errors.generic');
    expect(errorKey(null)).toBe('errors.generic');
    expect(errorKey(undefined)).toBe('errors.generic');
  });

  it('treats kicked, banned and expired sessions as terminal', () => {
    expect(TERMINAL_ERROR_CODES.has(ErrorCode.KICKED)).toBe(true);
    expect(TERMINAL_ERROR_CODES.has(ErrorCode.BANNED)).toBe(true);
    expect(TERMINAL_ERROR_CODES.has(ErrorCode.SESSION_EXPIRED)).toBe(true);
    expect(TERMINAL_ERROR_CODES.has(ErrorCode.ROOM_LOCKED)).toBe(false);
  });
});

describe('normaliseCode', () => {
  it('uppercases and strips invalid characters', () => {
    expect(normaliseCode('ab c2')).toBe('ABC2');
  });

  it('drops the characters that are absent from the room-code alphabet', () => {
    // 0, 1 and I never occur in ABCDEFGHJKLMNPQRSTUVWXYZ23456789.
    expect(normaliseCode('A0B1')).toBe('AB');
    expect(normaliseCode('AIB')).toBe('AB');
  });

  it('keeps O, which is a valid alphabet character', () => {
    // Regression: an earlier version mapped O -> 0 here, corrupting every code containing O.
    expect(normaliseCode('ABCO')).toBe('ABCO');
  });

  it('truncates to four characters', () => {
    expect(normaliseCode('ABCDEFG')).toBe('ABCD');
  });
});

describe('game store deltas', () => {
  const baseSnapshot = {
    room: {
      code: 'ABCD',
      status: 'lobby' as const,
      players: [],
      stateVersion: 5,
      settings: { maxPlayers: 500, locked: false, teamMode: false, profanityFilter: true },
      gameQueue: [],
      currentGameIndex: 0,
      phase: null,
      gameResultsSummary: [],
      createdAt: 1,
      tenantSlug: null,
      eventId: null,
    },
    self: { playerId: 'p1', role: 'player' as const, name: 'Ada', connected: true },
    game: null,
    serverTs: 1,
  };

  it('applies a contiguous delta and advances the version', () => {
    const store = useGameStore.getState();
    store.reset();
    useGameStore.getState().applySnapshot(baseSnapshot);
    const ok = useGameStore.getState().applyDelta({
      fromVersion: 5,
      toVersion: 6,
      patches: [{ op: 'replace', path: 'room.status', value: 'in_game' }],
    } as never);
    expect(ok).toBe(true);
    expect(useGameStore.getState().snapshot?.room.status).toBe('in_game');
    expect(useGameStore.getState().snapshot?.room.stateVersion).toBe(6);
  });

  it('refuses a delta with a version gap and flags resync', () => {
    useGameStore.getState().reset();
    useGameStore.getState().applySnapshot(baseSnapshot);
    const ok = useGameStore.getState().applyDelta({
      fromVersion: 9,
      toVersion: 10,
      patches: [],
    });
    expect(ok).toBe(false);
    expect(useGameStore.getState().resyncing).toBe(true);
    expect(useGameStore.getState().snapshot?.room.stateVersion).toBe(5);
  });

  it('ignores a stale snapshot that would move the version backwards', () => {
    useGameStore.getState().reset();
    useGameStore
      .getState()
      .applySnapshot({ ...baseSnapshot, room: { ...baseSnapshot.room, stateVersion: 8 } });
    useGameStore.getState().applySnapshot(baseSnapshot);
    expect(useGameStore.getState().snapshot?.room.stateVersion).toBe(8);
  });
});

describe('cumulativeStandings', () => {
  const summary = (top: { playerId: string; name: string; score: number }[]) =>
    ({ gameId: 'trivia', top, finishedAt: 1 }) as never;

  it('sums across games and ranks with ties sharing a position', () => {
    const rows = cumulativeStandings([
      summary([
        { playerId: 'a', name: 'Ada', score: 100 },
        { playerId: 'b', name: 'Bob', score: 50 },
      ]),
      summary([
        { playerId: 'b', name: 'Bob', score: 100 },
        { playerId: 'a', name: 'Ada', score: 50 },
      ]),
    ]);
    expect(rows.map((r) => [r.name, r.score, r.rank])).toEqual([
      ['Ada', 150, 1],
      ['Bob', 150, 1],
    ]);
  });

  it('returns an empty list with no games', () => {
    expect(cumulativeStandings([])).toEqual([]);
  });
});
