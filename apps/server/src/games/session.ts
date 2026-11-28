import type { GameId } from '@party/protocol';

import { createBluffAdapter } from './adapters/bluff.js';
import { createSurveyAdapter } from './adapters/survey.js';
import { createTriviaAdapter } from './adapters/trivia.js';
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

export type GameSessionOptions = {
  roomCode: string;
  /** Broadcasts the current game state to every seat in the room. */
  onChange: () => void;
  /** Resolves the room's current seats, so a late joiner can be added mid-game. */
  seats: () => Seat[];
  now?: () => number;
  /** Tick interval; game timers are coarse (seconds), so 200 ms is smooth without being hot. */
  tickMs?: number;
};

/** How often the loop runs by default. */
export const TICK_MS = 200;

export class GameSession {
  readonly roomCode: string;
  readonly runner: GameRunner;
  private timer: NodeJS.Timeout | null = null;
  private readonly onChange: () => void;
  private readonly tickMs: number;
  private disposed = false;

  constructor(opts: GameSessionOptions) {
    this.roomCode = opts.roomCode;
    this.onChange = opts.onChange;
    this.tickMs = opts.tickMs ?? TICK_MS;
    this.runner = new GameRunner({
      ...(opts.now ? { now: opts.now } : {}),
      adapters: [createTriviaAdapter(), createBluffAdapter(), createSurveyAdapter()],
      onComplete: () => {
        // The room snapshot carries the summary; a broadcast is all the client needs.
        this.onChange();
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
    if (result.ok) this.onChange();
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
