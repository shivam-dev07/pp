import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { parseBluffConfig, type BluffConfig } from '../src/bluff/config.js';
import { bluffModule, type BluffState } from '../src/bluff/module.js';
import type { PlayerRef, Result } from '../src/types.js';

/**
 * Defensive and edge-case coverage for Bluff.
 *
 * These are the paths a live room actually reaches: a facilitator tapping a button in the wrong phase,
 * a client sending a malformed payload, an `override` with no data, and state that was serialized and
 * restored. They matter more than happy-path breadth because each one is a 500 or a stuck room if it
 * throws instead of returning an error.
 */

const PROMPT = {
  id: 'p1',
  prompt: 'The mystery city is ___.',
  truth: 'Bengaluru',
  placeholders: ['Mumbai', 'Pune', 'Chennai'],
};

/** A valid config; `init` narrows to `BluffConfig`, so invalid cases go through `parseBluffConfig`. */
function config(overrides: Partial<BluffConfig> = {}): BluffConfig {
  return {
    prompts: [PROMPT],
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

const PLAYERS: PlayerRef[] = [
  { id: 'p0', name: 'Player0', team: null },
  { id: 'p1', name: 'Player1', team: null },
];

function unwrap(result: Result<BluffState>): BluffState {
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  return result.value;
}

const ctx = { serverTs: 1000, effectiveTs: 1000, rttMs: 0 };

function started(cfg = config()): BluffState {
  return unwrap(
    bluffModule.onFacilitator(bluffModule.init(cfg, PLAYERS, createRng(1), 0), { type: 'start' }),
  );
}

function inVoting(): BluffState {
  let state = started();
  state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
  state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'submit', text: 'Fake B' }, ctx));
  return state;
}

describe('bluff defensive: config', () => {
  it('validateConfig accepts a valid config and applies defaults', () => {
    // The module's own contract method, which the server adapter must be able to rely on.
    const parsed = bluffModule.validateConfig({ prompts: [PROMPT] });
    expect(parsed.roundCount).toBe(2);
    expect(parsed.writeTimerSec).toBe(60);
  });

  it('validateConfig throws on a malformed config', () => {
    expect(() => bluffModule.validateConfig({ prompts: [] })).toThrow();
    expect(() => bluffModule.validateConfig(null)).toThrow();
  });

  it('rejects an empty prompt list', () => {
    expect(() => parseBluffConfig({ prompts: [] })).toThrow();
  });

  it('rejects a prompt with no placeholders', () => {
    expect(() =>
      parseBluffConfig({ prompts: [{ id: 'x', prompt: 'a ___', truth: 'b', placeholders: [] }] }),
    ).toThrow();
  });

  it('rejects a non-integer round count', () => {
    expect(() => parseBluffConfig({ ...config(), roundCount: 1.5 })).toThrow();
  });

  it('rejects an unknown moderation mode', () => {
    expect(() => parseBluffConfig({ ...config(), moderation: 'nuke' })).toThrow();
  });

  it('applies defaults for every optional setting', () => {
    const parsed = parseBluffConfig({ prompts: [PROMPT] });
    expect(parsed.roundCount).toBe(2);
    expect(parsed.writeTimerSec).toBe(60);
    expect(parsed.voteTimerSec).toBe(45);
    expect(parsed.pointsForTruth).toBe(1000);
    expect(parsed.pointsPerFool).toBe(500);
    expect(parsed.moderation).toBe('mask');
    expect(parsed.reviewBeforeReveal).toBe(false);
    expect(parsed.shuffleAnswers).toBe(true);
  });
});

describe('bluff defensive: facilitator commands in the wrong phase', () => {
  it('rejects start when a round already exists', () => {
    const state = started();
    expect(bluffModule.onFacilitator(state, { type: 'start' })).toMatchObject({ ok: false });
  });

  it('rejects extendTimer when there is no deadline', () => {
    let state = inVoting();
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' })); // -> reveal (untimed)
    expect(bluffModule.onFacilitator(state, { type: 'extendTimer', amountMs: 1000 })).toMatchObject(
      {
        ok: false,
        code: 'NO_TIMER',
      },
    );
  });

  it('rejects an override with no data', () => {
    const state = started();
    expect(bluffModule.onFacilitator(state, { type: 'override', data: undefined })).toMatchObject({
      ok: false,
      code: 'INVALID_PAYLOAD',
    });
  });

  it('rejects an override for an unknown answer', () => {
    const state = started();
    expect(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'approve', optionId: 'nope' },
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_OPTION' });
  });

  it('rejects revealNext outside the reveal phase', () => {
    const state = inVoting();
    expect(
      bluffModule.onFacilitator(state, { type: 'override', data: { type: 'revealNext' } }),
    ).toMatchObject({ ok: false, code: 'WRONG_PHASE' });
  });

  it('rejects nextRound outside the reveal phase', () => {
    const state = inVoting();
    expect(
      bluffModule.onFacilitator(state, { type: 'override', data: { type: 'nextRound' } }),
    ).toMatchObject({ ok: false, code: 'WRONG_PHASE' });
  });

  it('reports an unsupported command rather than throwing', () => {
    const state = started();
    // A command the module does not implement must come back as a rejection.
    const result = bluffModule.onFacilitator(state, { type: 'bogus' } as never);
    expect(result).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
  });

  it('rejects pausing while already paused', () => {
    const state = unwrap(bluffModule.onFacilitator(started(), { type: 'pause' }));
    expect(bluffModule.onFacilitator(state, { type: 'pause' })).toMatchObject({
      ok: false,
      code: 'ALREADY_PAUSED',
    });
  });

  it('resume undoes a pause that never took effect', () => {
    const requested = unwrap(bluffModule.onFacilitator(started(), { type: 'pause' }));
    expect(requested.pausedAt).toBeNull();
    const resumed = unwrap(bluffModule.onFacilitator(requested, { type: 'resume' }));
    expect(resumed.pauseRequested).toBe(false);
    // The game is live again: input is accepted.
    expect(bluffModule.onIntent(resumed, 'p0', { type: 'submit', text: 'Fake A' }, ctx).ok).toBe(
      true,
    );
  });

  it('skips from finished without crashing', () => {
    let state = inVoting();
    state = unwrap(bluffModule.onFacilitator(state, { type: 'endGame' }));
    expect(state.phase).toBe('finished');
    expect(bluffModule.onFacilitator(state, { type: 'skip' })).toMatchObject({ ok: false });
  });
});

describe('bluff defensive: malformed intents', () => {
  it('treats a non-string submit text as empty', () => {
    const result = bluffModule.onIntent(
      started(),
      'p0',
      { type: 'submit', text: 42 as never },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'EMPTY' });
  });

  it('treats a non-string vote option as invalid', () => {
    const result = bluffModule.onIntent(
      inVoting(),
      'p0',
      { type: 'vote', optionId: null as never },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'INVALID_OPTION' });
  });

  it('rejects an intent when no round exists yet', () => {
    // The initial `prompt` beat has no round until writing opens.
    const state = bluffModule.init(config(), PLAYERS, createRng(1), 0);
    expect(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'x' }, ctx)).toMatchObject({
      ok: false,
      code: 'NO_ROUND',
    });
  });
});

describe('bluff defensive: moderation edge cases', () => {
  it('rejects a moderator replacement that is itself blocked, in block mode', () => {
    let state = unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(
          config({ moderation: 'block', reviewBeforeReveal: true }),
          PLAYERS,
          createRng(1),
          0,
        ),
        { type: 'start' },
      ),
    );
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    const target = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    const result = bluffModule.onFacilitator(state, {
      type: 'override',
      data: { type: 'replace', optionId: target?.optionId ?? '', text: 'this is shit' },
    });
    expect(result).toMatchObject({ ok: false, code: 'BLOCKED' });
  });

  it('masks a moderator replacement that is blocked, in mask mode', () => {
    let state = unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(
          config({ moderation: 'mask', reviewBeforeReveal: true }),
          PLAYERS,
          createRng(1),
          0,
        ),
        { type: 'start' },
      ),
    );
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    const target = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    state = unwrap(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'replace', optionId: target?.optionId ?? '', text: 'this is shit' },
      }),
    );
    const replaced = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    expect(replaced?.text).not.toContain('shit');
    expect(replaced?.moderated).toBe('masked');
  });

  it('refuses a vote for a removed answer', () => {
    let state = unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(config({ reviewBeforeReveal: true }), PLAYERS, createRng(1), 0),
        { type: 'start' },
      ),
    );
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'submit', text: 'Fake B' }, ctx));
    const target = state.rounds[0]?.submissions.find((s) => s.authorId === 'p1');
    state = unwrap(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'remove', optionId: target?.optionId ?? '' },
      }),
    );
    // Approve p0 so voting can open, then try to vote for the removed answer.
    const own = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    state = unwrap(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'approve', optionId: own?.optionId ?? '' },
      }),
    );
    const voting = unwrap(bluffModule.onFacilitator(state, { type: 'skip' }));
    const result = bluffModule.onIntent(
      voting,
      'p0',
      { type: 'vote', optionId: target?.optionId ?? '' },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'INVALID_OPTION' });
  });

  it('refuses a vote for an answer still pending review', () => {
    let state = unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(config({ reviewBeforeReveal: true }), PLAYERS, createRng(1), 0),
        { type: 'start' },
      ),
    );
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'submit', text: 'Fake B' }, ctx));
    const voting = unwrap(bluffModule.onFacilitator(state, { type: 'skip' }));
    const pending = voting.rounds[0]?.submissions.find((s) => s.authorId === 'p1');
    const result = bluffModule.onIntent(
      voting,
      'p0',
      { type: 'vote', optionId: pending?.optionId ?? '' },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: 'NOT_READY' });
  });
});

/** A round sitting in `reveal` with everyone voted. */
function inReveal(cfg = config()): BluffState {
  let state = unwrap(
    bluffModule.onFacilitator(bluffModule.init(cfg, PLAYERS, createRng(1), 0), { type: 'start' }),
  );
  state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
  state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'submit', text: 'Fake B' }, ctx));
  const truth = state.rounds[0]?.submissions.find((s) => s.isTruth)?.optionId ?? '';
  state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
  state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
  return state;
}

describe('bluff defensive: reveal driving', () => {
  it('advances the reveal one answer at a time and stops at the end', () => {
    let state = inReveal();
    expect(state.phase).toBe('reveal');
    const total = state.rounds[0]?.submissions.length ?? 0;
    expect(total).toBeGreaterThan(0);

    for (let i = 0; i < total; i++) {
      state = unwrap(
        bluffModule.onFacilitator(state, { type: 'override', data: { type: 'revealNext' } }),
      );
      expect(state.revealedCount).toBe(i + 1);
    }
    // One more is clamped, not unbounded.
    state = unwrap(
      bluffModule.onFacilitator(state, { type: 'override', data: { type: 'revealNext' } }),
    );
    expect(state.revealedCount).toBe(total);
  });

  it('starts the next round from reveal', () => {
    const state = inReveal(config({ roundCount: 2, prompts: [PROMPT, { ...PROMPT, id: 'p2' }] }));
    const next = unwrap(
      bluffModule.onFacilitator(state, { type: 'override', data: { type: 'nextRound' } }),
    );
    expect(next.phase).toBe('prompt');
    expect(next.roundIndex).toBe(1);
  });

  it('goes to scores instead of a next round when the last round is revealed', () => {
    const state = inReveal(config({ roundCount: 1 }));
    const next = unwrap(
      bluffModule.onFacilitator(state, { type: 'override', data: { type: 'nextRound' } }),
    );
    expect(next.phase).toBe('scores');
    expect(next.leaderboardVisible).toBe(true);
  });
});

describe('bluff defensive: option ordering and auto-fill pool', () => {
  it('keeps submission order when shuffling is disabled', () => {
    const state = unwrap(
      bluffModule.onFacilitator(
        bluffModule.init(config({ shuffleAnswers: false }), PLAYERS, createRng(1), 0),
        { type: 'start' },
      ),
    );
    // Without shuffling the truth occupies the first slot (players are added after it).
    expect(state.rounds[0]?.submissions[0]?.isTruth).toBe(true);
    expect(state.rounds[0]?.submissions[0]?.optionId).toBe('r0-o0');
  });

  it('auto-fills past the placeholder pool when there are more silent players than placeholders', () => {
    // Three placeholders and five players, none of whom submit.
    const many: PlayerRef[] = [
      { id: 'a', name: 'A', team: null },
      { id: 'b', name: 'B', team: null },
      { id: 'c', name: 'C', team: null },
      { id: 'd', name: 'D', team: null },
      { id: 'e', name: 'E', team: null },
    ];
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), many, createRng(1), 0), {
        type: 'start',
      }),
    );
    state = bluffModule.onTick(state, { now: state.deadline ?? 0 });
    // Every seat gets a votable answer, even though the pool was smaller; nobody is left out.
    const filled = state.rounds[0]?.submissions.filter((s) => !s.isTruth) ?? [];
    expect(filled).toHaveLength(5);
    expect(filled.every((s) => s.text.length > 0)).toBe(true);
  });

  it('gives every auto-filled answer a unique option id', () => {
    const many: PlayerRef[] = Array.from({ length: 6 }, (_, i) => ({
      id: `q${String(i)}`,
      name: `Q${String(i)}`,
      team: null,
    }));
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(config(), many, createRng(1), 0), {
        type: 'start',
      }),
    );
    state = bluffModule.onTick(state, { now: state.deadline ?? 0 });
    const ids = state.rounds[0]?.submissions.map((s) => s.optionId) ?? [];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('bluff defensive: pause and resume in the same tick', () => {
  it('cancels a resume request that never took effect', () => {
    // `pause` then `resume` before any tick: there is no `pausedAt` yet, so the resume simply cancels
    // the pending pause and the game keeps running.
    let state = unwrap(bluffModule.onFacilitator(started(), { type: 'pause' }));
    state = unwrap(bluffModule.onFacilitator(state, { type: 'resume' }));
    expect(state.pauseRequested).toBe(false);
    const ticked = bluffModule.onTick(state, { now: 500 });
    expect(ticked.pausedAt).toBeNull();
    expect(bluffModule.hostView(ticked).paused).toBe(false);
  });

  it('treats a resume with no pause as an error', () => {
    expect(bluffModule.onFacilitator(started(), { type: 'resume' })).toMatchObject({
      ok: false,
      code: 'NOT_PAUSED',
    });
  });
});

describe('bluff defensive: scoring guards', () => {
  it('ignores a vote whose option no longer exists', () => {
    // Serialized state restored after an option was removed out-of-band: the vote must not throw or
    // award points to a phantom option.
    let state = inVoting();
    const truth = state.rounds[0]?.truthOptionId ?? '';
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    const round = state.rounds[0];
    if (!round) throw new Error('no round');
    const corrupted: BluffState = {
      ...state,
      rounds: [{ ...round, votes: { ...round.votes, p1: 'ghost-option' } }],
    };
    const ticked = bluffModule.onTick(corrupted, { now: corrupted.deadline ?? 0 });
    expect(ticked.phase).toBe('reveal');
    // p1's vote went nowhere, so p1 scores nothing and nothing throws.
    expect(ticked.players.find((p) => p.id === 'p1')?.score).toBe(0);
  });
});

describe('bluff defensive: ticking outside a timed phase', () => {
  it('does nothing when ticked during reveal', () => {
    // Reveal is untimed, so a tick must be a no-op rather than advancing the phase.
    let state = inVoting();
    const truth = state.rounds[0]?.truthOptionId ?? '';
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    expect(state.phase).toBe('reveal');
    const ticked = bluffModule.onTick(state, { now: 999_999 });
    expect(ticked).toEqual(state);
  });

  it('ignores a reveal order entry whose answer vanished', () => {
    // Defensive: a reveal order referencing a removed option must render a placeholder, not throw.
    let state = inVoting();
    const truth = state.rounds[0]?.truthOptionId ?? '';
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'vote', optionId: truth }, ctx));
    state = unwrap(bluffModule.onIntent(state, 'p1', { type: 'vote', optionId: truth }, ctx));
    const round = state.rounds[0];
    if (!round) throw new Error('no round');
    const ghosted: BluffState = {
      ...state,
      rounds: [{ ...round, revealOrder: [...round.revealOrder, 'ghost'] }],
    };
    const data = bluffModule.hostView(ghosted).data as {
      answers: { optionId: string; text: string }[];
    };
    const ghost = data.answers.find((a) => a.optionId === 'ghost');
    expect(ghost?.text).toBe('');
  });
});

describe('bluff defensive: ending mid-round still renders a reveal', () => {
  it('falls back to submission order when no reveal order was computed', () => {
    // `endGame` during voting skips scoring, so `revealOrder` is empty; the reveal must still render
    // rather than showing nothing.
    const state = unwrap(bluffModule.onFacilitator(inVoting(), { type: 'endGame' }));
    expect(state.phase).toBe('finished');
    const data = bluffModule.hostView(state).data as {
      answers: { optionId: string; text: string }[] | null;
    };
    expect(data.answers).not.toBeNull();
    const submissions = state.rounds[0]?.submissions ?? [];
    expect(data.answers).toHaveLength(submissions.length);
    for (const answer of data.answers ?? []) {
      expect(answer.text.length).toBeGreaterThan(0);
    }
  });

  it('renders nothing reveal-shaped before a round exists', () => {
    const fresh = bluffModule.init(config(), PLAYERS, createRng(1), 0);
    // `prompt` with no round at all: the views must not crash on a missing round.
    const data = bluffModule.hostView(fresh).data as { answers: unknown; prompt: unknown };
    expect(data.answers).toBeNull();
    expect(data.prompt).toBeNull();
  });
});

describe('bluff defensive: player view for an unseated id', () => {
  it('returns neutral values rather than throwing for a stranger', () => {
    const state = inVoting();
    const view = bluffModule.playerView(state, 'not-a-player');
    expect(view.phase).toBe('voting');
    const data = view.data as {
      score: number;
      rank: number;
      myAnswer: unknown;
      submitted: boolean;
    };
    expect(data.score).toBe(0);
    expect(data.rank).toBe(0);
    expect(data.myAnswer).toBeNull();
    expect(data.submitted).toBe(false);
    // A stranger sees every answer (none are their own).
    const options = (view.data as { options: unknown[] | null }).options;
    expect(Array.isArray(options)).toBe(true);
    expect(options?.length).toBeGreaterThan(0);
  });
});

describe('bluff regression: the prompt beat must be recoverable', () => {
  const TWO_ROUNDS = () =>
    config({ roundCount: 2, prompts: [PROMPT, { ...PROMPT, id: 'p2', prompt: 'Two ___' }] });

  function atSecondPromptBeat(): BluffState {
    const state = unwrap(
      bluffModule.onFacilitator(inReveal(TWO_ROUNDS()), {
        type: 'override',
        data: { type: 'nextRound' },
      }),
    );
    expect(state.phase).toBe('prompt');
    return state;
  }

  it('builds the next round when the prompt beat opens', () => {
    // Regression: the round used to be built only when writing started, so `skip` on the prompt
    // screen called `openVoting` with no round and returned NO_ROUND, wedging the room forever.
    const state = atSecondPromptBeat();
    expect(state.roundIndex).toBe(1);
    expect(state.rounds.some((r) => r.index === 1)).toBe(true);
  });

  it('allows skipping the prompt beat into writing', () => {
    // Skipping the beat must open writing, not jump to voting: jumping would discard the round's
    // writing time and auto-fill every answer, which no host means by "open writing".
    const writing = unwrap(bluffModule.onFacilitator(atSecondPromptBeat(), { type: 'skip' }));
    expect(writing.phase).toBe('writing');
    expect(writing.rounds.length).toBe(2);
    expect(writing.deadline).not.toBeNull();
  });

  it('can then skip writing into voting with answers still auto-filled', () => {
    let state = unwrap(bluffModule.onFacilitator(atSecondPromptBeat(), { type: 'skip' }));
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' }));
    expect(state.phase).toBe('voting');
    expect(state.rounds.length).toBe(2);
    // Nobody submitted, so every seat is auto-filled — the round is still votable rather than stuck.
    expect((state.rounds[1]?.submissions.length ?? 0) > 0).toBe(true);
  });

  it('does not duplicate the round when start opens writing', () => {
    const writing = unwrap(bluffModule.onFacilitator(atSecondPromptBeat(), { type: 'start' }));
    expect(writing.phase).toBe('writing');
    expect(writing.rounds.length).toBe(2);
    expect(new Set(writing.rounds.map((r) => r.index)).size).toBe(2);
  });

  it('does not duplicate the round when the beat times out', () => {
    const beat = atSecondPromptBeat();
    const writing = bluffModule.onTick(beat, { now: beat.deadline ?? 0 });
    expect(writing.phase).toBe('writing');
    expect(writing.rounds.length).toBe(2);
    expect(new Set(writing.rounds.map((r) => r.index)).size).toBe(2);
  });
});

describe('bluff regression: openWriting is the single way into writing', () => {
  it('fails with NO_PROMPT when the prompt list is empty', () => {
    // Unreachable through `parseBluffConfig` (it requires >= 1 prompt), but the module is also
    // constructed directly by callers holding a restored state, so the guard must exist and report.
    const empty = { ...config(), prompts: [] };
    expect(
      bluffModule.onFacilitator(bluffModule.init(empty, PLAYERS, createRng(1), 0), {
        type: 'skip',
      }),
    ).toMatchObject({ ok: false, code: 'NO_PROMPT' });
  });

  it('reuses an existing round rather than rebuilding it', () => {
    // Round 0 is built by `start`; a later `start`-equivalent must never duplicate it.
    const state = started();
    expect(state.rounds).toHaveLength(1);
    // Skipping from writing goes to voting, which scores the single existing round.
    const voting = unwrap(bluffModule.onFacilitator(state, { type: 'skip' }));
    expect(voting.rounds).toHaveLength(1);
  });

  it('approves an answer and leaves other rounds untouched', () => {
    const cfg = config({
      roundCount: 2,
      reviewBeforeReveal: true,
      prompts: [PROMPT, { ...PROMPT, id: 'p2', prompt: 'Two ___' }],
    });
    let state = unwrap(
      bluffModule.onFacilitator(bluffModule.init(cfg, PLAYERS, createRng(1), 0), { type: 'start' }),
    );
    state = unwrap(bluffModule.onIntent(state, 'p0', { type: 'submit', text: 'Fake A' }, ctx));
    const target = state.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    const approved = unwrap(
      bluffModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'approve', optionId: target?.optionId ?? '' },
      }),
    );
    const after = approved.rounds[0]?.submissions.find((s) => s.authorId === 'p0');
    expect(after?.review).toBe('approved');
    expect(approved.rounds).toHaveLength(1);
  });
});

describe('bluff defensive: leaderboard visibility', () => {
  it('shows and hides the leaderboard on command', () => {
    const state = started();
    expect(state.leaderboardVisible).toBe(false);
    const shown = unwrap(bluffModule.onFacilitator(state, { type: 'showLeaderboard' }));
    expect(shown.leaderboardVisible).toBe(true);
    const hidden = unwrap(bluffModule.onFacilitator(shown, { type: 'hideLeaderboard' }));
    expect(hidden.leaderboardVisible).toBe(false);
  });

  it('forces the leaderboard on when the game ends', () => {
    const ended = unwrap(bluffModule.onFacilitator(started(), { type: 'endGame' }));
    expect(ended.leaderboardVisible).toBe(true);
  });
});

describe('bluff defensive: skip from the pre-writing beat', () => {
  it('opens voting when skipped during the prompt beat', () => {
    // The beat before writing: a round is not built yet, so skip must still land somewhere sane.
    let state = bluffModule.init(config(), PLAYERS, createRng(1), 0);
    state = unwrap(bluffModule.onFacilitator(state, { type: 'start' }));
    state = unwrap(bluffModule.onFacilitator(state, { type: 'skip' }));
    expect(state.phase).toBe('voting');
    // Everyone is auto-filled, so the round is still playable.
    expect(state.rounds[0]?.submissions.length).toBe(PLAYERS.length + 1);
  });

  it('builds the round when skipped before any round exists', () => {
    // A host can skip the very first prompt beat, so this must open writing rather than fail.
    const fresh = bluffModule.init(config(), PLAYERS, createRng(1), 0);
    const writing = unwrap(bluffModule.onFacilitator(fresh, { type: 'skip' }));
    expect(writing.phase).toBe('writing');
    expect(writing.rounds.length).toBe(1);
    expect(writing.rounds[0]?.submissions.some((s) => s.isTruth)).toBe(true);
  });
});

describe('bluff defensive: views tolerate a round-less state', () => {
  it('renders host and player views before any round exists', () => {
    const state = bluffModule.init(config(), PLAYERS, createRng(1), 0);
    const host = bluffModule.hostView(state).data as { prompt: string | null; options: unknown };
    expect(host.prompt).toBeNull();
    expect(host.options).toBeNull();
    const player = bluffModule.playerView(state, 'p0').data as {
      options: unknown;
      results: unknown;
    };
    expect(player.options).toBeNull();
    expect(player.results).toBeNull();
  });

  it('returns an empty leaderboard before any play', () => {
    const state = bluffModule.init(config(), PLAYERS, createRng(1), 0);
    expect(bluffModule.standings(state)).toHaveLength(2);
    expect(bluffModule.standings(state).every((s) => s.score === 0)).toBe(true);
  });

  it('reports isComplete false until finished', () => {
    expect(bluffModule.isComplete(bluffModule.init(config(), PLAYERS, createRng(1), 0))).toBe(
      false,
    );
  });
});
