import type { Standing } from '@party/game-engine';
import type { DrawStrokeIntent } from '@party/game-engine/draw';
import type { GameId } from '@party/protocol';

import type { ApprovedCache } from '../colleague/approved-cache.js';

import { createBluffAdapter } from './adapters/bluff.js';
import { createColleagueAdapter } from './adapters/colleague.js';
import { createDrawAdapter } from './adapters/draw.js';
import { createFestiveAdapter } from './adapters/festive.js';
import { createSurveyAdapter } from './adapters/survey.js';
import { createTriviaAdapter } from './adapters/trivia.js';
import { StrokeLog, type StrokeOp } from './draw/stroke-log.js';
import { GameRunner } from './runner.js';
import type { Seat } from './types.js';

/**
 * Per-room game orchestration (P4 task 2).
 *
 * One `GameSession` per room. It owns the runner, the tick interval and the dirty flag, so the
 * gateway only has to say "an intent arrived" and "broadcast if changed". Keeping the loop here
 * (rather than in the gateway) means a room can be ticked, snapshotted and torn down without knowing
 * anything about sockets.
 */

/**
 * Persistence hook for finished games (P9).
 *
 * Injected rather than imported so the session stays ignorant of the database, and so every existing
 * test that constructs a `GameSession` keeps working without a database at all. Both methods may
 * throw; the session catches, because a database outage must not take down a game in progress.
 */
export type ResultsRecorder = {
  /** Records that a game began. Returns an id to pass back on completion. */
  started(input: {
    roomCode: string;
    gameId: GameId;
    playerCount: number;
    startedAt: number;
  }): Promise<string | null>;
  /** Records the final standings. Must be idempotent: it can be called twice. */
  finished(input: { sessionId: string; finishedAt: number; standings: Standing[] }): Promise<void>;
};

export type GameSessionOptions = {
  roomCode: string;
  /** Optional Guess the Colleague wiring; omitted in tests that do not exercise it. */
  colleague?: {
    cache: ApprovedCache;
    room: { code: string; tenantSlug: string | null; eventId: string | null };
  };
  /** Broadcasts the current game state to every seat in the room. */
  onChange: () => void;
  /** Resolves the room's current seats, so a late joiner can be added mid-game. */
  seats: () => Seat[];
  now?: () => number;
  /** Tick interval; game timers are coarse (seconds), so 200 ms is smooth without being hot. */
  tickMs?: number;
  /**
   * Called with each accepted drawing op. Strokes are relayed on their own channel rather than
   * through the state broadcast: they change ~20 times a second per drawer, and folding them into the
   * snapshot would bump the version and re-send the room for every 50 ms of drawing (D-058).
   */
  onStroke?: (op: StrokeOp) => void;
  /** Optional results persistence; omitted in tests and when no database is configured. */
  recorder?: ResultsRecorder;
  /** Where persistence failures are reported. Defaults to silence, which tests rely on. */
  onPersistenceError?: (err: unknown) => void;
};

/** How often the loop runs by default. */
export const TICK_MS = 200;

export class GameSession {
  readonly roomCode: string;
  readonly runner: GameRunner;
  /**
   * Stroke history for the current Draw & Guess round.
   *
   * Cleared when a round opens or the game ends. It lives here rather than in the module because the
   * module is pure and JSON-serializable and a full stroke history is neither (D-058).
   */
  strokes = new StrokeLog();
  private timer: NodeJS.Timeout | null = null;
  private readonly onChange: () => void;
  private readonly onStroke: ((op: StrokeOp) => void) | undefined;
  private readonly recorder: ResultsRecorder | undefined;
  private readonly onPersistenceError: (err: unknown) => void;
  private readonly tickMs: number;
  private disposed = false;
  /** The DB session row for the game in progress, if persistence is on and the insert succeeded. */
  private sessionId: string | null = null;

  constructor(opts: GameSessionOptions) {
    this.roomCode = opts.roomCode;
    this.onChange = opts.onChange;
    this.onStroke = opts.onStroke;
    this.recorder = opts.recorder;
    this.onPersistenceError = opts.onPersistenceError ?? (() => undefined);
    this.tickMs = opts.tickMs ?? TICK_MS;
    this.runner = new GameRunner({
      ...(opts.now ? { now: opts.now } : {}),
      adapters: [
        createTriviaAdapter(),
        createFestiveAdapter(),
        createBluffAdapter(),
        createSurveyAdapter(),
        createDrawAdapter(),
        // The colleague adapter needs the room (for its tenant + event scope) and the warm cache of
        // approved submissions; both are injected so this session stays ignorant of the store.
        ...(opts.colleague
          ? [createColleagueAdapter({ cache: opts.colleague.cache, room: opts.colleague.room })]
          : []),
      ],
      onComplete: (gameId, standings, finishedAt) => {
        // The room snapshot carries the summary; a broadcast is all the client needs.
        this.onChange();
        void this.persistFinished(gameId, standings, finishedAt);
      },
    });
    this.timer = setInterval(() => {
      this.tick();
    }, this.tickMs);
    // A room must not keep the process alive on shutdown.
    this.timer.unref();
  }

  /** Runs one tick; broadcasts only when the game actually changed. */
  tick(): void {
    if (this.disposed) return;
    const result = this.runner.tick();
    if (result.changed || result.finished) this.onChange();
  }

  startGame(gameId: GameId, config: Record<string, unknown>, seats: Seat[]): void {
    const result = this.runner.start(gameId, config, seats);
    if (result.ok) {
      // A new game starts a new drawing, so nothing from a previous one may replay onto it.
      this.strokes = new StrokeLog();
      this.sessionId = null;
      void this.persistStarted(gameId, seats.length);
      this.onChange();
    }
  }

  /**
   * Records the game's start, keeping the session id for the completion write.
   *
   * Failure is reported and swallowed: a database problem must not stop a game from running. The
   * consequence is a game with no results row, which the admin sees as missing rather than as a room
   * that would not start.
   */
  private async persistStarted(gameId: GameId, playerCount: number): Promise<void> {
    const recorder = this.recorder;
    if (!recorder) return;
    try {
      this.sessionId = await recorder.started({
        roomCode: this.roomCode,
        gameId,
        playerCount,
        startedAt: Date.now(),
      });
    } catch (error) {
      this.onPersistenceError(error);
    }
  }

  private async persistFinished(
    gameId: GameId,
    standings: Standing[],
    finishedAt: number,
  ): Promise<void> {
    const recorder = this.recorder;
    if (!recorder) return;
    try {
      // A game can finish before its `started` insert resolved, so wait for the id rather than
      // dropping the results. Without a session id there is nothing to attach results to.
      const sessionId = this.sessionId;
      if (!sessionId) {
        this.onPersistenceError(new Error(`no session id for finished ${gameId} game`));
        return;
      }
      await recorder.finished({ sessionId, finishedAt, standings });
    } catch (error) {
      this.onPersistenceError(error);
    }
  }

  /**
   * Records a streamed stroke batch and relays it.
   *
   * Returns `false` when the log refused it (over a cap), in which case the caller should tell the
   * drawer rather than silently dropping paint they can see on their own canvas.
   */
  recordStroke(batch: DrawStrokeIntent): boolean {
    const result = this.strokes.append(batch);
    if (!result.accepted) return false;
    if (result.op && this.onStroke) this.onStroke(result.op);
    return true;
  }

  /** Records an undo and relays the tombstone. */
  recordUndo(strokeId: string | null): void {
    const op = this.strokes.undo(strokeId);
    if (op && this.onStroke) this.onStroke(op);
  }

  /** Records a clear and relays the tombstone. */
  recordClear(): void {
    const op = this.strokes.clear();
    if (this.onStroke) this.onStroke(op);
  }

  /** Adds a seat if a game is running (late join). */
  syncSeats(seats: Seat[]): void {
    if (!this.runner.current) return;
    const known = new Set(this.runner.standings().map((s) => s.playerId));
    for (const seat of seats) {
      if (!known.has(seat.id)) this.runner.addPlayer(seat);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.runner.reset();
  }
}
