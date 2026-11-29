import { afterAll, describe, expect, it } from 'vitest';

import { PgliteDb } from '../src/db/db.js';
import { createEvent } from '../src/db/events.js';
import {
  finishSession,
  findSession,
  lifetimeLeaderboard,
  listResults,
  listSessions,
  participationStats,
  resultsToCsv,
  startSession,
} from '../src/db/results.js';
import { asTenantId, createTenant, type TenantId } from '../src/db/tenants.js';

/**
 * Results persistence (P9), against real Postgres.
 *
 * The central claim is idempotency: the runner can report the same finished game twice (a tick and an
 * intent racing on the last answer, or a retry) and the leaderboard must not double. Most of this
 * file exists to pin that down.
 */

const log = {
  level: 'silent',
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  fatal: () => undefined,
  trace: () => undefined,
  child: () => log,
} as never;

let db: PgliteDb | null = null;
let counter = 0;

async function fresh(): Promise<PgliteDb> {
  db ??= await (async () => {
    const created = new PgliteDb({ log });
    await created.migrate();
    return created;
  })();
  return db;
}

async function tenant(): Promise<TenantId> {
  counter++;
  const row = await createTenant(await fresh(), { slug: `res${counter}`, name: `Res ${counter}` });
  return asTenantId(row.id);
}

async function event(t: TenantId): Promise<string> {
  counter++;
  const row = await createEvent(await fresh(), t, {
    slug: `res-ev-${String(counter)}`,
    title: 'Event',
    scheduledAt: new Date(),
    games: [],
    createdBy: null,
  });
  return row.id;
}

function results(
  ...scores: number[]
): { playerId: string; displayName: string; team: string | null; score: number; rank: number }[] {
  return scores.map((score, index) => ({
    playerId: `p${String(index + 1)}`,
    displayName: `Player ${String(index + 1)}`,
    team: null,
    score,
    rank: index + 1,
  }));
}

afterAll(async () => {
  await db?.close();
});

describe('startSession', () => {
  it('records a session with sequence 0 for a new event', async () => {
    const database = await fresh();
    const t = await tenant();
    const e = await event(t);
    const session = await startSession(database, t, {
      eventId: e,
      roomCode: 'ABCD',
      gameId: 'trivia',
      playerCount: 5,
      startedAt: new Date(),
    });
    expect(session.sequence).toBe(0);
    expect(session.finishedAt).toBeNull();
  });

  it('numbers sessions within an event', async () => {
    const database = await fresh();
    const t = await tenant();
    const e = await event(t);
    const first = await startSession(database, t, {
      eventId: e,
      roomCode: 'AAAA',
      gameId: 'trivia',
      playerCount: 5,
      startedAt: new Date(),
    });
    const second = await startSession(database, t, {
      eventId: e,
      roomCode: 'BBBB',
      gameId: 'bluff',
      playerCount: 5,
      startedAt: new Date(),
    });
    expect(first.sequence).toBe(0);
    expect(second.sequence).toBe(1);
  });

  it('numbers independently per event', async () => {
    const database = await fresh();
    const t = await tenant();
    const e1 = await event(t);
    const e2 = await event(t);
    await startSession(database, t, {
      eventId: e1,
      roomCode: 'E1A',
      gameId: 'trivia',
      playerCount: 1,
      startedAt: new Date(),
    });
    const other = await startSession(database, t, {
      eventId: e2,
      roomCode: 'E2A',
      gameId: 'trivia',
      playerCount: 1,
      startedAt: new Date(),
    });
    expect(other.sequence).toBe(0);
  });

  it('allows a session with no event (an ad-hoc room)', async () => {
    const database = await fresh();
    const t = await tenant();
    const session = await startSession(database, t, {
      eventId: null,
      roomCode: 'ADHO',
      gameId: 'draw',
      playerCount: 3,
      startedAt: new Date(),
    });
    expect(session.eventId).toBeNull();
  });
});

describe('finishSession', () => {
  async function session(): Promise<{ t: TenantId; sessionId: string; e: string }> {
    const database = await fresh();
    const t = await tenant();
    const e = await event(t);
    const started = await startSession(database, t, {
      eventId: e,
      roomCode: 'FNSH',
      gameId: 'trivia',
      playerCount: 3,
      startedAt: new Date(),
    });
    return { t, sessionId: started.id, e };
  }

  it('writes results and marks the session finished', async () => {
    const database = await fresh();
    const { t, sessionId } = await session();
    const outcome = await finishSession(database, t, {
      sessionId,
      finishedAt: new Date(),
      results: results(100, 80, 60),
    });
    expect(outcome).toEqual({ ok: true, persisted: 3, duplicate: false });
    expect(await listResults(database, t, sessionId)).toHaveLength(3);
  });

  it('is idempotent: a second call changes nothing', async () => {
    const database = await fresh();
    const { t, sessionId } = await session();
    await finishSession(database, t, {
      sessionId,
      finishedAt: new Date(),
      results: results(100, 80, 60),
    });
    // The runner's onComplete can fire twice; the leaderboard must not double.
    const second = await finishSession(database, t, {
      sessionId,
      finishedAt: new Date(),
      results: results(100, 80, 60),
    });
    expect(second).toEqual({ ok: true, persisted: 0, duplicate: true });
    expect(await listResults(database, t, sessionId)).toHaveLength(3);
  });

  it('is idempotent under concurrent calls', async () => {
    const database = await fresh();
    const { t, sessionId } = await session();
    // Two ticks observing the final state at once. The row lock serialises them, so exactly one
    // writes and the other reports duplicate.
    const outcomes = await Promise.all([
      finishSession(database, t, {
        sessionId,
        finishedAt: new Date(),
        results: results(10, 20),
      }),
      finishSession(database, t, {
        sessionId,
        finishedAt: new Date(),
        results: results(10, 20),
      }),
    ]);
    const persisted = outcomes.filter((o) => !o.duplicate);
    expect(persisted).toHaveLength(1);
    expect(await listResults(database, t, sessionId)).toHaveLength(2);
  });

  it('keeps the first finish time on a duplicate', async () => {
    const database = await fresh();
    const { t, sessionId } = await session();
    const firstFinish = new Date('2026-01-01T00:00:00Z');
    await finishSession(database, t, {
      sessionId,
      finishedAt: firstFinish,
      results: results(1),
    });
    await finishSession(database, t, {
      sessionId,
      finishedAt: new Date('2026-06-01T00:00:00Z'),
      results: results(1),
    });
    const sessions = await listSessions(database, t);
    const stored = sessions.find((s) => s.id === sessionId);
    expect(stored?.finishedAt?.toISOString()).toBe(firstFinish.toISOString());
  });

  it('refuses a session belonging to another tenant', async () => {
    const database = await fresh();
    const { sessionId } = await session();
    const other = await tenant();
    await expect(
      finishSession(database, other, {
        sessionId,
        finishedAt: new Date(),
        results: results(1),
      }),
    ).rejects.toThrow(/not found/u);
  });

  it('rolls back the whole write if a result insert fails', async () => {
    const database = await fresh();
    const { t, sessionId } = await session();
    // Two results for the same player: the unique constraint must fail the transaction rather than
    // leave half a leaderboard behind.
    await expect(
      finishSession(database, t, {
        sessionId,
        finishedAt: new Date(),
        results: [
          { playerId: 'dup', displayName: 'A', team: null, score: 1, rank: 1 },
          { playerId: 'dup', displayName: 'A', team: null, score: 2, rank: 2 },
        ],
      }),
    ).rejects.toThrow();
    expect(await listResults(database, t, sessionId)).toHaveLength(0);
    const stored = (await listSessions(database, t)).find((s) => s.id === sessionId);
    expect(stored?.finishedAt).toBeNull();
  });
});

describe('results queries', () => {
  it('orders by rank', async () => {
    const database = await fresh();
    const t = await tenant();
    const started = await startSession(database, t, {
      eventId: null,
      roomCode: 'ORDR',
      gameId: 'trivia',
      playerCount: 3,
      startedAt: new Date(),
    });
    await finishSession(database, t, {
      sessionId: started.id,
      finishedAt: new Date(),
      results: [
        { playerId: 'c', displayName: 'C', team: null, score: 5, rank: 3 },
        { playerId: 'a', displayName: 'A', team: null, score: 30, rank: 1 },
        { playerId: 'b', displayName: 'B', team: null, score: 10, rank: 2 },
      ],
    });
    const rows = await listResults(database, t, started.id);
    expect(rows.map((r) => r.displayName)).toEqual(['A', 'B', 'C']);
  });

  it("does not return another tenant's results", async () => {
    const database = await fresh();
    const t = await tenant();
    const other = await tenant();
    const started = await startSession(database, t, {
      eventId: null,
      roomCode: 'ISOO',
      gameId: 'trivia',
      playerCount: 1,
      startedAt: new Date(),
    });
    await finishSession(database, t, {
      sessionId: started.id,
      finishedAt: new Date(),
      results: results(9),
    });
    expect(await listResults(database, other, started.id)).toHaveLength(0);
  });

  it('filters sessions by event', async () => {
    const database = await fresh();
    const t = await tenant();
    const e1 = await event(t);
    const e2 = await event(t);
    await startSession(database, t, {
      eventId: e1,
      roomCode: 'FLT1',
      gameId: 'trivia',
      playerCount: 1,
      startedAt: new Date(),
    });
    await startSession(database, t, {
      eventId: e2,
      roomCode: 'FLT2',
      gameId: 'trivia',
      playerCount: 1,
      startedAt: new Date(),
    });
    expect(await listSessions(database, t, { eventId: e1 })).toHaveLength(1);
  });
});

describe('findSession', () => {
  it('finds a session in its own tenant', async () => {
    const database = await fresh();
    const t = await tenant();
    const started = await startSession(database, t, {
      eventId: null,
      roomCode: 'FIND',
      gameId: 'trivia',
      playerCount: 2,
      startedAt: new Date(),
    });
    const found = await findSession(database, t, started.id);
    expect(found?.id).toBe(started.id);
    expect(found?.roomCode).toBe('FIND');
  });

  /**
   * The route answers 404 on this, and it has to be 404 rather than an empty list: an empty list would
   * confirm the session exists in some other tenant.
   */
  it("returns null for another tenant's session", async () => {
    const database = await fresh();
    const t = await tenant();
    const other = await tenant();
    const started = await startSession(database, t, {
      eventId: null,
      roomCode: 'NOPE',
      gameId: 'trivia',
      playerCount: 1,
      startedAt: new Date(),
    });
    expect(await findSession(database, other, started.id)).toBeNull();
  });

  it('returns null for an unknown or malformed id rather than throwing', async () => {
    const database = await fresh();
    const t = await tenant();
    expect(await findSession(database, t, '00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(await findSession(database, t, 'not-a-uuid')).toBeNull();
  });
});

describe('reporting', () => {
  async function seeded(): Promise<TenantId> {
    const database = await fresh();
    const t = await tenant();
    const e = await event(t);
    for (const [gameId, scores] of [
      ['trivia', [100, 50]],
      ['trivia', [80]],
      ['bluff', [30]],
    ] as const) {
      const started = await startSession(database, t, {
        eventId: e,
        roomCode: `R${String(counter++)}`,
        gameId,
        playerCount: scores.length,
        startedAt: new Date(),
      });
      await finishSession(database, t, {
        sessionId: started.id,
        finishedAt: new Date(),
        results: results(...scores),
      });
    }
    return t;
  }

  it('counts sessions and players per game', async () => {
    const database = await fresh();
    const t = await seeded();
    const stats = await participationStats(database, t);
    const trivia = stats.find((s) => s.gameId === 'trivia');
    expect(trivia?.sessions).toBe(2);
    expect(trivia?.players).toBe(3);
    expect(trivia?.bestScore).toBe(100);
    // Mean players per session: (2 + 1) / 2 = 1.5
    expect(trivia?.averagePlayers).toBe(1.5);
  });

  it('excludes unfinished sessions from stats', async () => {
    const database = await fresh();
    const t = await seeded();
    await startSession(database, t, {
      eventId: null,
      roomCode: 'LIVE',
      gameId: 'trivia',
      playerCount: 9,
      startedAt: new Date(),
    });
    const stats = await participationStats(database, t);
    // A game in progress is not participation data yet, and its 9 seats must not skew the average.
    expect(stats.find((s) => s.gameId === 'trivia')?.sessions).toBe(2);
  });

  it('builds a lifetime leaderboard by wins', async () => {
    const database = await fresh();
    const t = await seeded();
    const board = await lifetimeLeaderboard(database, t);
    // Player 1 is ranked first in all three seeded sessions: both trivia games (as the top scorer
    // among 2, then alone) and the bluff game (alone). A player who tops every game they play wins
    // every game they play, which is what the board should say.
    expect(board[0]?.displayName).toBe('Player 1');
    expect(board[0]?.wins).toBe(3);
    expect(board[0]?.games).toBe(3);
    // Player 2 appears only in the first trivia game and never ranked first.
    const second = board.find((r) => r.displayName === 'Player 2');
    expect(second?.wins).toBe(0);
    expect(second?.games).toBe(1);
  });

  it('scopes stats to one tenant', async () => {
    const database = await fresh();
    // Seed rows into one tenant, then ask as another: whatever the first tenant has must be invisible.
    await seeded();
    const other = await tenant();
    expect(await participationStats(database, other)).toHaveLength(0);
    expect(await lifetimeLeaderboard(database, other)).toHaveLength(0);
  });
});

describe('resultsToCsv', () => {
  it('writes a header and one row per result', () => {
    const csv = resultsToCsv([
      {
        sessionId: 's1',
        gameId: 'trivia',
        playerId: 'p1',
        displayName: 'Ada',
        team: null,
        score: 100,
        rank: 1,
      },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('session,game,rank,player,team,score');
    expect(lines[1]).toBe('s1,trivia,1,Ada,,100');
  });

  it('escapes a name with a comma', () => {
    const csv = resultsToCsv([
      {
        playerId: 'p1',
        displayName: 'Smith, Ada',
        team: 'Red',
        score: 1,
        rank: 1,
      },
    ]);
    expect(csv.split('\r\n')[1]).toContain('"Smith, Ada"');
  });
});
