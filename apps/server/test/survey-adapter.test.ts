import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import {
  SURVEY_SEED_PATH,
  createSurveyAdapter,
  loadSurveyPack,
  selectQuestions,
} from '../src/games/adapters/survey.js';
import { GameRunner } from '../src/games/runner.js';
import type { Seat } from '../src/games/types.js';

/**
 * Adapter tests for Survey Showdown (P6).
 *
 * The seam being tested: the on-disk pack loads and validates, host settings are checked *before*
 * the pack is dealt, a bad setting is reported as an invalid config rather than thrown, and a game
 * started through the runner reaches a playable state with teams and captains.
 */

const SEATS: Seat[] = Array.from({ length: 6 }, (_, i) => ({
  id: `s${String(i)}`,
  name: `Player ${String(i)}`,
  team: null,
}));

describe('survey adapter: question pack', () => {
  it('loads the shipped pack', () => {
    const pack = loadSurveyPack();
    expect(pack.length).toBeGreaterThanOrEqual(15);
    const first = pack[0];
    expect(first?.id.length).toBeGreaterThan(0);
    expect(first?.prompt.length).toBeGreaterThan(0);
    expect(first?.answers.length).toBeGreaterThanOrEqual(5);
  });

  it('rejects a pack that is not a non-empty array', () => {
    // The pack schema is applied by `loadSurveyPack`; a malformed file must fail loudly at startup.
    expect(() => selectQuestions([], 1, createRng(1))).toThrow();
  });

  it('points at the tracked seed file', () => {
    expect(SURVEY_SEED_PATH.pathname.endsWith('/scripts/seeds/survey.json')).toBe(true);
  });
});

describe('survey adapter: question selection', () => {
  it('deals the requested number of questions', () => {
    const pack = loadSurveyPack();
    expect(selectQuestions(pack, 3, createRng(1))).toHaveLength(3);
  });

  it('is deterministic for a seed', () => {
    const pack = loadSurveyPack();
    const a = selectQuestions(pack, 4, createRng(42));
    const b = selectQuestions(pack, 4, createRng(42));
    expect(a.map((q) => q.id)).toEqual(b.map((q) => q.id));
  });

  it('differs across seeds', () => {
    const pack = loadSurveyPack();
    const a = selectQuestions(pack, 4, createRng(1)).map((q) => q.id);
    const b = selectQuestions(pack, 4, createRng(99)).map((q) => q.id);
    expect(a).not.toEqual(b);
  });

  it('wraps when asked for more questions than the pack holds', () => {
    const pack = loadSurveyPack();
    expect(selectQuestions(pack, pack.length + 3, createRng(1))).toHaveLength(pack.length + 3);
  });
});

describe('survey adapter: config validation', () => {
  it('accepts a minimal host config', () => {
    const adapter = createSurveyAdapter();
    const { state } = adapter.create({}, SEATS, createRng(1), 0);
    expect(state).toBeTruthy();
  });

  it('rejects an out-of-range team count without throwing', () => {
    const runner = new GameRunner({ adapters: [createSurveyAdapter()], now: () => 1000 });
    const result = runner.start('survey', { teamCount: 9 }, SEATS, { seed: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_GAME_CONFIG');
    expect(runner.current).toBeNull();
  });

  it('rejects a non-integer round count', () => {
    const runner = new GameRunner({ adapters: [createSurveyAdapter()], now: () => 1000 });
    const result = runner.start('survey', { roundCount: 1.5 }, SEATS, { seed: 1 });
    expect(result.ok).toBe(false);
  });

  it('does not accept questions from the room config', () => {
    // The pack is server-side; a client cannot inject a board it has written.
    const adapter = createSurveyAdapter();
    const { state } = adapter.create(
      { questions: [{ id: 'x', prompt: 'injected?', answers: [] }] },
      SEATS,
      createRng(1),
      0,
    );
    expect(JSON.stringify(state)).not.toContain('injected');
  });
});

describe('survey adapter: through the runner', () => {
  it('starts and balances teams', () => {
    const runner = new GameRunner({ adapters: [createSurveyAdapter()], now: () => 1000 });
    const started = runner.start('survey', { teamCount: 3, roundCount: 2 }, SEATS, { seed: 7 });
    expect(started.ok).toBe(true);
    const state = runner.current?.state as { teams: { playerIds: string[] }[] };
    expect(state.teams).toHaveLength(3);
    const total = state.teams.reduce((n, t) => n + t.playerIds.length, 0);
    expect(total).toBe(SEATS.length);
  });

  it('exposes a host view with teams and a prompt', () => {
    const runner = new GameRunner({ adapters: [createSurveyAdapter()], now: () => 1000 });
    runner.start('survey', { roundCount: 1 }, SEATS, { seed: 3 });
    const view = runner.viewFor(null, true);
    const data = view?.payload as { teams: unknown[]; prompt: string | null };
    expect(data.teams).toHaveLength(2);
    expect(typeof data.prompt).toBe('string');
  });

  it('exposes a per-player view naming their own team', () => {
    const runner = new GameRunner({ adapters: [createSurveyAdapter()], now: () => 1000 });
    runner.start('survey', { roundCount: 1 }, SEATS, { seed: 3 });
    const view = runner.viewFor('s0', false);
    const data = view?.payload as { teamId: string | null; teamName: string | null };
    expect(data.teamId).not.toBeNull();
    expect(data.teamName).not.toBeNull();
  });

  it('never sends hidden answer text to a player before the reveal', () => {
    const runner = new GameRunner({ adapters: [createSurveyAdapter()], now: () => 1000 });
    runner.start('survey', { roundCount: 1 }, SEATS, { seed: 3 });
    const state = runner.current?.state as {
      questionId: string;
      revealed: string[];
    };
    const pack = loadSurveyPack();
    const question = pack.find((q) => q.id === state.questionId);
    if (!question) throw new Error('question not found');
    for (const seat of SEATS) {
      const payload = JSON.stringify(runner.viewFor(seat.id, false));
      for (const answer of question.answers) {
        if (state.revealed.includes(answer.id)) continue;
        expect(payload, `${seat.id} saw "${answer.text}"`).not.toContain(answer.text);
      }
    }
  });

  it('adds a mid-game player to the smallest team', () => {
    const runner = new GameRunner({ adapters: [createSurveyAdapter()], now: () => 1000 });
    runner.start('survey', { teamCount: 2 }, SEATS.slice(0, 5), { seed: 4 });
    const before = runner.current?.state as { teams: { id: string; playerIds: string[] }[] };
    const sizes = before.teams.map((t) => t.playerIds.length);
    runner.addPlayer({ id: 'late', name: 'Late', team: null });
    const after = runner.current?.state as { teams: { id: string; playerIds: string[] }[] };
    const added = after.teams.find((t) => t.playerIds.includes('late'));
    expect(added).toBeTruthy();
    // It joined a team that was at the minimum size, so the board stays balanced.
    expect(added?.playerIds.length).toBeLessThanOrEqual(Math.min(...sizes) + 1);
  });
});
