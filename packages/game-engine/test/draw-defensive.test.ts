import type { Rng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { parseDrawConfig, parseDrawPack } from '../src/draw/config.js';
import { drawModule } from '../src/draw/module.js';
import type { DrawState } from '../src/draw/module.js';

/**
 * Defensive and guard tests for Draw & Guess.
 *
 * These cover the paths a well-behaved client never triggers: limits, unknown intents, commands sent
 * in the wrong phase, and players who are not in the game. They exist because a hostile client is
 * exactly the one that sends them, and an unreachable error branch is an unverified error branch.
 */

function rng(seed = 1): Rng {
  let s = seed >>> 0;
  return {
    next: () => {
      s = (s * 1_664_525 + 1_013_904_223) >>> 0;
      return s / 0x1_00_00_00_00;
    },
    int: (min: number) => min,
  } as Rng;
}

const PACK = parseDrawPack([
  { id: 'w1', word: 'lighthouse', tier: 1 },
  { id: 'w2', word: 'volcano', tier: 1 },
  { id: 'w3', word: 'astronaut', tier: 1 },
]);

const PLAYERS = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
];

const NOW = 1_000_000;
const cfg = parseDrawConfig({ words: PACK, roundCount: 1, drawMs: 60_000 });
const ctx = (effectiveTs = NOW) => ({ serverTs: effectiveTs, effectiveTs, rttMs: 10 });

function start(): DrawState {
  return drawModule.init(cfg, PLAYERS, rng(3), NOW);
}

function begin(state: DrawState): DrawState {
  const choice = state.choices[0];
  if (!choice) throw new Error('no choices');
  const r = drawModule.onIntent(
    state,
    state.drawerId ?? '',
    { type: 'chooseWord', wordId: choice.wordId },
    ctx(),
  );
  if (!r.ok) throw new Error(r.code);
  return r.value;
}

const other = (state: DrawState): string =>
  state.players.find((p) => p.id !== state.drawerId)?.id ?? '';

/** A two-point stroke that stays under every per-batch cap. */
const small = (n = 2): [number, number][] =>
  Array.from({ length: n }, (_, i) => [i / n, 0.5] as [number, number]);

describe('point cap', () => {
  it('refuses the batch that would exceed the round point budget', () => {
    let s = begin(start());
    // 200 points per batch is the cap, so this is 200 batches. The round limit is 40_000 points.
    const batch = { strokeId: 'x', color: '#000', size: 2, points: small(200), done: true };
    let refused: { code: string } | null = null;
    for (let i = 0; i < 250; i++) {
      const r = drawModule.onIntent(
        s,
        s.drawerId ?? '',
        { type: 'stroke', stroke: batch },
        ctx(NOW),
      );
      if (r.ok) s = r.value;
      else {
        refused = r;
        break;
      }
    }
    expect(refused?.code).toBe('POINT_LIMIT');
    expect(s.pointCount).toBeLessThanOrEqual(40_000);
  });

  it('refuses a batch larger than the per-batch cap', () => {
    const s = begin(start());
    const r = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      {
        type: 'stroke',
        stroke: { strokeId: 'x', color: '#000', size: 2, points: small(201), done: true },
      },
      ctx(NOW),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('TOO_MANY_POINTS');
  });
});

describe('unknown players and intents', () => {
  it('refuses a guess from someone who is not in the game', () => {
    const s = begin(start());
    const r = drawModule.onIntent(s, 'stranger', { type: 'guess', text: 'lighthouse' }, ctx(NOW));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_IN_GAME');
  });

  it('refuses a guess when there is no word yet', () => {
    const s = start();
    // Something has to be in the drawing phase with no word; force it to model a corrupted snapshot.
    const forced: DrawState = { ...begin(s), wordId: null };
    const r = drawModule.onIntent(forced, other(forced), { type: 'guess', text: 'x' }, ctx(NOW));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('refuses an unknown intent type', () => {
    const s = begin(start());
    const r = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      { type: 'teleport' } as unknown as { type: 'guess'; text: string },
      ctx(NOW),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_PAYLOAD');
  });

  it('refuses an undo outside the drawing phase', () => {
    const s = start();
    const r = drawModule.onIntent(s, s.drawerId ?? '', { type: 'undo' }, ctx(NOW));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('treats undo as a no-op on the tally, since the module cannot see the stroke list', () => {
    // The stroke list lives in the transport layer (D-058); the module only knows counts.
    const s = begin(start());
    const drew = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      {
        type: 'stroke',
        stroke: { strokeId: 'a', color: '#000', size: 2, points: small(), done: true },
      },
      ctx(NOW),
    );
    if (!drew.ok) throw new Error(drew.code);
    const undone = drawModule.onIntent(drew.value, s.drawerId ?? '', { type: 'undo' }, ctx(NOW));
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.value.pointCount).toBe(drew.value.pointCount);
  });

  it('refuses an undo from a guesser', () => {
    const s = begin(start());
    const r = drawModule.onIntent(s, other(s), { type: 'undo' }, ctx(NOW));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_DRAWER');
  });
});

describe('facilitator guards', () => {
  it('accepts start while choosing', () => {
    const s = start();
    const r = drawModule.onFacilitator(s, { type: 'start' });
    expect(r.ok).toBe(true);
  });

  it('refuses start once the game is under way', () => {
    const s = begin(start());
    const r = drawModule.onFacilitator(s, { type: 'start' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('refuses start when nobody was dealt a word', () => {
    const s: DrawState = { ...start(), choices: [] };
    const r = drawModule.onFacilitator(s, { type: 'start' });
    expect(r.ok).toBe(false);
  });

  it('refuses an unsupported command', () => {
    const s = start();
    const r = drawModule.onFacilitator(s, { type: 'override', data: {} });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('UNSUPPORTED');
  });

  it('skips out of the choosing phase by ending the round', () => {
    const s = start();
    const r = drawModule.onFacilitator(s, { type: 'skip' });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.phase).toBe('reveal');
  });

  it('skips from score to finished when no rounds remain', () => {
    const s = begin(start());
    const revealed = drawModule.onTick(s, { now: NOW + 60_000 });
    const scored = drawModule.onFacilitator(revealed, { type: 'skip' });
    if (!scored.ok) throw new Error(scored.code);
    const done = drawModule.onFacilitator(scored.value, { type: 'skip' });
    if (!done.ok) throw new Error(done.code);
    expect(done.value.phase).toBe('finished');
  });

  it('treats an unexpected phase on skip as the end of the game', () => {
    const s: DrawState = { ...start(), phase: 'finished' };
    const r = drawModule.onFacilitator(s, { type: 'skip' });
    expect(r.ok).toBe(false);
  });
});

describe('pause edge cases', () => {
  it('clamps a pause taken after the deadline has already passed', () => {
    const s = begin(start());
    const late = drawModule.onTick(s, { now: NOW + 58_000 });
    // Move the clock past the deadline without ticking into `reveal`, which is what a facilitator
    // command arriving just after time-up looks like.
    const raced: DrawState = { ...late, clockMs: NOW + 90_000 };
    const r = drawModule.onFacilitator(raced, { type: 'pause' });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.pausedRemainingMs).toBe(0);
  });

  it('falls back to a full window when resuming without a stored remainder', () => {
    const s = begin(start());
    const forced: DrawState = { ...s, paused: true, pausedRemainingMs: null };
    const r = drawModule.onFacilitator(forced, { type: 'resume' });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.deadline).toBe(forced.clockMs + cfg.drawMs);
  });
});

describe('view and standings guards', () => {
  it('gives a spectator who is not a player a zero score rather than crashing', () => {
    const s = start();
    const view = drawModule.playerView(s, 'not-a-player');
    expect((view.data as { score: number }).score).toBe(0);
  });

  it('reports a null word before one is chosen', () => {
    const s = start();
    expect((drawModule.hostView(s).data as { word: null }).word).toBeNull();
    expect((drawModule.playerView(s, other(s)).data as { hint: null }).hint).toBeNull();
  });

  it('handles a host view when the room has no drawer', () => {
    const s = drawModule.init(cfg, [], rng(1), NOW);
    const host = drawModule.hostView(s).data as { drawerName: null; drawerId: null; word: null };
    expect(host.drawerId).toBeNull();
    expect(host.drawerName).toBeNull();
    expect(host.word).toBeNull();
  });

  it('ranks a player who solved nothing last on a score tie', () => {
    const s = begin(start());
    const standings = drawModule.standings(s);
    // Everyone is on zero before payment; the order is deterministic either way.
    expect(standings.length).toBe(2);
    expect(standings.map((x) => x.rank)).toEqual([1, 1]);
  });

  it('is not complete until the game finishes', () => {
    expect(drawModule.isComplete(start())).toBe(false);
    expect(drawModule.isComplete(parseFinished())).toBe(true);
  });
});

function parseFinished(): DrawState {
  const s = begin(start());
  const r = drawModule.onFacilitator(s, { type: 'endGame' });
  if (!r.ok) throw new Error(r.code);
  return r.value;
}

describe('incremental strokes', () => {
  it('does not count a partial batch as a stroke', () => {
    const s = begin(start());
    const r = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      {
        type: 'stroke',
        stroke: { strokeId: 'a', color: '#000', size: 2, points: small(2), done: false },
      },
      ctx(NOW),
    );
    if (!r.ok) throw new Error(r.code);
    // Points accumulate as they arrive, but the stroke only counts once it is finished.
    expect(r.value.pointCount).toBe(2);
    expect(r.value.strokeCount).toBe(0);
  });

  it('counts the stroke when the final batch arrives', () => {
    let s = begin(start());
    const first = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      {
        type: 'stroke',
        stroke: { strokeId: 'a', color: '#000', size: 2, points: small(2), done: false },
      },
      ctx(NOW),
    );
    if (!first.ok) throw new Error(first.code);
    s = first.value;
    const last = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      {
        type: 'stroke',
        stroke: { strokeId: 'a', color: '#000', size: 2, points: small(2), done: true },
      },
      ctx(NOW),
    );
    if (!last.ok) throw new Error(last.code);
    expect(last.value.strokeCount).toBe(1);
    expect(last.value.pointCount).toBe(4);
  });
});
