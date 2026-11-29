import { afterAll, describe, expect, it } from 'vitest';

import { createResultsRecorder, toResultEntry } from '../src/admin/results-recorder.js';
import { PgliteDb } from '../src/db/db.js';
import { listResults, listSessions } from '../src/db/results.js';
import { asTenantId, createTenant, type TenantId } from '../src/db/tenants.js';
import { GameSession } from '../src/games/session.js';
import type { Seat } from '../src/games/types.js';

/**
 * The seam between the live game and the database (P9).
 *
 * These tests play real trivia rounds through the real `GameSession` and assert the results land in
 * Postgres. That is the only way to know the wiring works: a unit test of the recorder would test the
 * recorder, not the connection between the two halves.
 *
 * The clock is injected and advanced by hand. Trivia's phases are 5 s (intro) and 6 s (reveal), so a
 * test that ticked in a loop and slept would take most of a minute per game and still be flaky.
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
  const row = await createTenant(await fresh(), { slug: `rec${counter}`, name: `Rec ${counter}` });
  return asTenantId(row.id);
}

function seats(count: number): Seat[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${String(index + 1)}`,
    name: `Player ${String(index + 1)}`,
    team: null,
    seat: index,
    isFacilitator: index === 0,
  }));
}

const QUESTIONS = [
  { id: 'q1', category: 'Test', text: 'One?', options: ['A', 'B', 'C', 'D'], correctIndex: 0 },
  { id: 'q2', category: 'Test', text: 'Two?', options: ['A', 'B', 'C', 'D'], correctIndex: 1 },
];

function triviaConfig(): Record<string, unknown> {
  return { questions: QUESTIONS, questionCount: 2, questionTimerSec: 5, pointsBase: 1000 };
}

/**
 * Plays a two-question trivia game to completion on a fake clock.
 *
 * Player one answers both correctly; player two answers neither. Advancing in 500 ms steps keeps the
 * game inside whatever phase timers the module applies rather than guessing its transition points.
 */
function playToEnd(session: GameSession, clock: { value: number }): void {
  const correct = [0, 1];
  let answeredFor = -1;
  let started = false;
  for (let step = 0; step < 400; step++) {
    session.tick();
    const run = session.runner.current;
    if (!run) break;
    const phase = (run.state as { phase: string; roundIndex?: number }).phase;
    const roundIndex = (run.state as { roundIndex?: number }).roundIndex ?? 0;
    // Trivia opens on an intro screen and waits for the host: without this the game never starts.
    if (!started && phase === 'intro') {
      session.runner.facilitator({ type: 'start' } as never);
      started = true;
      continue;
    }
    if (phase === 'question' && answeredFor !== roundIndex) {
      session.runner.intent('p1', {
        type: 'answer',
        optionIndex: correct[roundIndex] ?? 0,
      });
      answeredFor = roundIndex;
    }
    if (phase === 'finished') break;
    clock.value += 500;
  }
}

afterAll(async () => {
  await db?.close();
});

describe('toResultEntry', () => {
  it("keeps the engine's order as the rank", () => {
    const entry = toResultEntry(
      { playerId: 'p1', name: 'Ada', team: null, score: 900, tiebreak: 0 } as never,
      0,
    );
    expect(entry).toEqual({ playerId: 'p1', displayName: 'Ada', team: null, score: 900, rank: 1 });
  });

  it('falls back to the player id when a standing has no name', () => {
    const entry = toResultEntry(
      { playerId: 'p7', name: '', team: null, score: 0, tiebreak: 0 } as never,
      2,
    );
    // A nameless row in the report would be indistinguishable from a bug.
    expect(entry.displayName).toBe('p7');
    expect(entry.rank).toBe(3);
  });

  it('rounds a fractional score', () => {
    const entry = toResultEntry(
      { playerId: 'p1', name: 'A', team: null, score: 99.6, tiebreak: 0 } as never,
      0,
    );
    expect(entry.score).toBe(100);
  });
});

describe('a played game reaches the database', () => {
  it('records the start and the finished standings', async () => {
    const database = await fresh();
    const t = await tenant();
    const roomSeats = seats(2);
    const clock = { value: Date.now() };
    const errors: unknown[] = [];

    const session = new GameSession({
      roomCode: 'REC1',
      onChange: () => undefined,
      seats: () => roomSeats,
      tickMs: 60_000,
      now: () => clock.value,
      recorder: createResultsRecorder(database, {
        room: { tenantId: t, eventId: null, roomCode: 'REC1' },
      }),
      onPersistenceError: (error) => {
        errors.push(error);
      },
    });

    session.startGame('trivia', triviaConfig(), roomSeats);
    // Let the `started` insert resolve so the completion has a session id to write to.
    await new Promise((resolve) => setTimeout(resolve, 100));
    playToEnd(session, clock);
    session.dispose();
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(errors).toEqual([]);

    const sessions = await listSessions(database, t);
    expect(sessions).toHaveLength(1);
    const recorded = sessions[0];
    expect(recorded?.gameId).toBe('trivia');
    expect(recorded?.roomCode).toBe('REC1');
    // The game must be marked finished, which is what the report filters on.
    expect(recorded?.finishedAt).not.toBeNull();

    const results = recorded ? await listResults(database, t, recorded.id) : [];
    expect(results).toHaveLength(2);
    // Whoever answered correctly ranks above whoever did not.
    expect(results[0]?.rank).toBe(1);
    expect(results[0]?.score).toBeGreaterThanOrEqual(results[1]?.score ?? 0);
  });

  it('is idempotent when the same game completes twice', async () => {
    const database = await fresh();
    const t = await tenant();
    const recorder = createResultsRecorder(database, {
      room: { tenantId: t, eventId: null, roomCode: 'REC3' },
      onError: () => undefined,
    });
    const sessionId = await recorder.started({
      roomCode: 'REC3',
      gameId: 'trivia',
      playerCount: 2,
      startedAt: Date.now(),
    });
    expect(sessionId).not.toBeNull();
    if (!sessionId) return;
    const standings = [
      { playerId: 'p1', name: 'A', team: null, score: 10, tiebreak: 0 },
      { playerId: 'p2', name: 'B', team: null, score: 5, tiebreak: 0 },
    ] as never;
    await recorder.finished({ sessionId, finishedAt: Date.now(), standings });
    await recorder.finished({ sessionId, finishedAt: Date.now(), standings });
    // A recreated room can fire completion again; the board must not double.
    expect(await listResults(database, t, sessionId)).toHaveLength(2);
  });

  it('survives a database failure without breaking the game', async () => {
    const roomSeats = seats(2);
    let reported = 0;
    const database = await fresh();
    const session = new GameSession({
      roomCode: 'REC2',
      onChange: () => undefined,
      seats: () => roomSeats,
      tickMs: 60_000,
      recorder: createResultsRecorder(database, {
        // A tenant that does not exist makes the foreign key fail.
        room: {
          tenantId: asTenantId('00000000-0000-0000-0000-000000000000'),
          eventId: null,
          roomCode: 'REC2',
        },
      }),
      // A failure is only observable through this hook; the default deliberately swallows it.
      onPersistenceError: () => {
        reported++;
      },
    });
    session.startGame('trivia', triviaConfig(), roomSeats);

    // Wait for the failure rather than guessing at a delay: PGlite's boot and query latency vary.
    for (let i = 0; i < 100 && reported === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    // The game is still running: a persistence failure must not touch gameplay.
    expect(session.runner.activeGameId).toBe('trivia');
    expect(reported).toBeGreaterThanOrEqual(1);
    session.dispose();
  });
});
