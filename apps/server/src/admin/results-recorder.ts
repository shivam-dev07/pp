import type { Standing } from '@party/game-engine';

import { finishSession, startSession } from '../db/results.js';
import type { TenantId } from '../db/tenants.js';
import type { ResultsRecorder } from '../games/session.js';

import type { RetryQueue } from './retry-queue.js';

/**
 * Connects the game engine to results persistence (P9).
 *
 * The engine knows nothing about tenants or databases; this adapter supplies the missing facts
 * (which tenant, which event) that a room already carries, and turns standings into result rows.
 *
 * Both methods are deliberately forgiving about being called twice. The runner already guards against
 * a double `onComplete`, but the guard is per runner instance and a room can be recreated; the
 * database write is idempotent regardless (see `finishSession`).
 */

export type RoomScope = {
  tenantId: TenantId;
  eventId: string | null;
  roomCode: string;
};

export type RecorderOptions = {
  room: RoomScope;
  /**
   * Reports a write failure.
   *
   * Optional and unused by the recorder itself: `GameSession` already catches whatever this rejects
   * with and routes it to its own `onPersistenceError`. It exists so a caller can observe failures
   * without constructing a session (the recorder is a plain object).
   */
  onError?: (error: unknown) => void;
  /**
   * Holds a failed `finish` so it is written when the database comes back (P10).
   *
   * Without it a database outage silently loses the results of every game that finished during it,
   * which is the one piece of state an event organiser cannot reconstruct by playing again.
   */
  retryQueue?: RetryQueue;
};

export function createResultsRecorder(
  db: Parameters<typeof startSession>[0],
  opts: RecorderOptions,
): ResultsRecorder {
  return {
    async started({ gameId, playerCount, startedAt }) {
      const session = await startSession(db, opts.room.tenantId, {
        eventId: opts.room.eventId,
        roomCode: opts.room.roomCode,
        gameId,
        playerCount,
        startedAt: new Date(startedAt),
      });
      return session.id;
    },

    async finished({ sessionId, finishedAt, standings }) {
      const write = async (): Promise<void> => {
        await finishSession(db, opts.room.tenantId, {
          sessionId,
          finishedAt: new Date(finishedAt),
          results: standings.map(toResultEntry),
        });
      };

      if (!opts.retryQueue) {
        await write();
        return;
      }

      // `attempt` never rejects: a database that is down queues the write instead of interrupting a
      // game in progress, and the queue drains on its own schedule once the database returns.
      await opts.retryQueue.attempt({
        label: `finish:${opts.room.roomCode}:${sessionId}`,
        run: write,
      });
    },
  };
}

/**
 * Turns a standing into a result row.
 *
 * Standings arrive already ranked by the engine's own tie-break rules, which is the whole point of
 * persisting them rather than re-deriving: the board the room saw and the board in the report are the
 * same board. A standing without a name falls back to the player id so a row is never nameless.
 */
export function toResultEntry(
  standing: Standing,
  index: number,
): {
  playerId: string;
  displayName: string;
  team: string | null;
  score: number;
  rank: number;
} {
  return {
    playerId: standing.playerId,
    displayName: standing.name || standing.playerId,
    team: standing.team ?? null,
    score: Math.round(standing.score),
    // Ranks are positional: the engine sorts standings, so index+1 matches the displayed rank and
    // two equal scores still get distinct, stable ranks rather than both claiming 1st.
    rank: index + 1,
  };
}
