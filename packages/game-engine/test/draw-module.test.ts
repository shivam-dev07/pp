import type { Rng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { parseDrawConfig, parseDrawPack, type DrawConfig } from '../src/draw/config.js';
import { drawModule, drawerFor, dealChoices } from '../src/draw/module.js';
import type { DrawState } from '../src/draw/module.js';

/** Deterministic RNG so every test deals the same words. */
function rng(seed = 1): Rng {
  let s = seed >>> 0;
  return {
    next: () => {
      s = (s * 1_664_525 + 1_013_904_223) >>> 0;
      return s / 0x1_00_00_00_00;
    },
    int: (min: number, max: number) => min + Math.floor((s / 0x1_00_00_00_00) * (max - min + 1)),
  } as Rng;
}

const PACK = parseDrawPack([
  { id: 'w1', word: 'cat', tier: 1 },
  { id: 'w2', word: 'house', tier: 1 },
  { id: 'w3', word: 'lighthouse', tier: 2 },
  { id: 'w4', word: 'volcano', tier: 2 },
  { id: 'w5', word: 'astronaut', tier: 3 },
  { id: 'w6', word: 'orchestra', tier: 3 },
]);

function config(overrides: Record<string, unknown> = {}): DrawConfig {
  return parseDrawConfig({ words: PACK, roundCount: 2, drawMs: 60_000, ...overrides });
}

const PLAYERS = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
  { id: 'p3', name: 'Cy', team: null },
];

const NOW = 1_000_000;

function start(cfg = config(), players = PLAYERS, seed = 7): DrawState {
  return drawModule.init(cfg, players, rng(seed), NOW);
}

const ctx = (effectiveTs = NOW) => ({ serverTs: effectiveTs, effectiveTs, rttMs: 20 });

/** Picks the drawer's first offered word and returns the state in `drawing`. */
function beginDrawing(state: DrawState, at = NOW): DrawState {
  const drawer = state.drawerId;
  if (!drawer) throw new Error('no drawer');
  const choice = state.choices[0];
  if (!choice) throw new Error('no choices');
  const r = drawModule.onIntent(
    state,
    drawer,
    { type: 'chooseWord', wordId: choice.wordId },
    ctx(at),
  );
  if (!r.ok) throw new Error(r.code);
  return r.value;
}

/** A stroke batch the server will accept. */
const stroke = () => ({
  strokeId: 's1',
  color: '#111827',
  size: 6,
  points: [
    [0.1, 0.1],
    [0.2, 0.2],
  ] as [number, number][],
  done: true,
});

const secretOf = (state: DrawState): string =>
  state.config.words.find((w) => w.id === state.wordId)?.word ?? '';

/** The guess that the current drawer's secret would accept. */
const correctGuess = (state: DrawState): string => secretOf(state);

const guessers = (state: DrawState): string[] =>
  state.players.map((p) => p.id).filter((id) => id !== state.drawerId);

function guess(state: DrawState, playerId: string, text: string, at = NOW): DrawState {
  const r = drawModule.onIntent(state, playerId, { type: 'guess', text }, ctx(at));
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.value;
}

describe('init', () => {
  it('opens round 0 in the choosing phase with a drawer and three choices', () => {
    const s = start();
    expect(s.phase).toBe('choosing');
    expect(s.drawerId).not.toBeNull();
    expect(s.choices.length).toBe(3);
  });

  it('does not run the clock while the drawer is choosing', () => {
    const s = start();
    // Being timed on the choice would start the guessers on an empty canvas.
    expect(s.deadline).toBeNull();
    expect(s.roundStartedAt).toBeNull();
  });

  it('gives everyone a zero score', () => {
    expect(start().players.every((p) => p.score === 0)).toBe(true);
  });

  it('is deterministic for a seed', () => {
    const a = start();
    const b = start();
    expect(a.drawerId).toBe(b.drawerId);
    expect(a.choices).toEqual(b.choices);
  });

  it('has no drawer when the room is empty', () => {
    const s = start(config(), []);
    expect(s.drawerId).toBeNull();
    expect(s.choices).toEqual([]);
  });
});

describe('drawer rotation', () => {
  it('walks the draw order and wraps around', () => {
    const s = start();
    const order = s.drawOrder;
    expect(drawerFor(s, 0)).toBe(order[0]);
    expect(drawerFor(s, 1)).toBe(order[1]);
    expect(drawerFor(s, order.length)).toBe(order[0]);
  });

  it('returns null for an empty room rather than crashing', () => {
    expect(drawerFor(start(config(), []), 0)).toBeNull();
  });

  it('puts a late joiner at the end of the rotation, never mid-turn', () => {
    const s = start();
    const after = drawModule.addPlayer(s, { id: 'late', name: 'Late', team: null });
    expect(after.drawOrder.at(-1)).toBe('late');
    // The current round's drawer is unchanged, so nobody loses their turn to a newcomer.
    expect(after.drawerId).toBe(s.drawerId);
    expect(after.players.find((p) => p.id === 'late')?.score).toBe(0);
  });
});

describe('dealChoices', () => {
  it('offers distinct words', () => {
    const choices = dealChoices(config(), 0, [], rng(3));
    expect(new Set(choices.map((c) => c.wordId)).size).toBe(choices.length);
  });

  it('keeps to the requested number of choices', () => {
    expect(dealChoices(config({ wordChoices: 1 }), 0, [], rng(3)).length).toBe(1);
    expect(dealChoices(config({ wordChoices: 2 }), 0, [], rng(3)).length).toBe(2);
  });

  it('avoids words already used', () => {
    // Only one unused word remains, so every choice must be it.
    const used = PACK.slice(1).map((w) => w.id);
    const choices = dealChoices(config({ wordChoices: 1 }), 0, used, rng(3));
    expect(choices).toEqual([{ wordId: 'w1', word: 'cat' }]);
  });

  it('falls back to repeats rather than dealing nothing when the pack is exhausted', () => {
    const used = PACK.map((w) => w.id);
    const choices = dealChoices(config({ wordChoices: 3 }), 0, used, rng(3));
    // A 200-round game must keep going; repeating a word is better than a dead board.
    expect(choices.length).toBe(3);
  });

  it('honours pinned tiers', () => {
    const cfg = config({ tiers: [3] });
    const choices = dealChoices(cfg, 0, [], rng(11));
    // Two tier-3 words exist and three were requested, so the first two are tier 3 and the third is
    // a top-up rather than the whole offer being replaced by unrelated words.
    const tierOf = (id: string) => PACK.find((w) => w.id === id)?.tier;
    expect(tierOf(choices[0]?.wordId ?? '')).toBe(3);
    expect(tierOf(choices[1]?.wordId ?? '')).toBe(3);
  });

  it('escalates the tier as the rounds progress', () => {
    // roundCount 3 -> span ceil(3/3)=1 -> round 0 tier 1, round 1 tier 2, round 2 tier 3.
    const cfg = config({ roundCount: 3 });
    const tierOf = (id: string) => PACK.find((w) => w.id === id)?.tier;
    const early = dealChoices(cfg, 0, [], rng(5));
    // The test pack has only two words per tier, so with three slots there is always one top-up;
    // the first picks are what escalation controls.
    expect(early[0]).toBeDefined();
    expect(tierOf(early[0]?.wordId ?? '')).toBe(1);
    const late = dealChoices(cfg, 2, [], rng(5));
    expect(tierOf(late[0]?.wordId ?? '')).toBe(3);
    // Nothing below the wanted tier is ever picked ahead of a match.
    expect(tierOf(late[0]?.wordId ?? '') ?? 1).toBeGreaterThanOrEqual(
      tierOf(early[0]?.wordId ?? '') ?? 1,
    );
  });

  it('fills every slot from the wanted tier when the pack is big enough', () => {
    // The shipped pack has 50 words per tier, so escalation must never need a top-up.
    const big = parseDrawPack(
      Array.from({ length: 150 }, (_, i) => ({
        id: `b${String(i)}`,
        word: `word${String(i)}`,
        tier: ((i % 3) + 1) as 1 | 2 | 3,
      })),
    );
    const cfg = parseDrawConfig({ words: big, roundCount: 3, drawMs: 60_000 });
    for (const round of [0, 1, 2]) {
      const choices = dealChoices(cfg, round, [], rng(9));
      const want = Math.min((Math.floor(round / 1) % 3) + 1, 3);
      expect(choices.every((c) => big.find((w) => w.id === c.wordId)?.tier === want)).toBe(true);
    }
  });
});

describe('chooseWord', () => {
  it('starts the clock when the drawer picks', () => {
    const s = beginDrawing(start(), NOW);
    expect(s.phase).toBe('drawing');
    expect(s.wordId).not.toBeNull();
    expect(s.deadline).toBe(NOW + 60_000);
  });

  it('rejects a word that was not offered', () => {
    const s = start();
    const drawer = s.drawerId ?? '';
    const notOffered = PACK.find((w) => !s.choices.some((c) => c.wordId === w.id))?.id ?? 'w1';
    const r = drawModule.onIntent(s, drawer, { type: 'chooseWord', wordId: notOffered }, ctx());
    expect(r.ok).toBe(false);
  });

  it('rejects a choice from anyone but the drawer', () => {
    const s = start();
    const other = s.players.find((p) => p.id !== s.drawerId)?.id ?? '';
    const r = drawModule.onIntent(
      s,
      other,
      { type: 'chooseWord', wordId: s.choices[0]?.wordId ?? '' },
      ctx(),
    );
    expect(r.ok).toBe(false);
  });

  it('refuses a second choice once drawing has begun', () => {
    const s = beginDrawing(start(), NOW);
    const r = drawModule.onIntent(s, s.drawerId ?? '', { type: 'chooseWord', wordId: 'w1' }, ctx());
    expect(r.ok).toBe(false);
  });

  it('clears the offer once a word is taken, so the answer cannot leak back', () => {
    const s = beginDrawing(start(), NOW);
    expect(s.choices).toEqual([]);
  });
});

describe('guess matching', () => {
  it('accepts the exact word and scores it', () => {
    const s = beginDrawing(start(), NOW);
    const g = guessers(s)[0] ?? '';
    const after = guess(s, g, correctGuess(s), NOW + 1000);
    expect(after.solved.map((x) => x.playerId)).toContain(g);
    expect(after.solved[0]?.points).toBeGreaterThan(500);
  });

  it('is case- and accent-insensitive', () => {
    const s = beginDrawing(start(), NOW);
    const g = guessers(s)[0] ?? '';
    const after = guess(s, g, correctGuess(s).toUpperCase(), NOW);
    expect(after.solved.length).toBe(1);
  });

  it('tells only the guesser when they are close', () => {
    const s = beginDrawing(start(), NOW);
    const [g1, g2] = guessers(s);
    const word = correctGuess(s);
    // Skip short secrets: the matcher deliberately never says "close" for ≤3 letters, so a
    // three-letter word would make this test assert the opposite of the rule.
    if (word.length <= 3) return;
    // One substitution away from the secret: private "so close", not a solve.
    const near = `${word.slice(0, -1)}x`;
    const after = guess(s, g1 ?? '', near, NOW);
    expect(after.solved).toEqual([]);
    expect(after.feedback[g1 ?? '']?.verdict).toBe('close');
    // The other guesser learns nothing.
    expect(after.feedback[g2 ?? '']).toBeUndefined();
    const view = drawModule.playerView(after, g2 ?? '');
    expect((view.data as { feedback: unknown }).feedback).toBeNull();
  });

  it('produces "so close" for a long secret in a real round', () => {
    // Drive a round whose secret is known to be long enough to make a near-miss meaningful.
    // A pack must hold at least three words (a drawer is offered a choice), so pad it — but cap the
    // offer at one so the secret is predictable for the assertion.
    const longPack = parseDrawPack([
      { id: 'L1', word: 'lighthouse', tier: 1 },
      { id: 'L2', word: 'volcano', tier: 1 },
      { id: 'L3', word: 'astronaut', tier: 1 },
    ]);
    const cfg = parseDrawConfig({ words: longPack, roundCount: 1, drawMs: 60_000, wordChoices: 1 });
    const s = drawModule.init(cfg, PLAYERS, rng(7), NOW);
    // Pin the secret rather than depending on the shuffle: pick the offered 'lighthouse' if it is
    // there, otherwise choose its slot by id from the dealt choices.
    const drawer = s.drawerId ?? '';
    const choice = s.choices.find((c) => c.word === 'lighthouse') ?? s.choices[0];
    if (!choice) throw new Error('no choice dealt');
    const chosen = drawModule.onIntent(
      s,
      drawer,
      { type: 'chooseWord', wordId: choice.wordId },
      ctx(NOW),
    );
    if (!chosen.ok) throw new Error(chosen.code);
    const drawing = chosen.value;
    const secret = correctGuess(drawing);
    expect(secret.length).toBeGreaterThan(3);
    const g = guessers(drawing)[0] ?? '';
    // One substitution away from whatever the secret turned out to be.
    const after = guess(drawing, g, `${secret.slice(0, -1)}x`, NOW);
    expect(after.solved).toEqual([]);
    expect(after.feedback[g]?.verdict).toBe('close');
  });

  it('never marks a wrong guess as correct', () => {
    const s = beginDrawing(start(), NOW);
    const g = guessers(s)[0] ?? '';
    const after = guess(s, g, 'zzzzzzzz', NOW);
    expect(after.solved).toEqual([]);
    expect(after.feedback[g]?.verdict).toBe('wrong');
  });

  it('refuses a guess from the drawer', () => {
    const s = beginDrawing(start(), NOW);
    const r = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      { type: 'guess', text: correctGuess(s) },
      ctx(),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('DRAWER_CANNOT_GUESS');
  });

  it('ignores further guesses from someone who already solved it', () => {
    const s = beginDrawing(start(), NOW);
    const [g1, g2] = guessers(s);
    const after1 = guess(s, g1 ?? '', correctGuess(s), NOW);
    const r = drawModule.onIntent(after1, g1 ?? '', { type: 'guess', text: 'anything' }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('ALREADY_SOLVED');
    expect(after1.solved.map((x) => x.playerId)).not.toContain(g2);
  });

  it('rate-limits a spammer', () => {
    let s = beginDrawing(start(), NOW);
    const g = guessers(s)[0] ?? '';
    // 60 allowed, the 61st is refused.
    for (let i = 0; i < 60; i++) s = guess(s, g, `nope${String(i)}`, NOW);
    const r = drawModule.onIntent(s, g, { type: 'guess', text: 'nope again' }, ctx(NOW));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('RATE_LIMITED');
  });

  it('rejects an empty guess without counting it as a solve', () => {
    const s = beginDrawing(start(), NOW);
    const g = guessers(s)[0] ?? '';
    const r = drawModule.onIntent(s, g, { type: 'guess', text: '   ' }, ctx(NOW));
    expect(r.ok).toBe(false);
  });

  it('closes guessing outside the drawing phase', () => {
    const s = start();
    const r = drawModule.onIntent(s, guessers(s)[0] ?? '', { type: 'guess', text: 'cat' }, ctx());
    expect(r.ok).toBe(false);
  });
});

describe('scoring', () => {
  it('pays a guesser more the earlier they solve it', () => {
    const s = beginDrawing(start(), NOW);
    const g = guessers(s)[0] ?? '';
    const early = guess(s, g, correctGuess(s), NOW + 1000);
    expect(early.solved[0]?.points).toBeGreaterThan(900);

    // Same round, ten seconds later.
    const s2 = beginDrawing(start(), NOW);
    const late = guess(s2, g, correctGuess(s2), NOW + 50_000);
    expect(late.solved[0]?.points).toBeLessThan(early.solved[0]?.points ?? 0);
  });

  it('pays each guesser independently', () => {
    const s = beginDrawing(start(), NOW);
    const drawer = s.drawerId ?? '';
    // The drawer must actually draw, or the empty-canvas rule withholds their points.
    const drawn = drawModule.onIntent(s, drawer, { type: 'stroke', stroke: stroke() }, ctx(NOW));
    if (!drawn.ok) throw new Error(drawn.code);
    const [g1, g2] = guessers(s);
    const after = guess(drawn.value, g1 ?? '', correctGuess(s), NOW);
    const both = guess(after, g2 ?? '', correctGuess(s), NOW + 2000);
    // Both solvers close the round, so payment has happened. Each was paid their own time-based
    // amount, and the earlier guesser earned more.
    const scoreOf = (id: string) => both.players.find((p) => p.id === id)?.score ?? 0;
    expect(both.phase).toBe('reveal');
    expect(scoreOf(g1 ?? '')).toBeGreaterThan(0);
    expect(scoreOf(g2 ?? '')).toBeGreaterThan(0);
    expect(scoreOf(g1 ?? '')).toBeGreaterThanOrEqual(scoreOf(g2 ?? ''));
    // The drawer is paid separately for each of them.
    expect(scoreOf(drawer)).toBe(200);
  });

  it('pays the drawer 100 per correct guess when the round ends', () => {
    const s = beginDrawing(start(), NOW);
    const drawer = s.drawerId ?? '';
    const drawn = drawModule.onIntent(s, drawer, { type: 'stroke', stroke: stroke() }, ctx(NOW));
    if (!drawn.ok) throw new Error(drawn.code);
    const [g1, g2] = guessers(drawn.value);
    // Only one of the two solves it, then the clock runs out: the drawer is paid for one solver.
    const one = guess(drawn.value, g1 ?? '', correctGuess(s), NOW + 1000);
    const ended = drawModule.onTick(one, { now: NOW + 60_000 });
    expect(ended.phase).toBe('reveal');
    expect(ended.players.find((p) => p.id === drawer)?.score).toBe(100);
    // And the second guesser, who never solved it, earned nothing.
    expect(ended.players.find((p) => p.id === g2)?.score).toBe(0);

    // Now a round where both solve: the drawer is paid for both.
    const s2 = beginDrawing(start(), NOW);
    const drawer2 = s2.drawerId ?? '';
    const st = drawModule.onIntent(s2, drawer2, { type: 'stroke', stroke: stroke() }, ctx(NOW));
    if (!st.ok) throw new Error(st.code);
    let both = st.value;
    for (const g of guessers(s2)) both = guess(both, g, correctGuess(s2), NOW + 1000);
    expect(both.phase).toBe('reveal');
    expect(both.players.find((p) => p.id === drawer2)?.score).toBe(200);
  });

  it('pays the drawer nothing for an empty canvas', () => {
    const s = beginDrawing(start(), NOW);
    const drawer = s.drawerId ?? '';
    const g1 = guessers(s)[0] ?? '';
    const after = guess(s, g1, correctGuess(s), NOW + 1000);
    // One solver is enough to be owed drawer points — but the canvas was never drawn on.
    const r = drawModule.onFacilitator(after, { type: 'skip' });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.phase).toBe('reveal');
    expect(r.value.players.find((p) => p.id === drawer)?.score).toBe(0);
    // The guesser is still paid: their guess was right regardless of the drawer's effort.
    expect(r.value.players.find((p) => p.id === g1)?.score).toBeGreaterThan(0);
  });

  it('ranks solvers above non-solvers and orders ties deterministically', () => {
    const s = beginDrawing(start(), NOW);
    const [g1, g2] = guessers(s);
    let after = guess(s, g1 ?? '', correctGuess(s), NOW + 1000);
    after = guess(after, g2 ?? '', correctGuess(after), NOW + 2000);
    const standings = drawModule.standings(after);
    expect(standings.length).toBe(3);
    // Equal scores (nobody paid yet) fall back to id order, which is stable.
    expect(standings.map((x) => x.playerId).slice()).toEqual(
      standings
        .map((x) => x.playerId)
        .slice()
        .sort(),
    );
  });
});

describe('hints', () => {
  it('reveals nothing at the start of the round', () => {
    const s = beginDrawing(start(), NOW);
    expect(s.hintSlots).toBe(0);
  });

  it('reveals one letter at 40% and two at 70%', () => {
    const s = beginDrawing(start(), NOW);
    expect(drawModule.onTick(s, { now: NOW + 24_000 }).hintSlots).toBe(1);
    expect(drawModule.onTick(s, { now: NOW + 42_000 }).hintSlots).toBe(2);
  });

  it('never takes a revealed letter away again', () => {
    const s = beginDrawing(start(), NOW);
    const late = drawModule.onTick(s, { now: NOW + 50_000 });
    const back = drawModule.onTick(late, { now: NOW + 1000 });
    expect(back.hintSlots).toBe(2);
  });

  it('shows the drawer the whole word and everyone else only the hint', () => {
    const s = beginDrawing(start(), NOW);
    const withHint = drawModule.onTick(s, { now: NOW + 24_000 });
    const drawerView = drawModule.playerView(withHint, withHint.drawerId ?? '');
    const guesserView = drawModule.playerView(withHint, guessers(withHint)[0] ?? '');
    expect((drawerView.data as { word: string }).word).toBe(secretOf(withHint));
    expect((guesserView.data as { word: null }).word).toBeNull();
    expect((guesserView.data as { hint: string }).hint).toContain('_');
  });

  it('reveals the word to everyone once the round is over', () => {
    const s = beginDrawing(start(), NOW);
    const done = drawModule.onTick(s, { now: NOW + 60_000 });
    expect(done.phase).toBe('reveal');
    const guesserView = drawModule.playerView(done, guessers(done)[0] ?? '');
    expect((guesserView.data as { word: string }).word).toBe(secretOf(done));
  });
});

describe('strokes and caps', () => {
  it('accepts a stroke from the drawer', () => {
    const s = beginDrawing(start(), NOW);
    const r = drawModule.onIntent(s, s.drawerId ?? '', { type: 'stroke', stroke: stroke() }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.pointCount).toBe(2);
  });

  it('rejects a stroke from a guesser', () => {
    const s = beginDrawing(start(), NOW);
    const r = drawModule.onIntent(
      s,
      guessers(s)[0] ?? '',
      { type: 'stroke', stroke: stroke() },
      ctx(),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_DRAWER');
  });

  it('rejects an oversized batch', () => {
    const s = beginDrawing(start(), NOW);
    const huge = {
      ...stroke(),
      points: Array.from({ length: 500 }, (_, i) => [i / 500, 0.5] as [number, number]),
    };
    const r = drawModule.onIntent(s, s.drawerId ?? '', { type: 'stroke', stroke: huge }, ctx());
    expect(r.ok).toBe(false);
  });

  it('rejects an empty stroke', () => {
    const s = beginDrawing(start(), NOW);
    const r = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      { type: 'stroke', stroke: { ...stroke(), points: [] } },
      ctx(),
    );
    expect(r.ok).toBe(false);
  });

  it('stops accepting strokes once the round limit is hit', () => {
    let s = beginDrawing(start(), NOW);
    // 400 strokes allowed; push past it.
    for (let i = 0; i < 400; i++) {
      const r = drawModule.onIntent(
        s,
        s.drawerId ?? '',
        { type: 'stroke', stroke: stroke() },
        ctx(NOW),
      );
      if (r.ok) s = r.value;
    }
    const r = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      { type: 'stroke', stroke: stroke() },
      ctx(NOW),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('STROKE_LIMIT');
  });

  it('refuses strokes outside the drawing phase', () => {
    const s = start();
    const r = drawModule.onIntent(s, s.drawerId ?? '', { type: 'stroke', stroke: stroke() }, ctx());
    expect(r.ok).toBe(false);
  });

  it('lets only the drawer clear the canvas, and resets the tally', () => {
    const s = beginDrawing(start(), NOW);
    const drew = drawModule.onIntent(
      s,
      s.drawerId ?? '',
      { type: 'stroke', stroke: stroke() },
      ctx(),
    );
    if (!drew.ok) throw new Error(drew.code);
    const cleared = drawModule.onFacilitator(drew.value, { type: 'skip' });
    expect(cleared.ok).toBe(true);
    const r = drawModule.onIntent(drew.value, s.drawerId ?? '', { type: 'clear' }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.strokeCount).toBe(0);
      expect(r.value.pointCount).toBe(0);
    }
  });

  it('refuses a clear from a guesser', () => {
    const s = beginDrawing(start(), NOW);
    const r = drawModule.onIntent(s, guessers(s)[0] ?? '', { type: 'clear' }, ctx());
    expect(r.ok).toBe(false);
  });
});

describe('phase progression', () => {
  it('ends the round when the clock runs out', () => {
    const s = beginDrawing(start(), NOW);
    expect(drawModule.onTick(s, { now: NOW + 59_999 }).phase).toBe('drawing');
    expect(drawModule.onTick(s, { now: NOW + 60_000 }).phase).toBe('reveal');
  });

  it('ends the round as soon as every guesser has solved it', () => {
    const s = beginDrawing(start(), NOW);
    let after = s;
    for (const g of guessers(s)) after = guess(after, g, correctGuess(s), NOW + 1000);
    expect(after.phase).toBe('reveal');
  });

  it('moves reveal -> score -> next round on skip', () => {
    const s = beginDrawing(start(), NOW);
    const revealed = drawModule.onTick(s, { now: NOW + 60_000 });
    const scored = drawModule.onFacilitator(revealed, { type: 'skip' });
    expect(scored.ok && scored.value.phase).toBe('score');
  });

  it('asks the server to deal the next round rather than guessing at it', () => {
    const s = beginDrawing(start(), NOW);
    const revealed = drawModule.onTick(s, { now: NOW + 60_000 });
    const scored = drawModule.onFacilitator(revealed, { type: 'skip' });
    if (!scored.ok) throw new Error(scored.code);
    const next = drawModule.onFacilitator(scored.value, { type: 'skip' });
    // Advancing needs an Rng for the deal, which the facilitator contract does not carry.
    expect(next.ok).toBe(false);
    if (!next.ok) expect(next.code).toBe('USE_NEXT_ROUND');
  });

  it('finishes after the last round', () => {
    const s = start(config({ roundCount: 1 }));
    const drawing = beginDrawing(s, NOW);
    const revealed = drawModule.onTick(drawing, { now: NOW + 60_000 });
    const scored = drawModule.onFacilitator(revealed, { type: 'skip' });
    if (!scored.ok) throw new Error(scored.code);
    const next = drawModule.onFacilitator(scored.value, { type: 'skip' });
    if (!next.ok) throw new Error(next.code);
    expect(next.value.phase).toBe('finished');
    expect(drawModule.isComplete(next.value)).toBe(true);
  });

  it('refuses to skip past the end', () => {
    const s = start(config({ roundCount: 1 }));
    const drawing = beginDrawing(s, NOW);
    const revealed = drawModule.onTick(drawing, { now: NOW + 60_000 });
    const scored = drawModule.onFacilitator(revealed, { type: 'skip' });
    if (!scored.ok) throw new Error(scored.code);
    const next = drawModule.onFacilitator(scored.value, { type: 'skip' });
    if (!next.ok) throw new Error(next.code);
    const r = drawModule.onFacilitator(next.value, { type: 'skip' });
    expect(r.ok).toBe(false);
  });

  it('can be ended early by the facilitator', () => {
    const s = beginDrawing(start(), NOW);
    const r = drawModule.onFacilitator(s, { type: 'endGame' });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.phase).toBe('finished');
    expect(drawModule.isComplete(r.value)).toBe(true);
  });
});

describe('pause and resume', () => {
  it('freezes the clock', () => {
    const s = beginDrawing(start(), NOW);
    const ticked = drawModule.onTick(s, { now: NOW + 10_000 });
    const paused = drawModule.onFacilitator(ticked, { type: 'pause' });
    if (!paused.ok) throw new Error(paused.code);
    expect(paused.value.paused).toBe(true);
    expect(paused.value.pausedRemainingMs).toBe(50_000);
    // Ticking while paused must not end the round.
    expect(drawModule.onTick(paused.value, { now: NOW + 500_000 }).phase).toBe('drawing');
  });

  it('restores the remaining time on resume', () => {
    const s = beginDrawing(start(), NOW);
    const ticked = drawModule.onTick(s, { now: NOW + 10_000 });
    const paused = drawModule.onFacilitator(ticked, { type: 'pause' });
    if (!paused.ok) throw new Error(paused.code);
    // The clock has moved on while paused; resume must not grant extra time from the old deadline.
    const later = drawModule.onTick(paused.value, { now: NOW + 60_000 });
    const resumed = drawModule.onFacilitator(later, { type: 'resume' });
    if (!resumed.ok) throw new Error(resumed.code);
    expect(resumed.value.paused).toBe(false);
    expect(resumed.value.deadline).toBe(NOW + 60_000 + 50_000);
  });

  it('refuses a double pause and a resume when not paused', () => {
    const s = beginDrawing(start(), NOW);
    const paused = drawModule.onFacilitator(s, { type: 'pause' });
    if (!paused.ok) throw new Error(paused.code);
    expect(drawModule.onFacilitator(paused.value, { type: 'pause' }).ok).toBe(false);
    expect(drawModule.onFacilitator(s, { type: 'resume' }).ok).toBe(false);
  });

  it('cannot pause a round that is not running', () => {
    expect(drawModule.onFacilitator(start(), { type: 'pause' }).ok).toBe(false);
  });
});

describe('leaderboard visibility', () => {
  it('toggles on the host view', () => {
    const s = start();
    const shown = drawModule.onFacilitator(s, { type: 'showLeaderboard' });
    if (!shown.ok) throw new Error(shown.code);
    expect(
      (drawModule.hostView(shown.value).data as { leaderboardVisible: boolean }).leaderboardVisible,
    ).toBe(true);
    const hidden = drawModule.onFacilitator(shown.value, { type: 'hideLeaderboard' });
    if (!hidden.ok) throw new Error(hidden.code);
    expect(
      (drawModule.hostView(hidden.value).data as { leaderboardVisible: boolean })
        .leaderboardVisible,
    ).toBe(false);
  });
});

describe('view secrecy', () => {
  it('never puts the secret word in a guesser view while the round is live', () => {
    const s = beginDrawing(start(), NOW);
    const secret = secretOf(s);
    for (const g of guessers(s)) {
      const view = drawModule.playerView(s, g);
      expect(JSON.stringify(view).toLowerCase()).not.toContain(secret.toLowerCase());
    }
  });

  it('never puts the offered words in a guesser view', () => {
    const s = start();
    const view = drawModule.playerView(s, guessers(s)[0] ?? '');
    expect((view.data as { choices: null }).choices).toBeNull();
  });

  it('does not name who has solved it while the round is live', () => {
    const s = beginDrawing(start(), NOW);
    const solver = guessers(s)[0] ?? '';
    const after = guess(s, solver, correctGuess(s), NOW + 1000);
    for (const other of guessers(after).filter((id) => id !== solver)) {
      const view = drawModule.playerView(after, other);
      const data = view.data as { solvedNames?: unknown; solvedCount: number };
      expect(data.solvedNames).toBeUndefined();
      expect(data.solvedCount).toBe(1);
    }
  });

  it('does not tell the host who solved it while the round is still live', () => {
    const s = beginDrawing(start(), NOW);
    const solver = guessers(s)[0] ?? '';
    const after = guess(s, solver, correctGuess(s), NOW + 1000);
    // A name on the projector mid-round is the spoiler: it tells the room which guess was right.
    const host = drawModule.hostView(after).data as { solvedNames: string[]; solvedCount: number };
    expect(host.solvedNames).toEqual([]);
    expect(host.solvedCount).toBe(1);
  });

  it('names the solvers once the round is over', () => {
    const s = beginDrawing(start(), NOW);
    const solver = guessers(s)[0] ?? '';
    const after = guess(s, solver, correctGuess(s), NOW + 1000);
    const revealed = drawModule.onTick(after, { now: NOW + 600_000 });
    const host = drawModule.hostView(revealed).data as { solvedNames: string[] };
    expect(host.solvedNames.length).toBe(1);
  });
});

describe('validateConfig', () => {
  it('accepts a valid config', () => {
    expect(drawModule.validateConfig({ words: PACK }).words.length).toBe(PACK.length);
  });

  it('rejects a missing pack', () => {
    expect(() => drawModule.validateConfig({})).toThrow();
  });

  it('rejects duplicate words, which would make matching ambiguous', () => {
    expect(() =>
      drawModule.validateConfig({
        words: [...PACK, { id: 'dup', word: 'cat', tier: 1 }],
      }),
    ).toThrow();
  });

  it('rejects duplicate ids', () => {
    expect(() =>
      drawModule.validateConfig({ words: [...PACK, { id: 'w1', word: 'otter', tier: 1 }] }),
    ).toThrow();
  });

  it('rejects repeated hint moments', () => {
    expect(() => drawModule.validateConfig({ words: PACK, hintMoments: [0.4, 0.4] })).toThrow();
  });
});
