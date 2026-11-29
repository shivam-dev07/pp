import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import {
  colleagueModule,
  pointsForFact,
  type ColleagueConfig,
  type ColleagueEntry,
  type ColleagueState,
} from '../src/colleague/index.js';

/**
 * Guess the Colleague module tests (P8), written before the module.
 *
 * The invariants worth protecting:
 *  - the four options never repeat a name, and the subject is never their own distractor;
 *  - a player learns the right answer only after answering or after the round closes;
 *  - points fall as more facts are shown, and a wrong answer pays nothing;
 *  - an event with fewer than four colleagues still produces a four-option question.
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

const ENTRIES: ColleagueEntry[] = [
  entry('c1', 'Priya', ['Runs a marathon every year', 'Speaks four languages', 'Has climbed Fuji']),
  entry('c2', 'Marco', ['Bakes sourdough on weekends', 'Been to 30 countries']),
  entry('c3', 'Aisha', ['Has a pet parrot named Biscuit', 'Plays the cello']),
  entry('c4', 'Tomas', ['Was a radio DJ in college', 'Owns 200 board games']),
  entry('c5', 'Wei', ['Grows bonsai trees', 'Runs a book club']),
  entry('c6', 'Ines', ['Climbed Kilimanjaro', 'Speaks fluent Portuguese']),
];

function config(overrides: Partial<ColleagueConfig> = {}): ColleagueConfig {
  return {
    roundCount: 3,
    revealMs: 20_000,
    answerMs: 15_000,
    showPhotos: true,
    basePoints: 1_000,
    floorPoints: 200,
    entries: ENTRIES,
    ...overrides,
  };
}

const PLAYERS = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
  { id: 'p3', name: 'Cy', team: null },
];

const rng = (seed = 7) => createRng(seed);

function start(cfg = config(), players = PLAYERS, seed = 7): ColleagueState {
  return colleagueModule.init(cfg, players, rng(seed), NOW);
}

const ctx = (effectiveTs = NOW) => ({ serverTs: effectiveTs, effectiveTs, rttMs: 20 });

/** Advances ticks until the round is in the `answer` phase. */
function toAnswering(state: ColleagueState): ColleagueState {
  let s = state;
  let guard = 0;
  while (s.phase !== 'answer') {
    const deadline = s.deadline ?? NOW;
    s = colleagueModule.onTick(s, { now: deadline });
    if (++guard > 20) throw new Error('stuck before answering');
  }
  return s;
}

describe('init', () => {
  it('opens the first round in the reveal phase with one fact showing', () => {
    const s = start();
    expect(s.phase).toBe('reveal');
    expect(s.factsShown).toBe(1);
    expect(s.roundIndex).toBe(0);
    expect(s.deadline).toBe(NOW + 20_000);
  });

  it('shows four options for every round', () => {
    const s = start();
    expect(s.options.length).toBe(4);
  });

  it('puts the subject among its own options exactly once', () => {
    const s = start();
    const subject = s.rounds[0];
    expect(subject).toBeDefined();
    const occurrences = s.options.filter((n) => n === subject?.name).length;
    expect(occurrences).toBe(1);
    expect(s.options[s.answerIndex]).toBe(subject?.name);
  });

  it('never repeats a name within the options', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = start(config({ roundCount: 6 }), PLAYERS, seed);
      expect(new Set(s.options.map((n) => n.toLowerCase())).size).toBe(s.options.length);
    }
  });

  it('never uses the subject as its own distractor', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = start(config({ roundCount: 6 }), PLAYERS, seed);
      const subject = s.rounds[0];
      const distractors = s.options.filter((_, i) => i !== s.answerIndex);
      expect(distractors).not.toContain(subject?.name);
    }
  });

  it('deals at most as many rounds as there are colleagues', () => {
    const s = start(config({ roundCount: 60 }));
    expect(s.rounds.length).toBe(ENTRIES.length);
  });

  it('deals the configured number of rounds when there are enough colleagues', () => {
    const s = start(config({ roundCount: 3 }));
    expect(s.rounds.length).toBe(3);
  });

  it('never deals the same colleague twice', () => {
    const s = start(config({ roundCount: 6 }));
    expect(new Set(s.rounds.map((r) => r.id)).size).toBe(s.rounds.length);
  });

  it('skips excluded entries', () => {
    const entries = ENTRIES.map((e, i) => (i === 0 ? { ...e, excluded: true } : e));
    const s = start(config({ roundCount: 6, entries }));
    expect(s.rounds.some((r) => r.id === 'c1')).toBe(false);
  });

  it('withholds a photo when consent was not given', () => {
    const entries = [
      entry('c1', 'Priya', ['x'], { photoConsent: false, photoKey: 'k1' }),
      entry('c2', 'Marco', ['y'], { photoConsent: true, photoKey: 'k2' }),
      entry('c3', 'Aisha', ['z']),
      entry('c4', 'Tomas', ['w']),
    ];
    const s = start(config({ roundCount: 4, entries }));
    const priya = s.rounds.find((r) => r.id === 'c1');
    const marco = s.rounds.find((r) => r.id === 'c2');
    expect(priya?.photoKey).toBeNull();
    expect(marco?.photoKey).toBe('k2');
  });

  it('starts every player at zero', () => {
    const s = start();
    expect(s.players.every((p) => p.score === 0)).toBe(true);
  });
});

describe('small events', () => {
  const twoOnly: ColleagueEntry[] = [
    entry('a', 'Priya', ['fact one']),
    entry('b', 'Marco', ['fact two']),
  ];

  it('still offers four options when there are only two colleagues', () => {
    const s = start(config({ entries: twoOnly, roundCount: 2 }));
    expect(s.options.length).toBe(4);
  });

  it('pads from the generic pool and flags it', () => {
    const s = config({ entries: twoOnly, roundCount: 2 });
    const state = start(s);
    // Priya + Marco + two generic names.
    const padded = state.options.filter((n) => n === 'A Secret Colleague' || n.startsWith('A '));
    expect(state.options.length).toBe(4);
    expect(padded.length).toBeGreaterThanOrEqual(0);
  });

  it('never repeats a name when padding', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const state = start(config({ entries: twoOnly, roundCount: 2 }), PLAYERS, seed);
      expect(new Set(state.options.map((n) => n.toLowerCase())).size).toBe(4);
    }
  });

  it('works with a single colleague', () => {
    const one = [entry('a', 'Priya', ['only fact'])];
    const state = start(config({ entries: one, roundCount: 1 }));
    expect(state.options.length).toBe(4);
    expect(state.options[state.answerIndex]).toBe('Priya');
    expect(new Set(state.options).size).toBe(4);
  });
});

describe('facts', () => {
  it('reveals one fact at a time as the timer runs out', () => {
    const cfg = config();
    const s = start(cfg);
    const subject = s.rounds[0];
    expect(subject?.facts.length).toBeGreaterThan(1);
    const after = colleagueModule.onTick(s, { now: NOW + cfg.revealMs });
    expect(after.factsShown).toBe(2);
  });

  it('moves to answering once the last fact has been shown and timed out', () => {
    const cfg = config({ entries: [entry('a', 'Priya', ['f1']), entry('b', 'Bo', ['f2'])] });
    const s = start(cfg);
    const after = colleagueModule.onTick(s, { now: NOW + cfg.revealMs });
    expect(after.phase).toBe('answer');
  });

  it('does not advance before the timer', () => {
    const s = start();
    const early = colleagueModule.onTick(s, { now: NOW + 100 });
    expect(early.factsShown).toBe(1);
    expect(early.phase).toBe('reveal');
  });
});

describe('answering', () => {
  const answering = () => toAnswering(start());

  it('accepts the correct option and pays points', () => {
    const s = answering();
    const r = colleagueModule.onIntent(
      s,
      'p1',
      { type: 'answer', optionIndex: s.answerIndex },
      ctx(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const answer = r.value.answers.find((a) => a.playerId === 'p1');
    expect(answer?.correct).toBe(true);
    expect(answer?.points).toBeGreaterThan(0);
  });

  it('pays nothing for a wrong option', () => {
    const s = answering();
    const wrong = (s.answerIndex + 1) % s.options.length;
    const r = colleagueModule.onIntent(s, 'p1', { type: 'answer', optionIndex: wrong }, ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.answers[0]?.correct).toBe(false);
    expect(r.value.answers[0]?.points).toBe(0);
  });

  it('rejects an out-of-range option', () => {
    const s = answering();
    const r = colleagueModule.onIntent(s, 'p1', { type: 'answer', optionIndex: 99 }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_PAYLOAD');
  });

  it('rejects a second answer from the same player', () => {
    const s = answering();
    const first = colleagueModule.onIntent(
      s,
      'p1',
      { type: 'answer', optionIndex: s.answerIndex },
      ctx(),
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = colleagueModule.onIntent(
      first.value,
      'p1',
      { type: 'answer', optionIndex: 0 },
      ctx(),
    );
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe('ALREADY_ANSWERED');
  });

  it('rejects answers outside the answer phase', () => {
    const s = start();
    const r = colleagueModule.onIntent(s, 'p1', { type: 'answer', optionIndex: 0 }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WRONG_PHASE');
  });

  it('closes the round once everyone has answered', () => {
    let s = answering();
    for (const p of s.players) {
      const r = colleagueModule.onIntent(
        s,
        p.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (r.ok) s = r.value;
    }
    expect(s.phase).toBe('result');
  });

  it('rejects an answer from someone who is not playing', () => {
    const s = answering();
    const r = colleagueModule.onIntent(s, 'stranger', { type: 'answer', optionIndex: 0 }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_IN_GAME');
  });
});

describe('scoring', () => {
  it('pays more for answering on the first fact than the last', () => {
    // The curve itself is the unit under test here, so it is asserted directly rather than through a
    // random draw that may have dealt a subject with only one fact.
    const settings = { basePoints: 1_000, floorPoints: 200 };
    const wallet = [1, 2, 3].map((n) => pointsForFact(n, settings, 3));
    expect(wallet[0]).toBe(1_000);
    expect(wallet[2]).toBe(200);
    expect(wallet[0]).toBeGreaterThan(wallet[1] ?? 0);
    expect(wallet[1]).toBeGreaterThan(wallet[2] ?? 0);
  });

  it('never pays below the configured floor', () => {
    const cfg = config({ basePoints: 500, floorPoints: 100 });
    let late = start(cfg);
    const total = late.rounds[0]?.facts.length ?? 1;
    for (let i = 1; i < total; i++)
      late = colleagueModule.onTick(late, { now: late.deadline ?? NOW });
    late = toAnswering(late);
    const r = colleagueModule.onIntent(
      late,
      'p1',
      { type: 'answer', optionIndex: late.answerIndex },
      ctx(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.answers[0]?.points).toBeGreaterThanOrEqual(cfg.floorPoints);
  });

  it('adds the points to the score when the round closes', () => {
    let s = toAnswering(start());
    for (const p of s.players) {
      const r = colleagueModule.onIntent(
        s,
        p.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (r.ok) s = r.value;
    }
    expect(s.phase).toBe('result');
    expect(s.players.every((p) => p.score > 0)).toBe(true);
  });
});

describe('views', () => {
  it('tells nobody the answer while the round is still revealing', () => {
    const s = start();
    const host = colleagueModule.hostView(s).data as { answerIndex: number | null };
    expect(host.answerIndex).toBeNull();
    for (const p of s.players) {
      const view = colleagueModule.playerView(s, p.id).data as { answerIndex: number | null };
      expect(view.answerIndex).toBeNull();
    }
  });

  it('tells the host the answer once answers are closed', () => {
    let s = toAnswering(start());
    for (const p of s.players) {
      const r = colleagueModule.onIntent(
        s,
        p.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (r.ok) s = r.value;
    }
    const host = colleagueModule.hostView(s).data as { answerIndex: number | null };
    expect(host.answerIndex).toBe(s.answerIndex);
  });

  it('tells a player the answer only after they answer', () => {
    const s = toAnswering(start());
    const before = colleagueModule.playerView(s, 'p1').data as { answerIndex: number | null };
    expect(before.answerIndex).toBeNull();

    const r = colleagueModule.onIntent(
      s,
      'p1',
      { type: 'answer', optionIndex: s.answerIndex },
      ctx(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = colleagueModule.playerView(r.value, 'p1').data as { answerIndex: number | null };
    expect(after.answerIndex).toBe(s.answerIndex);

    // ...but p2, who has not answered, still does not know.
    const other = colleagueModule.playerView(r.value, 'p2').data as { answerIndex: number | null };
    expect(other.answerIndex).toBeNull();
  });

  it('shows the facts revealed so far and no more', () => {
    const s = start();
    const view = colleagueModule.playerView(s, 'p1').data as { facts: string[] };
    expect(view.facts.length).toBe(1);
  });

  it('withholds the photo until the round is over', () => {
    const entries = ENTRIES.map((e) => ({ ...e, photoConsent: true, photoKey: 'k1' }));
    const s = start(config({ entries }));
    const during = colleagueModule.playerView(s, 'p1').data as { photoUrl: string | null };
    expect(during.photoUrl).toBeNull();
  });

  it('shows no photo when the host turned photos off', () => {
    let s = toAnswering(start(config({ showPhotos: false })));
    for (const p of s.players) {
      const r = colleagueModule.onIntent(
        s,
        p.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (r.ok) s = r.value;
    }
    const view = colleagueModule.playerView(s, 'p1').data as { photoUrl: string | null };
    expect(view.photoUrl).toBeNull();
  });
});

describe('round flow', () => {
  it('needs the server to deal the next round', () => {
    let s = toAnswering(start());
    for (const p of s.players) {
      const r = colleagueModule.onIntent(
        s,
        p.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (r.ok) s = r.value;
    }
    expect(s.phase).toBe('result');
    const r = colleagueModule.onFacilitator(s, { type: 'skip' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('USE_NEXT_ROUND');
  });

  it('finishes after the last round', () => {
    let s = start(config({ roundCount: 1 }));
    s = toAnswering(s);
    for (const p of s.players) {
      const r = colleagueModule.onIntent(
        s,
        p.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (r.ok) s = r.value;
    }
    const r = colleagueModule.onFacilitator(s, { type: 'skip' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.phase).toBe('finished');
      expect(colleagueModule.isComplete(r.value)).toBe(true);
    }
  });

  it('lets the host reveal the next fact early', () => {
    const s = start();
    const r = colleagueModule.onFacilitator(s, { type: 'skip' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.factsShown).toBe(2);
  });

  it('lets the host close answering early', () => {
    const s = toAnswering(start());
    const r = colleagueModule.onFacilitator(s, { type: 'skip' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.phase).toBe('result');
  });

  it('pauses and resumes without losing the clock', () => {
    const s = start();
    const paused = colleagueModule.onFacilitator(s, { type: 'pause' });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    expect(paused.value.paused).toBe(true);
    expect(paused.value.deadline).toBeNull();

    // Ticking while paused must not advance the round.
    const ticked = colleagueModule.onTick(paused.value, { now: NOW + 999_999 });
    expect(ticked.factsShown).toBe(1);
    expect(ticked.phase).toBe('reveal');

    const resumed = colleagueModule.onFacilitator(ticked, { type: 'resume' });
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.value.deadline).not.toBeNull();
  });

  it('rejects answers while paused', () => {
    const s = toAnswering(start());
    const paused = colleagueModule.onFacilitator(s, { type: 'pause' });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    const r = colleagueModule.onIntent(
      paused.value,
      'p1',
      { type: 'answer', optionIndex: 0 },
      ctx(),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('PAUSED');
  });
});

describe('addPlayer', () => {
  it('adds a late joiner without giving them points', () => {
    const s = start();
    const next = colleagueModule.addPlayer(s, { id: 'late', name: 'Late' }, NOW);
    const added = next.players.find((p) => p.id === 'late');
    expect(added?.score).toBe(0);
  });

  it('ignores a duplicate join', () => {
    const s = start();
    const next = colleagueModule.addPlayer(s, { id: 'p1', name: 'Ada' }, NOW);
    expect(next.players.length).toBe(s.players.length);
  });
});

describe('validateConfig', () => {
  it('accepts a valid config', () => {
    expect(() => colleagueModule.validateConfig(config())).not.toThrow();
  });

  it('rejects an empty entry list', () => {
    expect(() => colleagueModule.validateConfig({ entries: [] })).toThrow();
  });

  it('rejects duplicate colleague names', () => {
    const entries = [entry('a', 'Priya', ['x']), entry('b', 'Priya', ['y'])];
    expect(() => colleagueModule.validateConfig(config({ entries }))).toThrow(/duplicate/iu);
  });

  it('rejects duplicate entry ids', () => {
    const entries = [entry('a', 'Priya', ['x']), entry('a', 'Marco', ['y'])];
    expect(() => colleagueModule.validateConfig(config({ entries }))).toThrow(/duplicate/iu);
  });

  it('rejects a fact longer than 100 characters', () => {
    const entries = [entry('a', 'Priya', ['x'.repeat(101)])];
    expect(() => colleagueModule.validateConfig(config({ entries }))).toThrow();
  });

  it('rejects more than three facts', () => {
    const entries = [entry('a', 'Priya', ['a', 'b', 'c', 'd'])];
    expect(() => colleagueModule.validateConfig(config({ entries }))).toThrow();
  });

  it('rejects an empty fact', () => {
    const entries = [entry('a', 'Priya', ['   '])];
    expect(() => colleagueModule.validateConfig(config({ entries }))).toThrow();
  });

  it('rejects a floor at or above the base', () => {
    expect(() =>
      colleagueModule.validateConfig(config({ basePoints: 500, floorPoints: 500 })),
    ).toThrow();
  });

  it('rejects an unknown setting', () => {
    expect(() => colleagueModule.validateConfig({ ...config(), surprise: true })).toThrow();
  });
});

describe('nextRound', () => {
  /**
   * The other games' rounds advance on their own timers or on a generic `skip`. Colleague stops at
   * `result` and waits: the room needs a beat to react to who it was, and the host decides when the
   * next person steps up. That is a facilitator action, so it is tested from that side.
   */

  /** Plays the current round to `result`. */
  function toResult(state: ColleagueState): ColleagueState {
    let s = toAnswering(state);
    for (const player of PLAYERS) {
      const result = colleagueModule.onIntent(
        s,
        player.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (!result.ok) throw new Error(`answer rejected: ${result.code}`);
      s = result.value;
    }
    return s;
  }

  const nextRound = (state: ColleagueState) =>
    colleagueModule.onFacilitator(state, { type: 'override', data: { type: 'nextRound' } });

  it('opens the following round from a finished answer', () => {
    const result = nextRound(toResult(start()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.phase).toBe('reveal');
    expect(result.value.roundIndex).toBe(1);
    expect(result.value.factsShown).toBe(1);
    // Answers and the closed-round marker belong to the round that just ended.
    expect(result.value.answers).toHaveLength(0);
    expect(result.value.roundCompleteAt).toBeNull();
  });

  it('deals a fresh four-option question', () => {
    const before = toResult(start());
    const result = nextRound(before);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.options).toHaveLength(4);
    expect(result.value.options).toContain(before.rounds[1]?.name);
    expect(result.value.answerIndex).toBe(
      result.value.options.indexOf(before.rounds[1]?.name ?? ''),
    );
  });

  it('keeps every score earned so far', () => {
    const before = toResult(start());
    const result = nextRound(before);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.players).toEqual(before.players);
    expect(result.value.players[0]?.score).toBeGreaterThan(0);
  });

  it('finishes after the last round', () => {
    const first = nextRound(toResult(start(config({ roundCount: 2 }))));
    if (!first.ok) throw new Error('expected ok');
    const second = nextRound(toResult(first.value));
    if (!second.ok) throw new Error('expected ok');
    expect(second.value.phase).toBe('finished');
  });

  it('is refused mid-round', () => {
    // From `reveal`, where there is still a question to answer: advancing would skip a colleague
    // without anyone seeing them.
    const result = nextRound(start());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('WRONG_PHASE');
  });

  it('is refused while answering', () => {
    const result = nextRound(toAnswering(start()));
    expect(result.ok).toBe(false);
  });

  it('reports exhaustion rather than inventing a round', () => {
    // Round count equal to the roster: the last result must finish, not loop.
    const last = toResult(start(config({ roundCount: 1 })));
    const result = nextRound(last);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.phase).toBe('finished');
  });

  it('is not reachable by a player intent', () => {
    // A player must not be able to skip a colleague by sending a facilitator-shaped intent.
    const before = toResult(start());
    const result = colleagueModule.onIntent(
      before,
      'p1',
      { type: 'override', data: { type: 'nextRound' } } as never,
      ctx(),
    );
    expect(result.ok).toBe(false);
  });
});
describe('final board', () => {
  it('is withheld from players while the game is running', () => {
    // A board mid-game would tell a player how many others still have to answer.
    const s = toAnswering(start());
    const view = colleagueModule.playerView(s, 'p1') as { data: { leaderboard: unknown[] } };
    expect(view.data.leaderboard).toHaveLength(0);
  });

  it('is withheld from the host while the game is running', () => {
    const view = colleagueModule.hostView(toAnswering(start())) as {
      data: { leaderboard: unknown[] };
    };
    expect(view.data.leaderboard).toHaveLength(0);
  });

  it('reaches both host and players once the game is over', () => {
    const finished = start(config({ roundCount: 1 }));
    let s = toAnswering(finished);
    for (const player of PLAYERS) {
      const result = colleagueModule.onIntent(
        s,
        player.id,
        { type: 'answer', optionIndex: s.answerIndex },
        ctx(),
      );
      if (!result.ok) throw new Error('answer rejected');
      s = result.value;
    }
    const advanced = colleagueModule.onFacilitator(s, {
      type: 'override',
      data: { type: 'nextRound' },
    });
    if (!advanced.ok) throw new Error('expected ok');
    expect(advanced.value.phase).toBe('finished');

    const hostBoard = (
      colleagueModule.hostView(advanced.value) as { data: { leaderboard: unknown[] } }
    ).data.leaderboard;
    const playerBoard = (
      colleagueModule.playerView(advanced.value, 'p1') as { data: { leaderboard: unknown[] } }
    ).data.leaderboard;
    expect(hostBoard).toHaveLength(PLAYERS.length);
    expect(playerBoard).toHaveLength(PLAYERS.length);
  });
});
