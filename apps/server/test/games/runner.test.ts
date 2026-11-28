import { describe, expect, it } from 'vitest';

import { createTriviaAdapter, loadSeedBank } from '../../src/games/adapters/trivia.js';
import { GameRunner } from '../../src/games/runner.js';
import type { Seat } from '../../src/games/types.js';

/**
 * The runner is the seam between the pure modules and the impure server, so these tests drive a real
 * trivia game through it rather than mocking the module.
 */

const seats: Seat[] = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
];

/** A controllable clock so the tick loop is deterministic. */
function makeRunner(opts: { onComplete?: (id: string) => void } = {}) {
  let now = 1_000_000;
  const runner = new GameRunner({
    now: () => now,
    adapters: [createTriviaAdapter(loadSeedBank())],
    ...(opts.onComplete ? { onComplete: opts.onComplete } : {}),
  });
  return {
    runner,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

const config = { questionCount: 2, questionTimerSec: 20, shuffleQuestions: true };

describe('starting a game', () => {
  it('creates a trivia game and exposes the intro view', () => {
    const { runner } = makeRunner();
    const started = runner.start('trivia', config, seats, { seed: 7 });
    expect(started.ok).toBe(true);
    expect(runner.activeGameId).toBe('trivia');
    const host = runner.viewFor(null, true);
    expect(host?.view).toBe('host');
    expect((host?.payload as { phase: string }).phase).toBe('intro');
  });

  it('refuses an unknown game id', () => {
    const { runner } = makeRunner();
    const result = runner.start('bluff', config, seats);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNKNOWN_GAME');
  });

  it('refuses to start a second game while one is running', () => {
    const { runner } = makeRunner();
    runner.start('trivia', config, seats, { seed: 1 });
    const second = runner.start('trivia', config, seats, { seed: 2 });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe('GAME_IN_PROGRESS');
  });

  it('allows a new game once the previous one has finished', () => {
    const { runner } = makeRunner();
    runner.start('trivia', config, seats, { seed: 1 });
    runner.facilitator({ type: 'endGame' });
    expect(runner.start('trivia', config, seats, { seed: 2 }).ok).toBe(true);
  });

  it('the same seed produces identical state', () => {
    const a = makeRunner();
    const b = makeRunner();
    a.runner.start('trivia', config, seats, { seed: 99 });
    b.runner.start('trivia', config, seats, { seed: 99 });
    expect(JSON.stringify(a.runner.current?.state)).toBe(JSON.stringify(b.runner.current?.state));
  });
});

describe('intents through the runner', () => {
  it('routes an answer to the module and reports rejection codes', () => {
    const { runner } = makeRunner();
    runner.start('trivia', config, seats, { seed: 3 });
    // Answering during intro is a wrong-phase rejection.
    const early = runner.intent('p1', { type: 'answer', optionIndex: 0 });
    expect(early.ok).toBe(false);
    if (!early.ok) expect(early.code).toBe('WRONG_PHASE');

    runner.facilitator({ type: 'start' });
    expect(runner.intent('p1', { type: 'answer', optionIndex: 0 }).ok).toBe(true);
    const again = runner.intent('p1', { type: 'answer', optionIndex: 1 });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('ALREADY_ANSWERED');
  });

  it('rejects intents when no game is running', () => {
    const { runner } = makeRunner();
    const result = runner.intent('p1', { type: 'answer', optionIndex: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NO_GAME');
  });

  it('compensates for round-trip time when timing an answer', () => {
    let now = 1_000_000;
    const runner = new GameRunner({
      now: () => now,
      adapters: [createTriviaAdapter(loadSeedBank())],
    });
    runner.start('trivia', { ...config, shuffleQuestions: false }, seats, { seed: 5 });
    runner.facilitator({ type: 'start' });

    // Answer 20 s into the window (the very end) but claim a 10 s RTT: the server should treat it as
    // having arrived 5 s earlier, which is inside the window and scores better.
    now += 20_000;
    expect(runner.intent('p1', { type: 'answer', optionIndex: 0 }, 10_000).ok).toBe(true);
    const state = runner.current?.state as {
      answers: Record<string, { timeRemainingMs: number; late: boolean }>;
    };
    expect(state.answers.p1?.late).toBe(false);
    expect(state.answers.p1?.timeRemainingMs).toBeCloseTo(5_000, -2);
  });
});

describe('the tick loop', () => {
  it('advances phases as time passes and finishes the game', () => {
    const completed: string[] = [];
    const { runner, advance } = makeRunner({ onComplete: (id) => completed.push(id) });
    runner.start('trivia', config, seats, { seed: 11 });
    runner.facilitator({ type: 'start' });

    const phases = new Set<string>();
    for (let i = 0; i < 200 && !runner.isFinished; i++) {
      advance(500);
      runner.tick();
      const payload = runner.viewFor(null, true)?.payload as { phase?: string } | undefined;
      if (payload?.phase) phases.add(payload.phase);
    }
    expect(runner.isFinished).toBe(true);
    expect(phases.has('question')).toBe(true);
    expect(phases.has('reveal')).toBe(true);
    expect(completed).toEqual(['trivia']);
    expect(runner.completedGames).toBe(1);
  });

  it('reports whether a tick changed anything', () => {
    const { runner, advance } = makeRunner();
    runner.start('trivia', config, seats, { seed: 4 });
    // Intro has no deadline, so a tick changes nothing.
    expect(runner.tick().changed).toBe(false);
    runner.facilitator({ type: 'start' });
    advance(100);
    expect(runner.tick().changed).toBe(false);
    advance(30_000);
    expect(runner.tick().changed).toBe(true);
  });

  it('fires onComplete only once per game', () => {
    const completed: string[] = [];
    const { runner } = makeRunner({ onComplete: (id) => completed.push(id) });
    runner.start('trivia', config, seats, { seed: 1 });
    runner.facilitator({ type: 'endGame' });
    runner.tick();
    runner.tick();
    expect(completed).toEqual(['trivia']);
  });

  it('ticking with no game is a no-op', () => {
    const { runner } = makeRunner();
    expect(runner.tick()).toEqual({ changed: false, finished: false });
  });
});

describe('views and standings', () => {
  it('gives players their own view and hosts the host view', () => {
    const { runner } = makeRunner();
    runner.start('trivia', config, seats, { seed: 8 });
    runner.facilitator({ type: 'start' });

    const host = runner.viewFor(null, true);
    const player = runner.viewFor('p1', false);
    expect(host?.view).toBe('host');
    expect(player?.view).toBe('player');
    // The host view carries the answer count; the player view carries their own selection.
    expect(host?.payload).toHaveProperty('answered');
    expect(player?.payload).toHaveProperty('selectedIndex');
  });

  it('returns null when there is no game', () => {
    const { runner } = makeRunner();
    expect(runner.viewFor('p1', false)).toBeNull();
    expect(runner.standings()).toEqual([]);
    expect(runner.summary(1, 0)).toBeNull();
  });

  it('builds a top-10 summary', () => {
    const { runner } = makeRunner();
    runner.start('trivia', config, seats, { seed: 2 });
    runner.facilitator({ type: 'endGame' });
    const summary = runner.summary(1, 5_000);
    expect(summary?.gameId).toBe('trivia');
    expect(summary?.round).toBe(1);
    expect(summary?.top).toHaveLength(2);
  });
});

describe('late joins', () => {
  it('adds a seat mid-game and reports false with no game', () => {
    const { runner } = makeRunner();
    expect(runner.addPlayer({ id: 'p9', name: 'Z', team: null })).toBe(false);

    runner.start('trivia', config, seats, { seed: 6 });
    expect(runner.addPlayer({ id: 'p9', name: 'Z', team: null })).toBe(true);
    expect(runner.standings().map((s) => s.playerId)).toContain('p9');
  });

  it('removing a player is a documented no-op', () => {
    const { runner } = makeRunner();
    runner.start('trivia', config, seats, { seed: 6 });
    expect(runner.removePlayer()).toBe(false);
  });
});

describe('reset', () => {
  it('clears the active game', () => {
    const { runner } = makeRunner();
    runner.start('trivia', config, seats, { seed: 1 });
    runner.reset();
    expect(runner.current).toBeNull();
    expect(runner.activeGameId).toBeNull();
  });
});

describe('seed bank loading', () => {
  it('loads and caches the shipped pack', () => {
    const first = loadSeedBank();
    const second = loadSeedBank();
    expect(first).toHaveLength(30);
    expect(second).toBe(first);
  });
});
