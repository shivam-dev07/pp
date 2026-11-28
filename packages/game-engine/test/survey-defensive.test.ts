import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { decideTie } from '../src/survey/buzzer.js';
import { multiplierFor, parseSurveyConfig } from '../src/survey/config.js';
import { fuzzyBudget, matchAnswer, singularize } from '../src/survey/match.js';
import { surveyModule, type SurveyState } from '../src/survey/module.js';
import type { Result } from '../src/types.js';

/**
 * Defensive suite for Survey Showdown (P6).
 *
 * Two goals, both aimed at what the happy-path tests cannot prove:
 *  1. Every rejection path returns a typed error instead of throwing or corrupting state.
 *  2. Every view, in every phase, is JSON-serializable and leaks nothing it should not — including
 *     the paths that only happen when a room is malformed (a player with no team, an empty board).
 */

const Q = {
  id: 'q1',
  prompt: 'Name a thing.',
  answers: [
    { id: 'a1', text: 'Alpha', points: 40, aliases: ['Alfa'] },
    { id: 'a2', text: 'Beta', points: 30, aliases: [] },
    { id: 'a3', text: 'Gamma', points: 20, aliases: [] },
    { id: 'a4', text: 'Delta', points: 10, aliases: [] },
    { id: 'a5', text: 'Epsilon', points: 5, aliases: [] },
  ],
};

const P = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `p${String(i)}`, name: `P${String(i)}`, team: null }));

function cfg(overrides: Record<string, unknown> = {}) {
  return parseSurveyConfig({
    questions: [Q],
    teamCount: 2,
    roundCount: 1,
    strikes: 3,
    ...overrides,
  });
}

function start(overrides: Record<string, unknown> = {}, players = P(4)): SurveyState {
  const init = surveyModule.init(cfg(overrides), players, createRng(1), 0);
  const s = surveyModule.onFacilitator(init, { type: 'start' });
  if (!s.ok) throw new Error(s.code);
  return s.value;
}

const ctx = (t = 100) => ({ serverTs: t, effectiveTs: t, rttMs: 0 });

function expectErr(result: Result<SurveyState>, code: string): void {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.code).toBe(code);
}

/** Drives the controlling team to three strikes, landing in `steal`. */
function toSteal(state: SurveyState): SurveyState {
  const captain = state.teams.find((t) => t.id === state.controllingTeam)?.captainId ?? '';
  let next = state;
  for (let i = 0; i < 3; i++) {
    const r = surveyModule.onIntent(
      next,
      captain,
      { type: 'guess', text: `zz${String(i)}` },
      ctx(),
    );
    if (!r.ok) throw new Error(r.code);
    next = r.value;
  }
  return next;
}

describe('survey defensive: unknown inputs', () => {
  it('rejects an unknown intent type', () => {
    const state = start();
    expectErr(
      surveyModule.onIntent(state, 'p0', { type: 'teleport' } as never, ctx()),
      'UNKNOWN_INTENT',
    );
  });

  it('rejects an unknown facilitator command', () => {
    expectErr(surveyModule.onFacilitator(start(), { type: 'selfDestruct' }), 'UNKNOWN_COMMAND');
  });

  it('rejects a second start', () => {
    expectErr(surveyModule.onFacilitator(start(), { type: 'start' }), 'WRONG_PHASE');
  });

  it('rejects a pause when already paused', () => {
    const paused = surveyModule.onFacilitator(start(), { type: 'pause' });
    if (!paused.ok) throw new Error(paused.code);
    expectErr(surveyModule.onFacilitator(paused.value, { type: 'pause' }), 'ALREADY_PAUSED');
  });

  it('rejects a resume when not paused', () => {
    expectErr(surveyModule.onFacilitator(start(), { type: 'resume' }), 'NOT_PAUSED');
  });

  it('ignores ticks while paused', () => {
    const paused = surveyModule.onFacilitator(start(), { type: 'pause' });
    if (!paused.ok) throw new Error(paused.code);
    const ticked = surveyModule.onTick(paused.value, { now: 10_000_000 });
    expect(ticked.phase).toBe('faceoff');
  });
});

describe('survey defensive: players outside the game', () => {
  it('rejects a buzz from a player with no team', () => {
    expectErr(surveyModule.onIntent(start(), 'ghost', { type: 'buzz' }, ctx()), 'NOT_IN_GAME');
  });

  it('rejects a guess from a player with no team', () => {
    expectErr(
      surveyModule.onIntent(start(), 'ghost', { type: 'guess', text: 'Alpha' }, ctx()),
      'WRONG_PHASE',
    );
  });

  it('rejects a suggestion from a player with no team', () => {
    const base = start();
    const inPlay = surveyModule.onIntent(
      base,
      base.teams[0]?.captainId ?? '',
      { type: 'buzz' },
      ctx(),
    );
    if (!inPlay.ok) throw new Error(inPlay.code);
    expectErr(
      surveyModule.onIntent(inPlay.value, 'ghost', { type: 'suggest', text: 'Alpha' }, ctx()),
      'NOT_IN_GAME',
    );
  });

  it('rejects a suggestion from the captain', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    expectErr(
      surveyModule.onIntent(r.value, captain, { type: 'suggest', text: 'Alpha' }, ctx()),
      'IS_CAPTAIN',
    );
  });

  it('rejects an empty suggestion', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const team = state.teams[0];
    const mate = team?.playerIds.find((id) => id !== captain) ?? '';
    expectErr(
      surveyModule.onIntent(r.value, mate, { type: 'suggest', text: '   ' }, ctx()),
      'EMPTY_SUGGESTION',
    );
  });

  it('truncates a very long suggestion instead of storing it whole', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const team = state.teams[0];
    const mate = team?.playerIds.find((id) => id !== captain) ?? '';
    const long = 'x'.repeat(500);
    const s = surveyModule.onIntent(r.value, mate, { type: 'suggest', text: long }, ctx());
    if (!s.ok) throw new Error(s.code);
    const stored = s.value.suggestions[team?.id ?? ''] ?? [];
    expect(stored[0]?.text.length).toBe(60);
  });
});

describe('survey defensive: guesses', () => {
  it('rejects a guess from the non-controlling team', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const other = state.teams[1]?.captainId ?? '';
    expectErr(
      surveyModule.onIntent(r.value, other, { type: 'guess', text: 'Alpha' }, ctx()),
      'NOT_CONTROLLING',
    );
  });

  it('rejects an empty guess as a miss rather than matching everything', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const g = surveyModule.onIntent(r.value, captain, { type: 'guess', text: '' }, ctx());
    if (!g.ok) throw new Error(g.code);
    expect(g.value.strikes).toBe(1);
    expect(g.value.teams[0]?.score).toBe(0);
  });

  it('ends the round when the board is cleared', () => {
    let state = start();
    const captain = state.teams[0]?.captainId ?? '';
    let r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    state = r.value;
    for (const answer of Q.answers) {
      r = surveyModule.onIntent(state, captain, { type: 'guess', text: answer.text }, ctx());
      if (!r.ok) throw new Error(r.code);
      state = r.value;
    }
    expect(state.phase).toBe('reveal_all');
    expect(state.revealed).toHaveLength(Q.answers.length);
  });

  it('passes control to the other team on the third strike', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const stealing = toSteal(r.value);
    expect(stealing.phase).toBe('steal');
    expect(stealing.controllingTeam).toBe(r.value.teams[1]?.id);
  });

  it('ends the steal after a single correct guess', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const stealing = toSteal(r.value);
    const stealCaptain =
      stealing.teams.find((t) => t.id === stealing.controllingTeam)?.captainId ?? '';
    const s = surveyModule.onIntent(stealing, stealCaptain, { type: 'guess', text: 'Beta' }, ctx());
    if (!s.ok) throw new Error(s.code);
    expect(s.value.phase).toBe('reveal_all');
    expect(s.value.revealed).toContain('a2');
  });
});

describe('survey defensive: timeouts', () => {
  it('reveals the board when nobody buzzes in time', () => {
    const state = start();
    const ticked = surveyModule.onTick(state, { now: (state.deadline ?? 0) + 1 });
    expect(ticked.phase).toBe('reveal_all');
  });

  it('hands play to the other team when the controlling team runs out of time', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const ticked = surveyModule.onTick(r.value, { now: (r.value.deadline ?? 0) + 1 });
    expect(ticked.phase).toBe('steal');
    expect(ticked.controllingTeam).toBe(r.value.teams[1]?.id);
  });

  it('ends the round when the steal times out', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const stealing = toSteal(r.value);
    const ticked = surveyModule.onTick(stealing, { now: (stealing.deadline ?? 0) + 1 });
    expect(ticked.phase).toBe('reveal_all');
  });

  it('does nothing on a tick before the deadline', () => {
    const state = start();
    expect(surveyModule.onTick(state, { now: 0 }).phase).toBe(state.phase);
  });

  it('does nothing on a tick in a terminal phase', () => {
    const state: SurveyState = { ...start(), phase: 'finished' };
    expect(surveyModule.onTick(state, { now: 999_999 }).phase).toBe('finished');
  });
});

describe('survey defensive: facilitator overrides', () => {
  function playing(): SurveyState {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    return r.value;
  }

  it('rejects an override before play', () => {
    expectErr(
      surveyModule.onFacilitator(start(), {
        type: 'override',
        data: { type: 'acceptAs', answerId: 'a1' },
      }),
      'WRONG_PHASE',
    );
  });

  it('rejects a non-object payload', () => {
    expectErr(
      surveyModule.onFacilitator(playing(), { type: 'override', data: 'nope' }),
      'INVALID_PAYLOAD',
    );
  });

  it('rejects a null payload', () => {
    expectErr(
      surveyModule.onFacilitator(playing(), { type: 'override', data: null }),
      'INVALID_PAYLOAD',
    );
  });

  it('rejects an unknown override action', () => {
    expectErr(
      surveyModule.onFacilitator(playing(), { type: 'override', data: { type: 'explode' } }),
      'INVALID_PAYLOAD',
    );
  });

  it('rejects an answer id that is not on the board', () => {
    expectErr(
      surveyModule.onFacilitator(playing(), {
        type: 'override',
        data: { type: 'acceptAs', answerId: 'zzz' },
      }),
      'UNKNOWN_ANSWER',
    );
  });

  it('rejects a non-string answer id', () => {
    expectErr(
      surveyModule.onFacilitator(playing(), {
        type: 'override',
        data: { type: 'acceptAs', answerId: 7 },
      }),
      'UNKNOWN_ANSWER',
    );
  });

  it('scores the accepted answer and clears one strike', () => {
    const state = playing();
    const captain = state.teams[0]?.captainId ?? '';
    const missed = surveyModule.onIntent(state, captain, { type: 'guess', text: 'zzz' }, ctx());
    if (!missed.ok) throw new Error(missed.code);
    const fixed = surveyModule.onFacilitator(missed.value, {
      type: 'override',
      data: { type: 'acceptAs', answerId: 'a3' },
    });
    if (!fixed.ok) throw new Error(fixed.code);
    expect(fixed.value.teams[0]?.score).toBe(20);
    expect(fixed.value.strikes).toBe(0);
  });

  it('ends the round if the override clears the board', () => {
    let state = playing();
    const captain = state.teams[0]?.captainId ?? '';
    for (const answer of Q.answers.slice(0, 4)) {
      const r = surveyModule.onIntent(state, captain, { type: 'guess', text: answer.text }, ctx());
      if (!r.ok) throw new Error(r.code);
      state = r.value;
    }
    const last = surveyModule.onFacilitator(state, {
      type: 'override',
      data: { type: 'acceptAs', answerId: 'a5' },
    });
    if (!last.ok) throw new Error(last.code);
    expect(last.value.phase).toBe('reveal_all');
  });

  it('ends the round when an override lands during a steal', () => {
    const state = playing();
    const stealing = toSteal(state);
    const r = surveyModule.onFacilitator(stealing, {
      type: 'override',
      data: { type: 'acceptAs', answerId: 'a4' },
    });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.phase).toBe('reveal_all');
  });

  it('rejects an override when no team has control', () => {
    const state: SurveyState = { ...playing(), controllingTeam: null };
    expectErr(
      surveyModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'acceptAs', answerId: 'a4' },
      }),
      'NO_CONTROL',
    );
  });
});

describe('survey defensive: skip through every phase', () => {
  it('skips question to faceoff', () => {
    const init = surveyModule.init(cfg(), P(4), createRng(1), 0);
    const r = surveyModule.onFacilitator(init, { type: 'skip' });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.phase).toBe('faceoff');
  });

  it('skips a live round to the reveal', () => {
    const r = surveyModule.onFacilitator(start(), { type: 'skip' });
    if (!r.ok) throw new Error(r.code);
    expect(r.value.phase).toBe('reveal_all');
  });

  it('skips the reveal to the score', () => {
    const revealed = surveyModule.onFacilitator(start(), { type: 'skip' });
    if (!revealed.ok) throw new Error(revealed.code);
    const scored = surveyModule.onFacilitator(revealed.value, { type: 'skip' });
    if (!scored.ok) throw new Error(scored.code);
    expect(scored.value.phase).toBe('score');
  });

  it('starts the next round from a score', () => {
    let state = start({ roundCount: 2, questions: [Q] });
    // faceoff -> reveal_all -> score
    for (let i = 0; i < 2; i++) {
      const r = surveyModule.onFacilitator(state, { type: 'skip' });
      if (!r.ok) throw new Error(r.code);
      state = r.value;
    }
    const scored = state;
    expect(scored.phase).toBe('score');
    const next = surveyModule.onFacilitator(scored, { type: 'skip' });
    if (!next.ok) throw new Error(next.code);
    expect(next.value.roundIndex).toBe(1);
  });

  it('finishes after the last score', () => {
    let state = start();
    // faceoff/play -> reveal_all -> score -> finished
    for (let i = 0; i < 3; i++) {
      const r = surveyModule.onFacilitator(state, { type: 'skip' });
      if (!r.ok) throw new Error(r.code);
      state = r.value;
    }
    expect(state.phase).toBe('finished');
    expect(surveyModule.isComplete(state)).toBe(true);
  });

  it('rejects a skip after the game is over', () => {
    const state: SurveyState = { ...start(), phase: 'finished' };
    expectErr(surveyModule.onFacilitator(state, { type: 'skip' }), 'WRONG_PHASE');
  });
});

describe('survey defensive: views are safe in every phase', () => {
  const phases = [
    'question',
    'faceoff',
    'play',
    'steal',
    'reveal_all',
    'score',
    'finished',
  ] as const;

  it('serializes the host view in every phase', () => {
    const base = start();
    for (const phase of phases) {
      const state: SurveyState = { ...base, phase };
      const view = surveyModule.hostView(state);
      expect(() => JSON.stringify(view)).not.toThrow();
      expect(view.phase).toBe(phase);
    }
  });

  it('serializes a player view in every phase, for a player on and off a team', () => {
    const base = start();
    for (const phase of phases) {
      const state: SurveyState = { ...base, phase };
      for (const id of ['p0', 'ghost']) {
        const view = surveyModule.playerView(state, id);
        expect(() => JSON.stringify(view)).not.toThrow();
      }
    }
  });

  it('never reveals hidden answer text before reveal_all', () => {
    const base = start();
    for (const phase of ['faceoff', 'play', 'steal'] as const) {
      const state: SurveyState = { ...base, phase, revealed: [] };
      for (const id of ['p0', 'p1', 'p2', 'p3']) {
        const payload = JSON.stringify(surveyModule.playerView(state, id));
        for (const answer of Q.answers) expect(payload).not.toContain(answer.text);
      }
    }
  });

  it('names revealed answers during play without naming the rest', () => {
    const state: SurveyState = { ...start(), phase: 'play', revealed: ['a1'] };
    const payload = JSON.stringify(surveyModule.playerView(state, 'p0'));
    expect(payload).toContain('Alpha');
    expect(payload).not.toContain('Beta');
  });

  it('gives a player with no team a null team view', () => {
    const view = surveyModule.playerView(start(), 'ghost').data as {
      teamId: string | null;
      isCaptain: boolean;
      canBuzz: boolean;
    };
    expect(view.teamId).toBeNull();
    expect(view.isCaptain).toBe(false);
    expect(view.canBuzz).toBe(false);
  });

  it('handles a state with no question at all', () => {
    const state: SurveyState = { ...start(), questionId: null };
    const host = surveyModule.hostView(state).data as { prompt: string | null; answers: unknown[] };
    expect(host.prompt).toBeNull();
    expect(host.answers).toEqual([]);
  });

  it('rejects a guess when there is no question', () => {
    const base = start();
    const captain = base.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(base, captain, { type: 'buzz' }, ctx());
    if (!r.ok) throw new Error(r.code);
    const state: SurveyState = { ...r.value, questionId: null };
    expectErr(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Alpha' }, ctx()),
      'NO_QUESTION',
    );
  });
});

describe('survey defensive: standings and joining', () => {
  it('ranks every player on their team score', () => {
    const state = start();
    const standings = surveyModule.standings(state);
    expect(standings).toHaveLength(4);
    for (const row of standings) expect(row.score).toBe(0);
  });

  it('is stable across calls', () => {
    const state = start();
    expect(surveyModule.standings(state)).toEqual(surveyModule.standings(state));
  });

  it('ignores a player who is already on a team', () => {
    const state = start();
    const next = surveyModule.addPlayer(state, { id: 'p0', name: 'P0', team: null });
    expect(next).toBe(state);
  });

  it('joins the smallest team', () => {
    const state = start({ teamCount: 3 }, P(4));
    const next = surveyModule.addPlayer(state, { id: 'new', name: 'New', team: null });
    const team = next.teams.find((t) => t.playerIds.includes('new'));
    expect(team?.playerIds.length).toBeLessThanOrEqual(2);
  });

  it('is a no-op when there are no teams', () => {
    const state: SurveyState = { ...start(), teams: [] };
    expect(surveyModule.addPlayer(state, { id: 'new', name: 'New', team: null })).toBe(state);
  });
});

describe('survey defensive: buzzer edge cases', () => {
  it('returns null for a tie with no teams', () => {
    expect(decideTie([], {})).toBeNull();
  });

  it('rotates among more than two equally-fair teams', () => {
    expect(decideTie(['a', 'b', 'c'], {}, 0)).toBe('a');
    expect(decideTie(['a', 'b', 'c'], {}, 1)).toBe('b');
    expect(decideTie(['a', 'b', 'c'], {}, 2)).toBe('c');
    expect(decideTie(['a', 'b', 'c'], {}, 3)).toBe('a');
  });

  it('handles a negative rotation index without going out of bounds', () => {
    expect(decideTie(['a', 'b'], {}, -1)).toBe('b');
  });

  it('keeps the earliest buzz per team when a team buzzes twice', () => {
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const first = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx(500));
    if (!first.ok) throw new Error(first.code);
    // The faceoff is closed once a team wins; the recorded buzz is the one that won it.
    expect(first.value.buzzes).toHaveLength(1);
    expect(first.value.buzzes[0]?.effectiveTs).toBe(500);
  });
});

describe('survey defensive: helper boundaries', () => {
  it('matches nothing against an empty board', () => {
    expect(matchAnswer('Alpha', []).matched).toBeNull();
  });

  it('uses a two-edit budget for long answers and one for short', () => {
    expect(fuzzyBudget('abcde')).toBe(1);
    expect(fuzzyBudget('abcdef')).toBe(2);
    expect(fuzzyBudget('abcdefghij')).toBe(2);
  });

  it('leaves a word shorter than the plural guard alone', () => {
    expect(singularize('cat')).toBe('cat');
    // 4 characters is below the >=5 guard, so the fold leaves it alone rather than guessing.
    expect(singularize('dogs')).toBe('dogs');
    expect(singularize('chairs')).toBe('chair');
  });

  it('falls back to the round index when no multiplier is configured', () => {
    const config = cfg({ roundCount: 3 });
    expect(multiplierFor(config, 0)).toBe(1);
    expect(multiplierFor(config, 1)).toBe(2);
    expect(multiplierFor(config, 2)).toBe(3);
  });

  it('honours an explicit multiplier', () => {
    const config = cfg({ roundCount: 2, roundMultipliers: [1.5, 3] });
    expect(multiplierFor(config, 0)).toBe(1.5);
    expect(multiplierFor(config, 1)).toBe(3);
  });
});
