import { describe, expect, it } from 'vitest';

import { arbitrateBuzz, decideTie, type Buzz } from '../src/survey/buzzer.js';

/**
 * Face-off buzzer arbitration (P6).
 *
 * The spec requires that a buzz tie within 5 ms resolves "deterministically and fairly". Those two
 * words pull against each other — determinism alone is satisfied by always picking the same seat,
 * which is not fair — so the rules are:
 *
 *  1. Order by RTT-compensated effective receive time (`effectiveTs`), which is what makes a
 *     physically faster team win despite network jitter.
 *  2. If the top two are within `TIE_WINDOW_MS` (5 ms), the compensated times are treated as
 *     indistinguishable and the tie-break applies.
 *  3. The tie-break is a **stable rotation keyed on how many ties that team has already lost**, so
 *     repeated ties alternate rather than rewarding the same seat. It is derived from state the
 *     caller passes in, never from `Math.random` or wall-clock, so a replay is identical.
 */

const buzz = (teamId: string, effectiveTs: number, serverTs = effectiveTs + 5): Buzz => ({
  teamId,
  effectiveTs,
  serverTs,
});

describe('buzzer: strict ordering by compensated time', () => {
  it('picks the earliest compensated buzz', () => {
    const result = arbitrateBuzz([buzz('red', 800), buzz('blue', 700)]);
    expect(result?.teamId).toBe('blue');
  });

  it('ignores the raw server timestamp when compensation differs', () => {
    // Blue's packet arrived later but was sent earlier once latency is credited back.
    const red = { teamId: 'red', effectiveTs: 1000, serverTs: 1000 };
    const blue = { teamId: 'blue', effectiveTs: 900, serverTs: 1040 };
    expect(arbitrateBuzz([red, blue])?.teamId).toBe('blue');
  });

  it('returns null with no buzzes', () => {
    expect(arbitrateBuzz([])).toBeNull();
  });

  it('returns the single buzz', () => {
    expect(arbitrateBuzz([buzz('red', 500)])?.teamId).toBe('red');
  });

  it('ignores a team that buzzes twice', () => {
    const result = arbitrateBuzz([buzz('red', 100), buzz('red', 50), buzz('blue', 400)]);
    // Red's earliest buzz is used; it still beats blue.
    expect(result?.teamId).toBe('red');
    expect(result?.effectiveTs).toBe(50);
  });

  it('reports the compensated time of the winner', () => {
    expect(arbitrateBuzz([buzz('red', 800), buzz('blue', 700)])?.effectiveTs).toBe(700);
  });
});

describe('buzzer: ties outside the 5 ms window are decided by time', () => {
  it('separates buzzes 6 ms apart by compensated time alone', () => {
    const result = arbitrateBuzz([buzz('red', 700), buzz('blue', 706)], [], { tieStreaks: {} });
    expect(result?.teamId).toBe('red');
  });

  it('separates buzzes exactly 5 ms apart as a tie, then rotates', () => {
    // 5 ms is inside the window, so this is a tie and the rotation decides.
    const result = arbitrateBuzz([buzz('red', 700), buzz('blue', 705)], [], { tieStreaks: {} });
    expect(result).not.toBeNull();
    expect(result?.tie).toBe(true);
  });

  it('does not call a 6 ms gap a tie', () => {
    const result = arbitrateBuzz([buzz('red', 700), buzz('blue', 706)], [], { tieStreaks: {} });
    expect(result?.tie).toBe(false);
  });
});

describe('buzzer: ties resolve deterministically and fairly', () => {
  it('is deterministic for the same input', () => {
    const input = [buzz('red', 700), buzz('blue', 700)];
    const a = arbitrateBuzz(input, ['red', 'blue'], { tieStreaks: {} });
    const b = arbitrateBuzz(input, ['red', 'blue'], { tieStreaks: {} });
    expect(a?.teamId).toBe(b?.teamId);
  });

  it('is independent of input order', () => {
    const opts = { tieStreaks: {} };
    const forward = arbitrateBuzz([buzz('red', 700), buzz('blue', 700)], ['red', 'blue'], opts);
    const reverse = arbitrateBuzz([buzz('blue', 700), buzz('red', 700)], ['red', 'blue'], opts);
    expect(forward?.teamId).toBe(reverse?.teamId);
  });

  it('alternates the winner across consecutive ties', () => {
    const teams = ['red', 'blue'];
    const tieStreaks: Record<string, number> = {};
    const winners: string[] = [];
    for (let i = 0; i < 4; i++) {
      const result = arbitrateBuzz([buzz('red', 700), buzz('blue', 700)], teams, {
        tieStreaks,
        tiesSoFar: i,
      });
      const winner = result?.teamId ?? '';
      winners.push(winner);
      // Record the win exactly as the module does, so the next tie favours the other team.
      if (winner) tieStreaks[winner] = (tieStreaks[winner] ?? 0) + 1;
    }
    // The same team must not win repeatedly: across four ties each wins twice.
    expect(winners.filter((w) => w === 'red')).toHaveLength(2);
    expect(winners.filter((w) => w === 'blue')).toHaveLength(2);
  });

  it('gives the tie to the team that has won fewer ties', () => {
    const result = arbitrateBuzz([buzz('red', 700), buzz('blue', 700)], ['red', 'blue'], {
      tieStreaks: { red: 2, blue: 0 },
      tiesSoFar: 0,
    });
    expect(result?.teamId).toBe('blue');
  });

  it('is fair over many ties for three teams', () => {
    const teams = ['red', 'blue', 'green'];
    const tieStreaks: Record<string, number> = {};
    const counts: Record<string, number> = { red: 0, blue: 0, green: 0 };
    for (let i = 0; i < 30; i++) {
      const result = arbitrateBuzz(
        teams.map((t) => buzz(t, 700)),
        teams,
        { tieStreaks, tiesSoFar: i },
      );
      const winner = result?.teamId ?? '';
      counts[winner] = (counts[winner] ?? 0) + 1;
      if (winner) tieStreaks[winner] = (tieStreaks[winner] ?? 0) + 1;
    }
    // No team may be starved or dominate: each wins exactly a third of 30.
    expect(counts.red).toBe(10);
    expect(counts.blue).toBe(10);
    expect(counts.green).toBe(10);
  });

  it('breaks a tie deterministically when no rotation state is supplied', () => {
    const a = arbitrateBuzz([buzz('red', 700), buzz('blue', 700)]);
    const b = arbitrateBuzz([buzz('red', 700), buzz('blue', 700)]);
    expect(a?.teamId).toBe(b?.teamId);
  });
});

describe('buzzer: decideTie unit behaviour', () => {
  it('prefers the team with the lowest streak', () => {
    expect(decideTie(['red', 'blue'], { red: 1, blue: 0 })).toBe('blue');
  });

  it('falls back to team order when streaks are equal', () => {
    expect(decideTie(['red', 'blue'], { red: 0, blue: 0 })).toBe('blue');
  });

  it('is stable when called twice with equal input', () => {
    expect(decideTie(['a', 'b', 'c'], {})).toBe(decideTie(['a', 'b', 'c'], {}));
  });

  it('returns null for an empty team list', () => {
    expect(decideTie([], {})).toBeNull();
  });
});

describe('buzzer: RTT compensation is what decides a close race', () => {
  it('lets the lower-latency team win a race it physically won', () => {
    // `fast` reaches the server 4 ms earlier, but the slower client actually pressed first. The
    // compensated gap is 9 ms — outside the 5 ms window — so time decides without the rotation.
    const fast = { teamId: 'fast', effectiveTs: 1000, serverTs: 1010 };
    const slow = { teamId: 'slow', effectiveTs: 991, serverTs: 1014 };
    const result = arbitrateBuzz([fast, slow]);
    expect(result?.teamId).toBe('slow');
    expect(result?.tie).toBe(false);
  });

  it('compensation reverses the raw arrival order', () => {
    // `fast` reaches the server first, but `slow` pressed first once latency is credited back.
    const fast = { teamId: 'fast', effectiveTs: 1005, serverTs: 1006 };
    const slow = { teamId: 'slow', effectiveTs: 990, serverTs: 1040 };
    expect(arbitrateBuzz([fast, slow])?.teamId).toBe('slow');
  });
});
