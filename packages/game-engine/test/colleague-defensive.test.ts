import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import {
  COLLEAGUE_LIMITS,
  colleagueModule,
  GENERIC_NAMES,
  normalizeFact,
  parseColleagueConfig,
  parseSubmission,
  pointsForFact,
  buildOptions,
  selectSubjects,
  shuffle,
  type ColleagueConfig,
  type ColleagueEntry,
  type ColleagueState,
} from '../src/colleague/index.js';

/**
 * Defensive paths for Guess the Colleague (P8).
 *
 * These are the cases the happy-path suite does not reach: malformed submissions from the public
 * form, facilitator commands out of phase, and the small-roster padding corners. They exist because
 * this game's content arrives from an unauthenticated link, so "what does it do with bad input" is a
 * first-class question rather than an afterthought.
 */

const NOW = 1_000_000;

function entry(
  id: string,
  name: string,
  facts: string[],
  extra: Partial<ColleagueEntry> = {},
): ColleagueEntry {
  return {
    id,
    name,
    facts,
    photoConsent: false,
    photoKey: null,
    excluded: false,
    ...extra,
  };
}

const FOUR: ColleagueEntry[] = [
  entry('c1', 'Priya', ['a1', 'a2']),
  entry('c2', 'Marco', ['b1', 'b2']),
  entry('c3', 'Aisha', ['c1', 'c2']),
  entry('c4', 'Tomas', ['d1', 'd2']),
];

function config(overrides: Partial<ColleagueConfig> = {}): ColleagueConfig {
  return {
    roundCount: 1,
    revealMs: 20_000,
    answerMs: 15_000,
    showPhotos: true,
    basePoints: 1_000,
    floorPoints: 200,
    entries: FOUR,
    ...overrides,
  };
}

const PLAYERS = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
];

const ctx = (effectiveTs = NOW) => ({ serverTs: effectiveTs, effectiveTs, rttMs: 20 });

function start(cfg = config()): ColleagueState {
  return colleagueModule.init(cfg, PLAYERS, createRng(7), NOW);
}

/** Fast-forwards to the answer phase. */
function toAnswering(state: ColleagueState): ColleagueState {
  let s = state;
  for (let i = 0; i < 20 && s.phase !== 'answer'; i++) {
    s = colleagueModule.onTick(s, { now: s.deadline ?? NOW });
  }
  if (s.phase !== 'answer') throw new Error('stuck');
  return s;
}

/** Answers with everyone, so the round closes. */
function answerAll(state: ColleagueState, correct: boolean): ColleagueState {
  let s = state;
  for (const p of s.players) {
    const option = correct ? s.answerIndex : (s.answerIndex + 1) % s.options.length;
    const r = colleagueModule.onIntent(s, p.id, { type: 'answer', optionIndex: option }, ctx());
    if (r.ok) s = r.value;
  }
  return s;
}

/* ------------------------------------------------------------------ config */

describe('parseColleagueConfig', () => {
  it('fills in defaults', () => {
    const parsed = parseColleagueConfig({ entries: FOUR });
    expect(parsed.roundCount).toBe(8);
    expect(parsed.revealMs).toBe(20_000);
    expect(parsed.showPhotos).toBe(true);
  });

  it('defaults consent to false, so a missing checkbox withholds the photo', () => {
    const parsed = parseColleagueConfig({
      entries: [{ id: 'a', name: 'Priya', facts: ['x'] }],
    });
    expect(parsed.entries[0]?.photoConsent).toBe(false);
    expect(parsed.entries[0]?.photoKey).toBeNull();
  });

  it('rejects a non-object', () => {
    expect(() => parseColleagueConfig(null)).toThrow();
    expect(() => parseColleagueConfig('nope')).toThrow();
  });

  it('rejects a name that is only whitespace', () => {
    expect(() =>
      parseColleagueConfig({ entries: [{ id: 'a', name: '   ', facts: ['x'] }] }),
    ).toThrow();
  });

  it('rejects a name that is too long', () => {
    expect(() =>
      parseColleagueConfig({
        entries: [{ id: 'a', name: 'n'.repeat(COLLEAGUE_LIMITS.nameMaxLength + 1), facts: ['x'] }],
      }),
    ).toThrow();
  });

  it('rejects a negative round count', () => {
    expect(() => parseColleagueConfig({ entries: FOUR, roundCount: -1 })).toThrow();
  });
});

describe('parseSubmission', () => {
  it('accepts a well-formed submission', () => {
    const result = parseSubmission({ name: 'Ada', facts: ['Plays chess', 'Runs marathons'] });
    expect(result.name).toBe('Ada');
    expect(result.facts).toEqual(['Plays chess', 'Runs marathons']);
  });

  it('collapses runs of whitespace in facts', () => {
    expect(normalizeFact('  Plays   chess  ')).toBe('Plays chess');
    expect(normalizeFact('line\nbreak')).toBe('line break');
  });

  it('rejects a missing name', () => {
    expect(() => parseSubmission({ facts: ['x'] })).toThrow(/first name/iu);
  });

  it('rejects an empty fact list', () => {
    expect(() => parseSubmission({ name: 'Ada', facts: [] })).toThrow(/fun fact/iu);
  });

  it('rejects more than three facts', () => {
    expect(() => parseSubmission({ name: 'Ada', facts: ['a', 'b', 'c', 'd'] })).toThrow(
      /At most 3/u,
    );
  });

  it('rejects a fact over 100 characters', () => {
    expect(() => parseSubmission({ name: 'Ada', facts: ['x'.repeat(101)] })).toThrow();
  });

  it('rejects facts that are entirely whitespace after normalizing', () => {
    expect(() => parseSubmission({ name: 'Ada', facts: ['   ', '\t'] })).toThrow(/fun fact/iu);
  });

  it('rejects a non-string fact', () => {
    expect(() => parseSubmission({ name: 'Ada', facts: [42] })).toThrow();
  });
});

/* ------------------------------------------------------------------ points */

describe('pointsForFact', () => {
  const settings = { basePoints: 1_000, floorPoints: 200 };

  it('pays the base on the first fact and the floor on the last', () => {
    expect(pointsForFact(1, settings, 3)).toBe(1_000);
    expect(pointsForFact(3, settings, 3)).toBe(200);
  });

  it('pays the base when there is only one fact', () => {
    expect(pointsForFact(1, settings, 1)).toBe(1_000);
  });

  it('clamps a fact index below one', () => {
    expect(pointsForFact(0, settings, 3)).toBe(1_000);
    expect(pointsForFact(-5, settings, 3)).toBe(1_000);
  });

  it('clamps a fact index beyond the maximum', () => {
    expect(pointsForFact(99, settings, 3)).toBe(200);
  });

  it('never rises as more facts are shown', () => {
    const series = [1, 2, 3, 4, 5].map((n) => pointsForFact(n, settings, 5));
    for (let i = 1; i < series.length; i++) {
      expect(series[i] ?? 0).toBeLessThanOrEqual(series[i - 1] ?? 0);
    }
  });
});

/* ------------------------------------------------------------------ options */

describe('buildOptions', () => {
  it('marks a fully populated event as not padded', () => {
    const built = buildOptions(FOUR[0]!, FOUR, createRng(1));
    expect(built.padded).toBe(false);
    expect(built.names.length).toBe(4);
  });

  it('marks a short event as padded', () => {
    const two = [FOUR[0]!, FOUR[1]!];
    const built = buildOptions(FOUR[0]!, two, createRng(1));
    expect(built.padded).toBe(true);
    expect(built.names.length).toBe(4);
  });

  it('never pads with a name that is already on the board', () => {
    // A colleague literally named one of the generic pool entries.
    const tricky = [entry('x', GENERIC_NAMES[0]!, ['f']), entry('y', 'Marco', ['g'])];
    for (let seed = 1; seed <= 30; seed++) {
      const built = buildOptions(tricky[0]!, tricky, createRng(seed));
      expect(new Set(built.names.map((n) => n.toLowerCase())).size).toBe(4);
    }
  });

  it('produces four distinct options from a single colleague', () => {
    const one = [FOUR[0]!];
    const built = buildOptions(FOUR[0]!, one, createRng(3));
    expect(built.names.length).toBe(4);
    expect(new Set(built.names).size).toBe(4);
    expect(built.names[built.answerIndex]).toBe('Priya');
  });

  it('places the answer at different indices across seeds', () => {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      seen.add(buildOptions(FOUR[0]!, FOUR, createRng(seed)).answerIndex);
    }
    // The answer should not always sit in the same slot, or the board is guessable.
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('selectSubjects', () => {
  it('returns nothing when the count is zero', () => {
    expect(selectSubjects(FOUR, 0, createRng(1))).toEqual([]);
  });

  it('returns nothing when every entry is excluded', () => {
    const all = FOUR.map((e) => ({ ...e, excluded: true }));
    expect(selectSubjects(all, 4, createRng(1))).toEqual([]);
  });

  it('drops the photo key of an entry without consent', () => {
    const entries = [entry('a', 'Priya', ['x'], { photoConsent: false, photoKey: 'secret' })];
    const picked = selectSubjects(entries, 1, createRng(1));
    expect(picked[0]?.photoKey).toBeNull();
  });

  it('is deterministic for the same seed', () => {
    const a = selectSubjects(FOUR, 3, createRng(9)).map((e) => e.id);
    const b = selectSubjects(FOUR, 3, createRng(9)).map((e) => e.id);
    expect(a).toEqual(b);
  });
});

describe('shuffle', () => {
  it('returns a permutation without mutating the input', () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffle(createRng(4), input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
    expect([...out].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5]);
  });

  it('handles empty and single-element inputs', () => {
    expect(shuffle(createRng(1), [])).toEqual([]);
    expect(shuffle(createRng(1), ['a'])).toEqual(['a']);
  });
});

/* ------------------------------------------------------------------ facilitator */

describe('facilitator edge cases', () => {
  it('rejects start once the game is under way', () => {
    const r = colleagueModule.onFacilitator(start(), { type: 'start' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('rejects nextRound outside the result phase', () => {
    const r = colleagueModule.onFacilitator(start(), { type: 'nextRound' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('rejects a double pause', () => {
    const paused = colleagueModule.onFacilitator(start(), { type: 'pause' });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    const again = colleagueModule.onFacilitator(paused.value, { type: 'pause' });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('WRONG_PHASE');
  });

  it('rejects a resume when not paused', () => {
    const r = colleagueModule.onFacilitator(start(), { type: 'resume' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('rejects an unknown facilitator command', () => {
    const r = colleagueModule.onFacilitator(start(), { type: 'teleport' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_PAYLOAD');
  });

  it('finishes from the last result rather than asking for another round', () => {
    // A one-round game: skipping the result means the game is over, not that a round is pending.
    const closed = answerAll(toAnswering(start()), true);
    expect(closed.phase).toBe('result');
    const r = colleagueModule.onFacilitator(closed, { type: 'skip' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.phase).toBe('finished');
  });

  it('asks the server for another colleague when rounds remain', () => {
    const closed = answerAll(toAnswering(start(config({ roundCount: 4 }))), true);
    const r = colleagueModule.onFacilitator(closed, { type: 'skip' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('USE_NEXT_ROUND');
  });

  it('skips from score to finished', () => {
    const r = colleagueModule.onFacilitator({ ...start(), phase: 'score' }, { type: 'skip' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.phase).toBe('finished');
  });

  it('rejects an unknown override', () => {
    const r = colleagueModule.onFacilitator(start(), {
      type: 'override',
      data: { type: 'meteor' },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_PAYLOAD');
  });

  it('excludes a colleague that is not on the board', () => {
    const s = start(config({ roundCount: 2 }));
    const currentId = s.rounds[s.roundIndex]?.id ?? '';
    const other = s.rounds.find((r) => r.id !== currentId);
    const r = colleagueModule.onFacilitator(s, {
      type: 'override',
      data: { type: 'exclude', optionId: other?.id ?? '' },
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.rounds.some((e) => e.id === other?.id)).toBe(false);
  });

  it('refuses to exclude the colleague currently on the board', () => {
    const s = start(config({ roundCount: 2 }));
    const currentId = s.rounds[s.roundIndex]?.id ?? '';
    const r = colleagueModule.onFacilitator(s, {
      type: 'override',
      data: { type: 'exclude', optionId: currentId },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_ALLOWED');
  });

  it('rejects an exclude with no target', () => {
    const r = colleagueModule.onFacilitator(start(), {
      type: 'override',
      data: { type: 'exclude' },
    });
    expect(r.ok).toBe(false);
  });
});

/* ------------------------------------------------------------------ intents */

describe('intent edge cases', () => {
  it('rejects an unknown intent', () => {
    // A client can send anything; `as never` models a frame the module never expected.
    const r = colleagueModule.onIntent(start(), 'p1', { type: 'dance' } as never, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_PAYLOAD');
  });

  it('rejects a non-integer option index', () => {
    const s = toAnswering(start());
    const r = colleagueModule.onIntent(s, 'p1', { type: 'answer', optionIndex: 1.5 }, ctx());
    expect(r.ok).toBe(false);
  });

  it('rejects a negative option index', () => {
    const s = toAnswering(start());
    const r = colleagueModule.onIntent(s, 'p1', { type: 'answer', optionIndex: -1 }, ctx());
    expect(r.ok).toBe(false);
  });
});

/* ------------------------------------------------------------------ ticks */

describe('tick edge cases', () => {
  it('does not advance before the deadline', () => {
    const s = start();
    const t = colleagueModule.onTick(s, { now: NOW + 1 });
    expect(t.factsShown).toBe(s.factsShown);
  });

  it('does nothing in the result phase', () => {
    const s = answerAll(toAnswering(start()), true);
    const t = colleagueModule.onTick(s, { now: NOW + 999_999 });
    expect(t.phase).toBe('result');
  });

  it('keeps the clock current while paused', () => {
    const paused = colleagueModule.onFacilitator(start(), { type: 'pause' });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    const t = colleagueModule.onTick(paused.value, { now: NOW + 5_000 });
    expect(t.clockMs).toBe(NOW + 5_000);
  });
});

/* ------------------------------------------------------------------ views */

describe('view edge cases', () => {
  it('returns no facts when a round has no subject', () => {
    const empty: ColleagueState = { ...start(), rounds: [], roundIndex: 0 };
    const view = colleagueModule.playerView(empty, 'p1').data as { facts: string[] };
    expect(view.facts).toEqual([]);
    const host = colleagueModule.hostView(empty).data as { facts: string[] };
    expect(host.facts).toEqual([]);
  });

  it('reports an unknown player as having no score', () => {
    const view = colleagueModule.playerView(start(), 'ghost').data as { score: number };
    expect(view.score).toBe(0);
  });
});

describe('standings', () => {
  it('orders players by score', () => {
    let s = toAnswering(start());
    // p1 answers correctly, p2 answers wrongly.
    const r1 = colleagueModule.onIntent(
      s,
      'p1',
      { type: 'answer', optionIndex: s.answerIndex },
      ctx(),
    );
    expect(r1.ok).toBe(true);
    if (r1.ok) s = r1.value;
    const wrong = (s.answerIndex + 1) % s.options.length;
    const r2 = colleagueModule.onIntent(s, 'p2', { type: 'answer', optionIndex: wrong }, ctx());
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    const table = colleagueModule.standings(r2.value);
    expect(table.length).toBe(2);
    expect(table[0]?.playerId).toBe('p1');
    expect(table[0]?.score ?? 0).toBeGreaterThan(table[1]?.score ?? 0);
  });

  it('breaks a score tie in favour of more correct answers', () => {
    const base = start();
    const tied = {
      ...base,
      players: [
        { id: 'a', name: 'A', score: 100, correct: 1 },
        { id: 'b', name: 'B', score: 100, correct: 3 },
      ],
    };
    const table = colleagueModule.standings(tied);
    expect(table[0]?.playerId).toBe('b');
  });
});

describe('rounds with no subject', () => {
  it('finishes rather than throwing when the order is exhausted', () => {
    const exhausted = { ...start(), rounds: [], roundIndex: 0 };
    // `skip` on a result with nothing pending lands on `finished`.
    const r = colleagueModule.onFacilitator({ ...exhausted, phase: 'result' }, { type: 'skip' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.phase).toBe('finished');
  });
});
describe('generic pool exhaustion', () => {
  /**
   * The filler branch exists so a four-option question can never silently become a narrower one. It
   * is reachable when colleagues have taken every generic name *and* the pool is short: here the
   * subject plus three colleagues are all named after generic entries, so the remaining pool cannot
   * fill the slots.
   */
  it('still produces distinct options when the generic pool is used up', () => {
    const named = GENERIC_NAMES.slice(0, 6).map((name, i) =>
      entry(`g${String(i)}`, name, ['fact']),
    );
    const built = buildOptions(named[0]!, named, createRng(2));
    expect(built.names.length).toBe(4);
    expect(new Set(built.names.map((n) => n.toLowerCase())).size).toBe(4);
  });
});
describe('facilitator transitions left uncovered', () => {
  it('moves from the last fact straight to answering on skip', () => {
    // A single-fact subject: skipping the reveal cannot show another fact, so answering starts.
    const one = [entry('a', 'Priya', ['only fact']), entry('b', 'Marco', ['other'])];
    const s = start(config({ entries: one }));
    expect(s.factsShown).toBe(1);
    const r = colleagueModule.onFacilitator(s, { type: 'skip' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.phase).toBe('answer');
  });

  it('rejects skip in a phase with nothing to skip', () => {
    const intro = { ...start(), phase: 'intro' as const };
    const r = colleagueModule.onFacilitator(intro, { type: 'skip' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('asks the server to deal from the result via nextRound', () => {
    const closed = answerAll(toAnswering(start(config({ roundCount: 4 }))), true);
    expect(closed.phase).toBe('result');
    const r = colleagueModule.onFacilitator(closed, { type: 'nextRound' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('USE_NEXT_ROUND');
  });
});
describe('timeouts and start', () => {
  it('closes the round when the answer timer expires', () => {
    const s = toAnswering(start());
    const closed = colleagueModule.onTick(s, { now: (s.deadline ?? NOW) + 1 });
    expect(closed.phase).toBe('result');
  });

  it('returns the clock unchanged when there is no deadline', () => {
    const closed = answerAll(toAnswering(start()), true);
    expect(closed.deadline).toBeNull();
    const ticked = colleagueModule.onTick(closed, { now: NOW + 1_000 });
    expect(ticked.phase).toBe('result');
    expect(ticked.clockMs).toBe(NOW + 1_000);
  });

  it('accepts start from the intro phase', () => {
    const intro = { ...start(), phase: 'intro' as const };
    const r = colleagueModule.onFacilitator(intro, { type: 'start' });
    expect(r.ok).toBe(true);
  });
});
describe('empty and deadline-free states', () => {
  it('finishes immediately when there is nobody to guess', () => {
    // Every entry excluded, so `init` deals no rounds at all.
    const none = FOUR.map((e) => ({ ...e, excluded: true }));
    const s = colleagueModule.init(config({ entries: none }), PLAYERS, createRng(1), NOW);
    expect(s.phase).toBe('finished');
    expect(s.options).toEqual([]);
    expect(colleagueModule.isComplete(s)).toBe(true);
  });

  it('ticks without a deadline without advancing anything', () => {
    const s = { ...start(), deadline: null, phase: 'reveal' as const };
    const t = colleagueModule.onTick(s, { now: NOW + 60_000 });
    expect(t.phase).toBe('reveal');
    expect(t.factsShown).toBe(s.factsShown);
  });
});

describe('deal invariant', () => {
  it('refuses to advance a state whose deal is missing', () => {
    // `dealt` is produced only by `init`, so this cannot happen in practice. The assertion is that the
    // module fails loudly rather than opening a round with an answer index of 0.
    const base = colleagueModule.init(
      { ...config(), roundCount: 2 },
      [{ id: 'p1', name: 'Ada', team: null }],
      createRng(3),
      NOW,
    );
    // Walk the reveal to `answer`, answer, then let the deadline pass: that is the tick that closes
    // the round and moves it to `result`.
    let s = base;
    for (let guard = 0; s.phase !== 'answer'; guard++) {
      if (guard > 20) throw new Error('stuck before answering');
      s = colleagueModule.onTick(s, { now: s.deadline ?? NOW });
    }
    const answered = colleagueModule.onIntent(
      s,
      'p1',
      { type: 'answer', optionIndex: s.answerIndex },
      { serverTs: NOW, effectiveTs: NOW, rttMs: 0 },
    );
    if (!answered.ok) throw new Error('answer rejected');
    s = colleagueModule.onTick(answered.value, { now: (s.deadline ?? NOW) + 1 });
    expect(s.phase).toBe('result');
    const broken = { ...s, dealt: [] } as unknown as ColleagueState;
    expect(() =>
      colleagueModule.onFacilitator(broken, { type: 'override', data: { type: 'nextRound' } }),
    ).toThrow(/deal is missing/u);
  });
});
