import { createRng } from '@party/protocol/runtime';
import { describe, expect, it } from 'vitest';

import type { PlayerRef, Result } from '../src/index.js';
import type { Question } from '../src/trivia/config.js';
import { triviaConfigSchema, type TriviaConfig } from '../src/trivia/config.js';
import {
  loadQuestions,
  selectQuestions,
  triviaModule,
  type TriviaState,
} from '../src/trivia/module.js';
import { scoreCorrectAnswer } from '../src/trivia/scoring.js';

/**
 * Edge cases a happy-path game never reaches: hostile values, empty games, and states the runner can
 * legitimately produce. They matter because a thrown game module takes the whole room's tick loop
 * down, so every unexpected input must degrade into a no-op or a rejected Result.
 */

const T0 = 1_000_000;

const q: Question = { id: 'q1', text: 'Q?', options: ['a', 'b'], correctIndex: 0 };
const one: PlayerRef = { id: 'p1', name: 'A', team: null };
const two: PlayerRef[] = [one, { id: 'p2', name: 'B', team: null }];

function config(patch: Partial<TriviaConfig> = {}): TriviaConfig {
  return triviaConfigSchema.parse({
    questionTimerSec: 20,
    shuffleQuestions: false,
    shuffleOptions: false,
    questionCount: 1,
    ...patch,
  });
}

function game(patch: Partial<TriviaConfig> = {}, refs: PlayerRef[] = [one]): TriviaState {
  const cfg = config(patch);
  const state = triviaModule.init(cfg, refs, createRng(1), T0);
  return loadQuestions(state, selectQuestions(cfg, [q], createRng(2)));
}

/** Unwraps a Result the test asserts must succeed. */
function unwrap(result: Result<TriviaState>): TriviaState {
  if (!result.ok) throw new Error('unexpected rejection: ' + result.code);
  return result.value;
}

function start(state: TriviaState): TriviaState {
  return unwrap(triviaModule.onFacilitator(state, { type: 'start' }));
}

function submit(state: TriviaState, playerId: string, optionIndex: number): TriviaState {
  return unwrap(
    triviaModule.onIntent(
      state,
      playerId,
      { type: 'answer', optionIndex },
      { serverTs: T0, effectiveTs: T0, rttMs: 0 },
    ),
  );
}

describe('clamp safety', () => {
  it('treats a NaN time fraction as zero rather than propagating NaN points', () => {
    expect(scoreCorrectAnswer(1000, Number.NaN, 20_000, true)).toBe(500);
  });
});

describe('empty games', () => {
  it('does not auto-lock when nobody has joined', () => {
    const state = start(game({}, []));
    // With no players the "everyone answered" condition never fires; the timer drives the game.
    expect(triviaModule.onTick(state, { now: T0 + 100 }).phase).toBe('question');
  });

  it('reports empty standings and a null-safe host view with no players', () => {
    const state = game({}, []);
    expect(triviaModule.standings(state)).toEqual([]);
    expect(triviaModule.hostView(state).data).toMatchObject({ answered: 0, total: 0 });
  });
});

describe('onTick with nothing to advance', () => {
  it('returns the same state when there is no deadline', () => {
    const intro = game();
    expect(triviaModule.onTick(intro, { now: T0 + 60_000 })).toBe(intro);
  });

  it('returns the same state once finished', () => {
    const finished = unwrap(triviaModule.onFacilitator(start(game()), { type: 'endGame' }));
    expect(triviaModule.onTick(finished, { now: T0 + 60_000 })).toBe(finished);
  });

  it('a paused game never advances, however long the pause lasts', () => {
    let state = start(game());
    state = unwrap(triviaModule.onFacilitator(state, { type: 'pause' }));
    state = triviaModule.onTick(state, { now: T0 + 1 });
    const later = triviaModule.onTick(state, { now: T0 + 60_000 });
    expect(later.pausedAt).not.toBeNull();
    expect(later.phase).toBe('question');
  });
});

describe('host view null-safety', () => {
  it('reports nulls before the first question exists', () => {
    const cfg = config();
    const host = triviaModule.hostView(triviaModule.init(cfg, [], createRng(1), T0)).data as Record<
      string,
      unknown
    >;
    expect(host.question).toBeNull();
    expect(host.distribution).toEqual([]);
    expect(host.fastestCorrectPlayerId).toBeNull();
    expect(host.correctIndex).toBeNull();
    expect(host.explanation).toBeNull();
  });

  it('omits the explanation when the question has none', () => {
    let state = start(game());
    state = submit(state, 'p1', 0);
    state = triviaModule.onTick(state, { now: (state.deadline ?? 0) + 1 });
    state = triviaModule.onTick(state, { now: (state.deadline ?? 0) + 1 });
    expect((triviaModule.hostView(state).data as { explanation: unknown }).explanation).toBeNull();
  });
});

describe('defensive answer handling', () => {
  it('drops an answer from a seat removed before the lock instead of crashing', () => {
    let state = start(game({}, two));
    state = submit(state, 'p1', 0);
    state = submit(state, 'p2', 0);
    const ghosted: TriviaState = { ...state, players: state.players.filter((p) => p.id !== 'p2') };
    const locked = triviaModule.onTick(ghosted, { now: (state.deadline ?? 0) + 1 });
    expect(locked.players).toHaveLength(1);
    expect(locked.players[0]?.score).toBe(1000);
  });

  it('rejects an answer when no question is loaded', () => {
    const broken: TriviaState = { ...start(game()), questions: [] };
    const result = triviaModule.onIntent(
      broken,
      'p1',
      { type: 'answer', optionIndex: 0 },
      { serverTs: T0, effectiveTs: T0, rttMs: 0 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NO_QUESTION');
  });

  it('a lock with no current question records no result', () => {
    const state: TriviaState = { ...start(game()), questions: [] };
    expect(triviaModule.onTick(state, { now: (state.deadline ?? 0) + 1 }).results).toHaveLength(0);
  });
});

describe('views with no current question', () => {
  it('player view falls back to nulls and empty options', () => {
    const state: TriviaState = { ...game(), questions: [] };
    const view = triviaModule.playerView(state, 'p1').data as Record<string, unknown>;
    expect(view.questionText).toBeNull();
    expect(view.options).toEqual([]);
  });

  it('both views fall back to a null answer index at reveal with no question', () => {
    const state: TriviaState = { ...game(), questions: [], phase: 'reveal' };
    expect(
      (triviaModule.hostView(state).data as { correctIndex: unknown }).correctIndex,
    ).toBeNull();
    expect(
      (triviaModule.playerView(state, 'p1').data as { correctIndex: unknown }).correctIndex,
    ).toBeNull();
  });
});

describe('unknown facilitator command', () => {
  it('is rejected rather than thrown', () => {
    const result = triviaModule.onFacilitator(game(), {
      type: 'teleport',
    } as unknown as Parameters<typeof triviaModule.onFacilitator>[1]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNSUPPORTED');
  });
});
