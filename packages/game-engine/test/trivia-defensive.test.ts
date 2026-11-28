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

/**
 * Fallbacks that only a corrupt or adversarial state can reach. Each one is a place where the module
 * could throw; because the server ticks the game inside the room loop, a throw would take down every
 * player in that room, so these paths must degrade quietly.
 */

const T0 = 1_000_000;

const q: Question = { id: 'q1', text: 'Q?', options: ['a', 'b'], correctIndex: 0 };
const one: PlayerRef = { id: 'p1', name: 'A', team: null };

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

function unwrap(result: Result<TriviaState>): TriviaState {
  if (!result.ok) throw new Error('unexpected rejection: ' + result.code);
  return result.value;
}

const start = (state: TriviaState): TriviaState =>
  unwrap(triviaModule.onFacilitator(state, { type: 'start' }));

const submit = (state: TriviaState, playerId: string, optionIndex: number): TriviaState =>
  unwrap(
    triviaModule.onIntent(
      state,
      playerId,
      { type: 'answer', optionIndex },
      { serverTs: T0, effectiveTs: T0, rttMs: 0 },
    ),
  );

describe('shuffling fallback', () => {
  it('keeps the declared index when the correct answer is not in the permutation', () => {
    // Only reachable with a corrupt question whose correctIndex is outside its own options.
    const corrupt: Question = { ...q, correctIndex: 5 };
    const [prepared] = selectQuestions(config({ shuffleOptions: true }), [corrupt], createRng(3));
    // The declared index survives so a bad pack fails loudly at reveal rather than silently scoring 0.
    expect(prepared?.answerIndex).toBe(5);
  });
});

describe('missing deadline', () => {
  it('treats an absent clock as zero time remaining', () => {
    const state: TriviaState = { ...start(game()), deadline: null };
    expect(submit(state, 'p1', 0).answers.p1?.timeRemainingMs).toBe(0);
  });
});

describe('resume bookkeeping', () => {
  it('refuses a second resume while one is still queued', () => {
    const paused = triviaModule.onTick(
      unwrap(triviaModule.onFacilitator(start(game()), { type: 'pause' })),
      { now: T0 + 500 },
    );
    const queued = unwrap(triviaModule.onFacilitator(paused, { type: 'resume' }));
    expect(triviaModule.onFacilitator(queued, { type: 'resume' }).ok).toBe(false);
  });

  it('resuming a phase with no deadline keeps it untimed', () => {
    const untimed: TriviaState = { ...start(game()), pausedAt: T0, deadline: null };
    const resumed = triviaModule.onTick({ ...untimed, resumeRequestedAt: 0 }, { now: T0 + 1_000 });
    expect(resumed.deadline).toBeNull();
  });

  it('resuming a state that is not paused just clears the request', () => {
    const state: TriviaState = { ...start(game()), pausedAt: null, resumeRequestedAt: 0 };
    const ticked = triviaModule.onTick(state, { now: T0 + 1_000 });
    expect(ticked.resumeRequestedAt).toBeNull();
    expect(ticked.phase).toBe('question');
  });
});

describe('leaderboard rank fallback', () => {
  it('assigns a rank to every player who answered', () => {
    let state = start(game());
    state = submit(state, 'p1', 0);
    state = triviaModule.onTick(state, { now: (state.deadline ?? 0) + 1 });
    expect(state.players[0]?.lastRank).toBe(1);
  });
});
