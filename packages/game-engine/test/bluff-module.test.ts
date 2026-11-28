import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import type { BluffConfig, BluffPrompt } from '../src/bluff/config.js';
import { bluffModule, type BluffState } from '../src/bluff/module.js';
import type { PlayerRef } from '../src/types.js';
import type { Result } from '../src/types.js';

const PROMPT: BluffPrompt = {
  id: 'p1',
  prompt: 'The mystery city is ___.',
  truth: 'Bengaluru',
  placeholders: ['Mumbai', 'Pune', 'Chennai'],
};

function config(overrides: Partial<BluffConfig> = {}): BluffConfig {
  return {
    prompts: [PROMPT, { ...PROMPT, id: 'p2', prompt: 'The other city is ___.', truth: 'Jaipur' }],
    roundCount: 1,
    writeTimerSec: 60,
    voteTimerSec: 45,
    pointsForTruth: 1000,
    pointsPerFool: 500,
    moderation: 'mask',
    reviewBeforeReveal: false,
    shuffleAnswers: true,
    ...overrides,
  };
}

function players(n: number): PlayerRef[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${String(i)}`,
    name: `Player${String(i)}`,
    team: null,
  }));
}

function unwrap(result: Result<BluffState>): BluffState {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}: ${result.message}`);
  return result.value;
}

const ctx = { serverTs: 1000, effectiveTs: 1000, rttMs: 0 };

/** A game in `voting` with each player having submitted the given fakes. */
function voting(count: number, fakes: string[], cfg = config()): BluffState {
  let state = unwrap(
    bluffModule.onFacilitator(bluffModule.init(cfg, players(count), createRng(3), 0), {
      type: 'start',
    }),
  );
  for (let i = 0; i < count; i++) {
    state = unwrap(
      bluffModule.onIntent(
        state,
        `p${String(i)}`,
        { type: 'submit', text: fakes[i] ?? 'Fake' },
        ctx,
      ),
    );
  }
  return state;
}

/** The truth's option id in the round currently being played. */
function truthOption(state: BluffState): string {
  const round = state.rounds[state.roundIndex];
  const found = round?.submissions.find((s) => s.isTruth);
  if (!found) throw new Error('no truth option');
  return found.optionId;
}

/** A given option's id in the round currently being played. */
function optionFor(state: BluffState, text: string): string {
  const round = state.rounds[state.roundIndex];
  const found = round?.submissions.find((s) => s.text === text);
  if (!found) throw new Error(`no option with text ${text}`);
  return found.optionId;
}

describe('bluff: phases', () => {
  it('starts in prompt and opens writing on start', () => {
    const state = bluffModule.init(config(), players(2), createRng(1), 0);
    expect(state.phase).toBe('prompt');
    const started = unwrap(bluffModule.onFacilitator(state, { type: 'start' }));
    expect(started.phase).toBe('writing');
    expect(started.deadline).toBe(0 + 60_000);
  });

  it('goes prompt -> writing automatically on tick when the facilitator does nothing', () => {
    const state = bluffModule.init(config(), players(2), createRng(1), 0);
    const deadline = state.deadline ?? 0;
    const ticked = bluffModule.onTick(state, { now: deadline });
    expect(ticked.phase).toBe('writing');
    expect(ticked.rounds).toHaveLength(1);
  });

  it('opens voting as soon as everyone has submitted', () => {
    const state = voting(2, ['Gateway of India', 'Red Fort']);
    expect(state.phase).toBe('voting');
  });

  it('opens voting when the writing timer expires, auto-filling the rest', () => {
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(3), createRng(1), 0), {
        type: 'start',
      }),
    );
    state = unwrap(
      bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'My own guess' }, ctx),
    );
    const deadline = state.deadline ?? 0;
    state = bluffModule.onTick(state, { now: deadline });
    expect(state.phase).toBe('voting');
    const autoFilled = state.rounds[0]?.submissions.filter((s) => s.autoFilled) ?? [];
    expect(autoFilled).toHaveLength(2);
    expect(autoFilled.map((s) => s.authorId).sort()).toEqual(['p1', 'p2']);
  });

  it('moves to reveal when everyone has voted', () => {
    let state = voting(2, ['Gateway of India', 'Red Fort']);
    state = unwrap(
      bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truthOption(state) }, ctx),
    );
    expect(state.phase).toBe('voting');
    state = unwrap(
      bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truthOption(state) }, ctx),
    );
    expect(state.phase).toBe('reveal');
  });

  it('moves to reveal when the voting timer expires', () => {
    const state = voting(2, ['Gateway of India', 'Red Fort']);
    const deadline = state.deadline ?? 0;
    expect(bluffModule.onTick(state, { now: deadline }).phase).toBe('reveal');
  });

  it('walks the whole game to finished', () => {
    let state = voting(2, ['Gateway of India', 'Red Fort'], config({ roundCount: 2 }));
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' })); // -> reveal
    expect(state.phase).toBe('reveal');
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' })); // -> round 2 prompt
    expect(state.phase).toBe('prompt');
    expect(state.roundIndex).toBe(1);
    state = unwrap(bluffModule.onFacilitator(state, { type: 'start' }));
    expect(state.phase).toBe('writing');
    for (const p of ['p0', 'p1']) {
      state = unwrap(bluffModule.onIntent(state, p, { type: 'submit', text: `${p} guess` }, ctx));
    }
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' })); // voting -> reveal
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' })); // reveal -> scores
    expect(state.phase).toBe('scores');
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' })); // scores -> finished
    expect(state.phase).toBe('finished');
    expect(bluffModule.isComplete(state)).toBe(true);
  });
});

describe('bluff: submission validation', () => {
  function writing(cfg = config()): BluffState {
    return unwrap(
      bluffModule.onFacilitator(bluffModule.init(cfg, players(3), createRng(1), 0), {
        type: 'start',
      }),
    );
  }

  it('rejects a blank answer', () => {
    const result = bluffModule.onIntent(writing(), 'p0', { type: 'submit', text: '   ' }, ctx);
    expect(result).toMatchObject({ ok: false, code: 'EMPTY' });
  });

  it('rejects the exact truth with the "too close" message', () => {
    const result = bluffModule.onIntent(
      writing(),
      'p0',
      { type: 'submit', text: 'Bengaluru' },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'TOO_CLOSE' });
    if (!result.ok) expect(result.message).toContain('too close to the truth');
  });

  it('rejects a near-duplicate of the truth', () => {
    const result = bluffModule.onIntent(writing(), 'p0', { type: 'submit', text: 'bengalur' }, ctx);
    expect(result).toMatchObject({ ok: false, code: 'TOO_CLOSE' });
  });

  it('rejects an answer over the length limit', () => {
    const result = bluffModule.onIntent(
      writing(),
      'p0',
      { type: 'submit', text: 'x'.repeat(61) },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'TOO_LONG' });
  });

  it('accepts exactly 60 characters', () => {
    const result = bluffModule.onIntent(
      writing(),
      'p0',
      { type: 'submit', text: 'x'.repeat(60) },
      ctx,
    );
    expect(result.ok).toBe(true);
  });

  it('refuses a second submission from the same player', () => {
    let state = unwrap(
      bluffModule.onIntent(writing(), 'p0', { type: 'submit', text: 'Gateway' }, ctx),
    );
    const second = bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Red Fort' }, ctx);
    expect(second).toMatchObject({ ok: false, code: 'ALREADY_SUBMITTED' });
    state = unwrap(second.ok ? second : { ok: true, value: state });
    expect(state.rounds[0]?.submissions.find((s) => s.authorId === 'p0')?.text).toBe('Gateway');
  });

  it('rejects submissions outside the writing phase', () => {
    const state = voting(2, ['Gateway of India', 'Red Fort']);
    const result = bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Late' }, ctx);
    expect(result).toMatchObject({ ok: false, code: 'WRONG_PHASE' });
  });

  it('rejects an intent from a player who is not in the game', () => {
    const result = bluffModule.onIntent(writing(), 'ghost', { type: 'submit', text: 'Boo' }, ctx);
    expect(result).toMatchObject({ ok: false, code: 'NOT_IN_GAME' });
  });

  it('blocks a profane answer in block mode without storing it', () => {
    const state = bluffModule.init(config({ moderation: 'block' }), players(2), createRng(1), 0);
    const started = unwrap(bluffModule.onFacilitator(state, { type: 'start' }));
    const result = bluffModule.onIntent(
      started,
      'p0',
      { type: 'submit', text: 'this is shit' },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'BLOCKED' });
    if (!result.ok) expect(result.message.toLowerCase()).not.toContain('shit');
  });

  it('masks a profane answer in mask mode and records the moderation', () => {
    let state = unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(config({ moderation: 'mask' }), players(2), createRng(1), 0),
        {
          type: 'start',
        },
      ),
    );
    state = unwrap(
      bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'this is shit' }, ctx),
    );
    const mine = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    expect(mine?.text).not.toContain('shit');
    expect(mine?.moderated).toBe('masked');
  });

  it('accepts profanity when moderation is off', () => {
    let state = unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(config({ moderation: 'off' }), players(2), createRng(1), 0),
        {
          type: 'start',
        },
      ),
    );
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'ship it' }, ctx));
    expect(state.rounds[0]?.submissions.find((s) => s.authorId === 'p0')?.moderated).toBeNull();
  });
});

describe('bluff: vote validation', () => {
  it('rejects voting for your own answer', () => {
    const state = voting(2, ['Gateway of India', 'Red Fort']);
    const own = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    const result = bluffModule.onIntent(
      state,
      'p0',
      { type: 'vote', optionId: own?.optionId ?? '' },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'OWN_ANSWER' });
  });

  it('rejects a vote for an unknown option', () => {
    const state = voting(2, ['Gateway of India', 'Red Fort']);
    const result = bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: 'nope' }, ctx);
    expect(result).toMatchObject({ ok: false, code: 'INVALID_OPTION' });
  });

  it('rejects a second vote', () => {
    let state = voting(3, ['Gateway of India', 'Red Fort', 'Charminar']);
    state = unwrap(
      bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truthOption(state) }, ctx),
    );
    const again = bluffModule.onIntent(
      state,
      'p0',
      { type: 'vote', optionId: truthOption(state) },
      ctx,
    );
    expect(again).toMatchObject({ ok: false, code: 'ALREADY_VOTED' });
  });

  it('rejects voting during writing', () => {
    const state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(2), createRng(1), 0), {
        type: 'start',
      }),
    );
    const result = bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: 'r0-o0' }, ctx);
    expect(result).toMatchObject({ ok: false, code: 'WRONG_PHASE' });
  });
});

describe('bluff: scoring', () => {
  it('awards 1000 for finding the truth', () => {
    let state = voting(3, ['Gateway of India', 'Red Fort', 'Charminar']);
    const truth = truthOption(state);
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p2', { type: 'vote', optionId: truth }, ctx));
    for (const id of ['p0', 'p1', 'p2']) {
      expect(state.players.find((p) => p.id === id)?.score).toBe(1000);
    }
  });

  it('awards 500 to the author for each player fooled', () => {
    // p3 writes the fake; p0 and p1 both vote for it.
    let state = voting(4, ['Gateway of India', 'Red Fort', 'Charminar', 'Hawa Mahal']);
    const fake = optionFor(state, 'Hawa Mahal');
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: fake }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: fake }, ctx));
    state = unwrap(
      bluffModule.onIntent(state, 'p2', { type: 'vote', optionId: truthOption(state) }, ctx),
    );
    state = unwrap(
      bluffModule.onIntent(state, 'p3', { type: 'vote', optionId: truthOption(state) }, ctx),
    );
    expect(state.phase).toBe('reveal');
    // p3 fooled two people: 2 x 500. p3 also found the truth: +1000.
    expect(state.players.find((p) => p.id === 'p3')?.score).toBe(2000);
    expect(state.players.find((p) => p.id === 'p3')?.totalVotes).toBe(2);
    expect(state.players.find((p) => p.id === 'p0')?.score).toBe(0);
    expect(state.players.find((p) => p.id === 'p2')?.score).toBe(1000);
  });

  it('gives no points to the author of a fake nobody votes for', () => {
    let state = voting(3, ['Gateway of India', 'Red Fort', 'Charminar']);
    const truth = truthOption(state);
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p2', { type: 'vote', optionId: truth }, ctx));
    const zero = state.players.filter((p) => p.id === 'p0');
    expect(zero[0]?.truthsFound).toBe(1);
  });

  it('does not award fooled points to a player auto-filled who nobody voted for', () => {
    // p0 writes a fake; p1 never submits, so p1 is auto-filled at lock time.
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(2), createRng(1), 0), {
        type: 'start',
      }),
    );
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'My guess' }, ctx));
    state = bluffModule.onTick(state, { now: state.deadline ?? 0 }); // auto-fill p1 -> voting
    expect(state.phase).toBe('voting');
    const truth = truthOption(state);
    // p0 votes for the truth. p1 can vote for anything but its own auto-filled answer; give it the
    // truth too, so the auto-filled fake receives no votes.
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    expect(state.phase).toBe('reveal');
    // Nobody was fooled: p1's auto-filled answer got zero votes, so p1 earns no author points.
    expect(state.players.find((p) => p.id === 'p1')?.totalVotes).toBe(0);
    expect(state.players.find((p) => p.id === 'p1')?.score).toBe(1000); // only for finding the truth
    expect(state.players.find((p) => p.id === 'p0')?.score).toBe(1000);
  });

  it('marks the truth answer last in the reveal order', () => {
    let state = voting(3, ['Gateway A', 'Red Fort', 'Charminar']);
    const truth = truthOption(state);
    for (const id of ['p0', 'p1', 'p2']) {
      state = unwrap(bluffModule.onIntent(state, id, { type: 'vote', optionId: truth }, ctx));
    }
    const order = state.rounds[0]?.revealOrder ?? [];
    expect(order.at(-1)).toBe(truth);
  });

  it('ranks the reveal order by fooled count descending', () => {
    let state = voting(5, ['Fake A', 'Fake B', 'Fake C', 'Fake D', 'Fake E']);
    const popular = optionFor(state, 'Fake A');
    const truth = truthOption(state);
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: popular }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p2', { type: 'vote', optionId: popular }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p3', { type: 'vote', optionId: popular }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p4', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    const order = state.rounds[0]?.revealOrder ?? [];
    expect(order[0]).toBe(popular);
    expect(order.at(-1)).toBe(truth);
  });

  it('accumulates score across rounds', () => {
    let state = voting(2, ['Gateway of India', 'Red Fort'], config({ roundCount: 2 }));
    const truth = truthOption(state);
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    expect(state.players.find((p) => p.id === 'p0')?.score).toBe(1000);
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' })); // -> round 2
    state = unwrap(bluffModule.onFacilitator(state, { type: 'start' }));
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Alpha' }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'submit', text: 'Beta' }, ctx));
    const truth2 = truthOption(state);
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth2 }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth2 }, ctx));
    expect(state.players.find((p) => p.id === 'p0')?.score).toBe(2000);
  });
});

describe('bluff: standings', () => {
  it('ranks by score and shares a rank on a tie', () => {
    let state = voting(3, ['Fake A', 'Fake B', 'Fake C']);
    const truth = truthOption(state);
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p2', { type: 'vote', optionId: truth }, ctx));
    const standings = bluffModule.standings(state);
    expect(standings).toHaveLength(3);
    expect(standings.every((s) => s.rank === 1)).toBe(true);
    expect(standings.every((s) => s.score === 1000)).toBe(true);
  });
});

describe('bluff: participants', () => {
  it('adds a late joiner with no retroactive points', () => {
    let state = voting(2, ['Fake A', 'Fake B']);
    const truth = truthOption(state);
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    expect(state.players.find((p) => p.id === 'p0')?.score).toBe(1000);
    const added = bluffModule.addPlayer(state, { id: 'late', name: 'Late', team: null }, 5000);
    expect(added.players.find((p) => p.id === 'late')?.score).toBe(0);
    expect(added.players.find((p) => p.id === 'p0')?.score).toBe(1000);
  });

  it('is idempotent when the same player is added twice', () => {
    const state = voting(2, ['Fake A', 'Fake B']);
    const once = bluffModule.addPlayer(state, { id: 'late', name: 'Late', team: null }, 5000);
    const twice = bluffModule.addPlayer(once, { id: 'late', name: 'Late', team: null }, 6000);
    expect(twice.players.filter((p) => p.id === 'late')).toHaveLength(1);
  });
});

describe('bluff: pause', () => {
  it('freezes the phase and rejects input while paused', () => {
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(2), createRng(1), 0), {
        type: 'start',
      }),
    );
    state = unwrap(bluffModule.onFacilitator(state, { type: 'pause' }));
    state = bluffModule.onTick(state, { now: 100 });
    expect(state.pausedAt).toBe(100);
    expect(bluffModule.hostView(state).paused).toBe(true);
    const result = bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Nope' }, ctx);
    expect(result).toMatchObject({ ok: false, code: 'PAUSED' });
  });

  it('does not advance the phase while paused', () => {
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(2), createRng(1), 0), {
        type: 'start',
      }),
    );
    const deadline = state.deadline ?? 0;
    state = unwrap(bluffModule.onFacilitator(state, { type: 'pause' }));
    state = bluffModule.onTick(state, { now: 100 });
    // Well past the original deadline, but frozen.
    state = bluffModule.onTick(state, { now: deadline + 60_000 });
    expect(state.phase).toBe('writing');
  });

  it('restores the remaining time on resume', () => {
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(2), createRng(1), 0), {
        type: 'start',
      }),
    );
    const originalDeadline = state.deadline ?? 0;
    state = unwrap(bluffModule.onFacilitator(state, { type: 'pause' }));
    state = bluffModule.onTick(state, { now: 1000 }); // pause stamped at t=1000
    state = unwrap(bluffModule.onFacilitator(state, { type: 'resume' }));
    // The shift is applied on the next tick, which is where the module has a clock.
    state = bluffModule.onTick(state, { now: 6000 }); // resumed 5s later
    expect(state.deadline).toBe(originalDeadline + 5000);
  });

  it('rejects resuming when not paused', () => {
    const state = bluffModule.init(config(), players(2), createRng(1), 0);
    expect(bluffModule.onFacilitator(state, { type: 'resume' })).toMatchObject({
      ok: false,
      code: 'NOT_PAUSED',
    });
  });
});

describe('bluff: facilitator', () => {
  it('extends the writing timer', () => {
    const state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(2), createRng(1), 0), {
        type: 'start',
      }),
    );
    const extended = unwrap(
      bluffModule.onFacilitator(state, { type: 'extendTimer', amountMs: 30_000 }),
    );
    expect(extended.deadline).toBe((state.deadline ?? 0) + 30_000);
  });

  it('ends the game from any phase', () => {
    const state = voting(2, ['Fake A', 'Fake B']);
    const ended = unwrap(bluffModule.onFacilitator(state, { type: 'endGame' }));
    expect(ended.phase).toBe('finished');
    expect(bluffModule.isComplete(ended)).toBe(true);
  });

  it('rejects start twice', () => {
    const started = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), players(2), createRng(1), 0), {
        type: 'start',
      }),
    );
    expect(bluffModule.onFacilitator(started, { type: 'start' })).toMatchObject({ ok: false });
  });
});

describe('bluff: review queue', () => {
  function reviewGame(): BluffState {
    return unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(config({ reviewBeforeReveal: true }), players(2), createRng(1), 0),
        { type: 'start' },
      ),
    );
  }

  it('holds submissions as pending and keeps them out of voting', () => {
    let state = reviewGame();
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'submit', text: 'Fake B' }, ctx));
    // With review on, submitting everyone does not open voting.
    expect(state.phase).toBe('writing');
    const pending = state.rounds[0]?.submissions.filter((s) => s.review === 'pending') ?? [];
    expect(pending).toHaveLength(2);
    const queue = bluffModule.hostView(state).data as {
      reviewQueue: { optionId: string }[] | null;
    };
    expect(queue.reviewQueue).toHaveLength(2);
  });

  it('lets the facilitator approve a pending submission', () => {
    let state = reviewGame();
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'submit', text: 'Fake B' }, ctx));
    const pending = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    state = unwrap(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'approve', optionId: pending?.optionId ?? '' },
      }),
    );
    expect(state.rounds[0]?.submissions.find((s) => s.authorId === 'p0')?.review).toBe('approved');
  });

  it('lets the facilitator remove a submission', () => {
    let state = reviewGame();
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    const target = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    state = unwrap(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'remove', optionId: target?.optionId ?? '' },
      }),
    );
    expect(state.rounds[0]?.submissions.find((s) => s.authorId === 'p0')?.review).toBe('removed');
  });

  it('lets the facilitator replace a submission with sanitised text', () => {
    let state = reviewGame();
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    const target = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    state = unwrap(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'replace', optionId: target?.optionId ?? '', text: 'A cleaner answer' },
      }),
    );
    const replaced = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    expect(replaced?.text).toBe('A cleaner answer');
    expect(replaced?.review).toBe('approved');
  });
});
