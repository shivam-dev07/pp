import type { GameId, Rng } from '@party/protocol';

/**
 * The game module contract (Section 3.4). Modules are pure: deterministic given an injected Rng
 * and `now`, JSON-serializable state, and no I/O or ambient clock/randomness.
 */

export type Result<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const err = <T = never>(code: string, message: string): Result<T> => ({
  ok: false,
  code,
  message,
});

export type PlayerRef = {
  id: string;
  name: string;
  team: string | null;
};

export type Standing = {
  playerId: string;
  name: string;
  score: number;
  rank: number;
  team: string | null;
};

export type IntentContext = {
  serverTs: number;
  /** RTT-compensated effective receive time (Section 3.5). */
  effectiveTs: number;
  rttMs: number;
};

export type FacilitatorCmd =
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'skip' }
  | { type: 'extendTimer'; amountMs: number }
  | { type: 'showLeaderboard' }
  | { type: 'hideLeaderboard' }
  | { type: 'endGame' }
  | { type: 'override'; data: unknown };

export type HostViewModel = {
  phase: string;
  deadline: number | null;
  paused: boolean;
  /** Module-specific render data, JSON-serializable. */
  data: unknown;
};

export type PlayerViewModel = {
  phase: string;
  deadline: number | null;
  paused: boolean;
  data: unknown;
};

export type GameModule<Config, State, Intent> = {
  id: GameId;
  validateConfig(raw: unknown): Config;
  init(config: Config, players: PlayerRef[], rng: Rng, now: number): State;
  onIntent(state: State, playerId: string, intent: Intent, ctx: IntentContext): Result<State>;
  onTick(state: State, ctx: { now: number }): State;
  onFacilitator(state: State, cmd: FacilitatorCmd): Result<State>;
  hostView(state: State): HostViewModel;
  playerView(state: State, playerId: string): PlayerViewModel;
  standings(state: State): Standing[];
  /** True when the module has reached its terminal phase (server persists results). */
  isComplete(state: State): boolean;
  /** Adds a player who joined mid-game; must not award retroactive points. */
  addPlayer(state: State, player: PlayerRef, now: number): State;
};

/**
 * Ranks a score list descending. Ties (equal score) share a rank (standard competition ranking)
 * and are ordered by `tiebreak` ascending — earlier cumulative answer time wins (P4) — then id.
 */
export function rankStandings(
  entries: {
    playerId: string;
    name: string;
    team: string | null;
    score: number;
    tiebreak: number;
  }[],
): Standing[] {
  const sorted = entries
    .slice()
    .sort(
      (a, b) =>
        b.score - a.score || a.tiebreak - b.tiebreak || a.playerId.localeCompare(b.playerId),
    );
  let lastScore: number | null = null;
  let lastRank = 0;
  return sorted.map((e, i) => {
    const rank = lastScore !== null && e.score === lastScore ? lastRank : i + 1;
    lastScore = e.score;
    lastRank = rank;
    return { playerId: e.playerId, name: e.name, score: e.score, rank, team: e.team };
  });
}

/** Case/diacritic-insensitive text normalization shared by free-text games. */
export function foldText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Levenshtein edit distance with an early-exit bound. Returns `max + 1` when the true distance
 * exceeds `max`, so callers can test `distance <= max`.
 */
export function editDistance(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  // Int32Array is pre-filled with 0 and always stores a number, so `at()` is total here even
  // under noUncheckedIndexedAccess (which flags ordinary element reads).
  const at = (arr: Int32Array, i: number): number => arr[i] ?? 0;
  let prev = new Int32Array(b.length + 1);
  let cur = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(at(prev, j) + 1, at(cur, j - 1) + 1, at(prev, j - 1) + cost);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return at(prev, b.length);
}
