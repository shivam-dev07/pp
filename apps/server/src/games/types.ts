import type {
  FacilitatorCmd,
  HostViewModel,
  IntentContext,
  PlayerRef,
  PlayerViewModel,
  Result,
  Standing,
} from '@party/game-engine';
import type { GameId, Rng } from '@party/protocol';

/**
 * The generic game runner's module surface (P4 task 2).
 *
 * Modules are pure, so the runner owns everything impure: the clock, the tick loop, routing intents
 * from sockets to seats, projecting per-role views and producing summaries.
 *
 * The runner stores state as `unknown` and never inspects it — it only hands it back to the module
 * that created it. Each adapter is the single place that pairs a module with the state it produces,
 * which is what makes the erasure sound; `test/games/runner.test.ts` exercises the pairing end to end.
 */

export type Seat = { id: string; name: string; team: string | null };
export type GameConfig = Record<string, unknown>;

/** Type-erased module used by the runner. State stays opaque to everything but its own module. */
export type ErasedModule = {
  readonly id: GameId;
  onIntent(state: unknown, playerId: string, intent: unknown, ctx: IntentContext): Result<unknown>;
  onTick(state: unknown, ctx: { now: number }): unknown;
  onFacilitator(state: unknown, cmd: FacilitatorCmd): Result<unknown>;
  hostView(state: unknown): HostViewModel;
  playerView(state: unknown, playerId: string): PlayerViewModel;
  standings(state: unknown): Standing[];
  isComplete(state: unknown): boolean;
  addPlayer(state: unknown, player: PlayerRef, now: number): unknown;
};

export type ModuleAdapter = {
  id: GameId;
  /** Builds the module and its initial, fully loaded state. */
  create(
    config: GameConfig,
    seats: Seat[],
    rng: Rng,
    now: number,
  ): { module: ErasedModule; state: unknown };
};
