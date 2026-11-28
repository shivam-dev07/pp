import type { FacilitatorCmd, Standing } from '@party/game-engine';
import { createRng, type GameId, type GameSummary, type GameViewPayload } from '@party/protocol';

import type { ErasedModule, GameConfig, ModuleAdapter, Seat } from './types.js';

/**
 * The generic game runner (P4 task 2).
 *
 * Owns everything impure — the clock, the tick loop, seat routing, per-role view projection and
 * summaries — so modules stay pure and deterministic. One runner per room, one active game at a time.
 */

export type GameRun = {
  gameId: GameId;
  module: ErasedModule;
  state: unknown;
  startedAt: number;
  lastTickAt: number;
};

export type IntentOutcome = { ok: true } | { ok: false; code: string; message: string };

export type OnGameComplete = (gameId: GameId, standings: Standing[], finishedAt: number) => void;

export class GameRunner {
  private run: GameRun | null = null;
  private completedAt: number | null = null;
  private completions = 0;
  private readonly now: () => number;
  private readonly adapters: Map<GameId, ModuleAdapter>;
  private readonly onComplete: OnGameComplete | undefined;

  constructor(opts: {
    now?: () => number;
    adapters: ModuleAdapter[];
    onComplete?: OnGameComplete;
  }) {
    this.now = opts.now ?? Date.now;
    this.adapters = new Map(opts.adapters.map((a) => [a.id, a]));
    this.onComplete = opts.onComplete;
  }

  /** The active game, if any. */
  get current(): GameRun | null {
    return this.run;
  }

  get activeGameId(): GameId | null {
    return this.run?.gameId ?? null;
  }

  /** Games completed by this runner (used by tests and metrics). */
  get completedGames(): number {
    return this.completions;
  }

  /** `true` once the active game has reached its terminal phase. */
  get isFinished(): boolean {
    return this.run ? this.run.module.isComplete(this.run.state) : false;
  }

  /** Starts a game. Refuses while another is still running, which keeps state ownership unambiguous. */
  start(
    gameId: GameId,
    config: GameConfig,
    seats: Seat[],
    opts: { seed?: number } = {},
  ):
    | {
        ok: true;
        value: GameRun;
      }
    | {
        ok: false;
        code: string;
        message: string;
      } {
    if (this.run && !this.run.module.isComplete(this.run.state)) {
      return { ok: false, code: 'GAME_IN_PROGRESS', message: 'A game is already running.' };
    }
    const adapter = this.adapters.get(gameId);
    if (!adapter) {
      return { ok: false, code: 'UNKNOWN_GAME', message: `No module is registered for ${gameId}.` };
    }
    const now = this.now();
    // The seed is injectable so a replayed or test game is byte-identical.
    const rng = createRng(opts.seed ?? Math.floor(Math.random() * 2 ** 31));
    // The adapter validates the host's config, so a bad value throws (a ZodError). Catching it here
    // keeps the runner's declared `Result` honest: a caller that checks `ok` must never also need a
    // try/catch, and `this.run` is left untouched so a failed start cannot half-open a game.
    let created: { module: ErasedModule; state: unknown };
    try {
      created = adapter.create(config, seats, rng, now);
    } catch (error) {
      return {
        ok: false,
        code: 'INVALID_GAME_CONFIG',
        message: error instanceof Error ? error.message : 'Invalid game configuration.',
      };
    }
    const { module, state } = created;
    this.run = { gameId, module, state, startedAt: now, lastTickAt: now };
    // A new game must be able to complete; `completedAt` belongs to the previous one.
    this.completedAt = null;
    return { ok: true, value: this.run };
  }

  /** Advances the active game. */
  tick(): { changed: boolean; finished: boolean } {
    const run = this.run;
    if (!run) return { changed: false, finished: false };
    const now = this.now();
    run.lastTickAt = now;
    const next = run.module.onTick(run.state, { now });
    // Modules return the same reference when nothing changed, so this is exact and allocation-free.
    const changed = next !== run.state;
    run.state = next;
    const finished = run.module.isComplete(run.state);
    if (finished) this.complete(now);
    return { changed, finished };
  }

  private complete(now: number): void {
    // Fire once per game even if the tick loop keeps running after completion.
    if (!this.run || this.completedAt !== null) return;
    this.completedAt = now;
    this.completions++;
    this.onComplete?.(this.run.gameId, this.run.module.standings(this.run.state), now);
  }

  /** Routes an intent from a seat to the module. */
  intent(playerId: string, intent: unknown, rttMs = 0): IntentOutcome {
    const run = this.run;
    if (!run) return { ok: false, code: 'NO_GAME', message: 'No game is running.' };
    const serverTs = this.now();
    // RTT compensation: the answer is treated as having happened half a round trip earlier, so a
    // player on a slow connection is not penalised by their ping.
    const effectiveTs = serverTs - Math.floor(rttMs / 2);
    const result = run.module.onIntent(run.state, playerId, intent, {
      serverTs,
      effectiveTs,
      rttMs,
    });
    if (!result.ok) return { ok: false, code: result.code, message: result.message };
    run.state = result.value;
    if (run.module.isComplete(run.state)) this.complete(serverTs);
    return { ok: true };
  }

  facilitator(cmd: FacilitatorCmd): IntentOutcome {
    const run = this.run;
    if (!run) return { ok: false, code: 'NO_GAME', message: 'No game is running.' };
    const result = run.module.onFacilitator(run.state, cmd);
    if (!result.ok) return { ok: false, code: result.code, message: result.message };
    run.state = result.value;
    const now = this.now();
    if (run.module.isComplete(run.state)) this.complete(now);
    return { ok: true };
  }

  /** Adds a seat that joined mid-game; modules decide whether retroactive points are possible. */
  addPlayer(seat: Seat): boolean {
    const run = this.run;
    if (!run) return false;
    run.state = run.module.addPlayer(
      run.state,
      { id: seat.id, name: seat.name, team: seat.team },
      this.now(),
    );
    return true;
  }

  /**
   * A departed seat simply stops answering and their score stands — the module contract has no
   * removal. Returns false to make that explicit to callers.
   */
  removePlayer(): boolean {
    return false;
  }

  /** The view for a given observer; hosts and facilitators get the host projection. */
  viewFor(playerId: string | null, elevated: boolean): GameViewPayload | null {
    const run = this.run;
    if (!run) return null;
    const vm = elevated
      ? run.module.hostView(run.state)
      : run.module.playerView(run.state, playerId ?? '');
    // `data` is module-shaped JSON; the phase/paused envelope fields are merged in so the client can
    // render a generic timer without knowing which game it is.
    const data = (typeof vm.data === 'object' && vm.data !== null ? vm.data : {}) as Record<
      string,
      unknown
    >;
    return {
      gameId: run.gameId,
      view: elevated ? 'host' : 'player',
      payload: { ...data, phase: vm.phase, paused: vm.paused },
      deadline: vm.deadline,
    };
  }

  standings(): Standing[] {
    return this.run ? this.run.module.standings(this.run.state) : [];
  }

  /** Builds the persisted summary for the active game. */
  summary(round: number, finishedAt: number): GameSummary | null {
    const run = this.run;
    if (!run) return null;
    const standings = run.module.standings(run.state).slice(0, 10);
    return {
      gameId: run.gameId,
      round,
      finishedAt,
      top: standings.map((s) => ({ playerId: s.playerId, name: s.name, score: s.score })),
    };
  }

  /** Clears the active game (between rooms, or on teardown). */
  reset(): void {
    this.run = null;
    this.completedAt = null;
  }
}
