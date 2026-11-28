/**
 * Face-off buzzer arbitration (P6).
 *
 * Two words govern this file: **deterministic** and **fair**.
 *
 *  - Deterministic: the same inputs must always produce the same winner, with no `Math.random`, no
 *    ambient clock, and no dependence on the order buzzes arrived in the list. A replay of a room
 *    must reach the same board.
 *  - Fair: determinism alone is satisfied by always picking the same seat, so ties must rotate.
 *
 * The result therefore depends only on (a) RTT-compensated times and (b) tie-streak state the caller
 * owns and persists in the game state.
 */

export type Buzz = {
  teamId: string;
  /** RTT-compensated press time (Section 3.5) — the quantity that actually decides a race. */
  effectiveTs: number;
  /** Raw server receive time, kept so the host can show the raw race if it ever needs explaining. */
  serverTs: number;
};

export type BuzzOutcome = {
  teamId: string;
  effectiveTs: number;
  serverTs: number;
  /** True when the win was decided by the rotation rather than by being measurably faster. */
  tie: boolean;
};

/**
 * Times within this window are indistinguishable.
 *
 * The spec names 5 ms. Below it, network jitter and the server's own timer resolution dominate, so
 * declaring a "winner" from the raw numbers would reward whichever packet happened to land first.
 */
export const TIE_WINDOW_MS = 5;

/** How many ties each team has already **won**; the fewest-won team gets the next tie. */
export type TieStreaks = Readonly<Record<string, number>>;

export type ArbitrateOptions = {
  tieStreaks?: TieStreaks;
  /** How many ties have already been decided in this game; drives the rotation. */
  tiesSoFar?: number;
};

/**
 * Picks the winner among teams that are tied within the window.
 *
 * The team that has won the **fewest** ties so far wins the next one — that is the fairness rule, and
 * it is why the caller must count tie *wins*: counting losses leaves the team that never won stuck at
 * zero and it wins forever. Equally-fair candidates rotate by the number of ties already decided, so
 * even a caller that only increments a counter gets alternation. `null` when there are no teams.
 */
export function decideTie(
  teams: readonly string[],
  tieWins: TieStreaks,
  tiesSoFar = 0,
): string | null {
  if (teams.length === 0) return null;
  const ordered = [...teams].sort((a, b) => a.localeCompare(b));
  const wins = (team: string): number => tieWins[team] ?? 0;

  const fewestWins = Math.min(...ordered.map(wins));
  const contenders = ordered.filter((team) => wins(team) === fewestWins);
  // Among equally-fair candidates, rotate by how many ties have already been decided.
  const index = ((tiesSoFar % contenders.length) + contenders.length) % contenders.length;
  return contenders[index] ?? null;
}

/**
 * Arbitrates a face-off.
 *
 * Each team's **earliest** buzz counts, so a team that tapped twice cannot gain an advantage or
 * corrupt the ordering. `teams` supplies the rotation order for ties; when omitted, the teams in the
 * buzz list are used, sorted, so the outcome stays independent of arrival order.
 *
 * Returns `null` when nobody buzzed.
 */
export function arbitrateBuzz(
  buzzes: readonly Buzz[],
  teams: readonly string[] = [],
  opts: ArbitrateOptions = {},
): BuzzOutcome | null {
  if (buzzes.length === 0) return null;

  // Earliest buzz per team.
  const earliest = new Map<string, Buzz>();
  for (const entry of buzzes) {
    const current = earliest.get(entry.teamId);
    if (!current || entry.effectiveTs < current.effectiveTs) earliest.set(entry.teamId, entry);
  }

  const ordered = [...earliest.values()].sort(
    (a, b) => a.effectiveTs - b.effectiveTs || a.teamId.localeCompare(b.teamId),
  );

  const first = ordered[0];
  if (!first) return null;

  // Everyone within the window of the fastest is a candidate for the tie-break.
  const ties = ordered.filter((entry) => entry.effectiveTs - first.effectiveTs <= TIE_WINDOW_MS);
  const rotationOrder =
    teams.length > 0
      ? teams.filter((team) => ties.some((t) => t.teamId === team))
      : ties.map((t) => t.teamId).sort((a, b) => a.localeCompare(b));

  if (ties.length === 1) {
    return {
      teamId: first.teamId,
      effectiveTs: first.effectiveTs,
      serverTs: first.serverTs,
      tie: false,
    };
  }

  const winnerId =
    decideTie(rotationOrder, opts.tieStreaks ?? {}, opts.tiesSoFar ?? 0) ?? first.teamId;
  const winner = ties.find((t) => t.teamId === winnerId) ?? first;
  return {
    teamId: winner.teamId,
    effectiveTs: winner.effectiveTs,
    serverTs: winner.serverTs,
    tie: true,
  };
}
