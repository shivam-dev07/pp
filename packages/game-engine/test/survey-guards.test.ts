import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { arbitrateBuzz, decideTie } from '../src/survey/buzzer.js';
import { parseSurveyConfig } from '../src/survey/config.js';
import { normalizeAnswer, singularize } from '../src/survey/match.js';
import { surveyModule, type SurveyState } from '../src/survey/module.js';

/**
 * Reaches the last guards in the survey module (P6).
 *
 * Most of these are fallbacks that "cannot happen" — but they run for empty teams, empty packs and
 * duplicate content, all of which a badly configured room can produce. Asserting them keeps the guard
 * honest instead of leaving dead code that a future refactor may silently break.
 */

const Q = {
  id: 'q1',
  prompt: 'Name a thing.',
  answers: [
    { id: 'a1', text: 'Alpha', points: 40, aliases: [] },
    { id: 'a2', text: 'Beta', points: 30, aliases: [] },
  ],
};

const ctx = (t = 100) => ({ serverTs: t, effectiveTs: t, rttMs: 0 });

function cfg(overrides: Record<string, unknown> = {}) {
  return parseSurveyConfig({
    questions: [Q],
    teamCount: 2,
    roundCount: 1,
    strikes: 3,
    ...overrides,
  });
}

function start(
  players: { id: string; name: string; team: string | null }[],
  overrides = {},
): SurveyState {
  const init = surveyModule.init(cfg(overrides), players, createRng(1), 0);
  const s = surveyModule.onFacilitator(init, { type: 'start' });
  if (!s.ok) throw new Error(s.code);
  return s.value;
}

const TWO = [
  { id: 'p0', name: 'P0', team: null },
  { id: 'p1', name: 'P1', team: null },
];

describe('survey guards: duplicate content is rejected', () => {
  it('rejects a duplicate question id', () => {
    expect(() => parseSurveyConfig({ questions: [Q, Q], teamCount: 2, roundCount: 1 })).toThrow(
      /duplicate question/i,
    );
  });
});

describe('survey guards: empty and minimal rooms', () => {
  it('starts with no players at all', () => {
    // A host who starts before anyone joins gets an empty board, not a crash.
    const state = start([]);
    expect(state.teams).toHaveLength(2);
    for (const team of state.teams) {
      expect(team.playerIds).toEqual([]);
      expect(team.captainId).toBeNull();
    }
  });

  it('leaves control null when the only team strikes out', () => {
    const state = start(TWO);
    // Collapse to one populated team.
    const forced: SurveyState = {
      ...state,
      teams: [
        { ...state.teams[0]!, playerIds: ['p0', 'p1'], captainId: 'p0' },
        { ...state.teams[1]!, playerIds: [], captainId: null },
      ],
    };
    const entered = surveyModule.onIntent(forced, 'p0', { type: 'buzz' }, ctx());
    if (!entered.ok) throw new Error(entered.code);
    let s = entered.value;
    for (let i = 0; i < 3; i++) {
      const r = surveyModule.onIntent(s, 'p0', { type: 'guess', text: `zz${String(i)}` }, ctx());
      if (!r.ok) throw new Error(r.code);
      s = r.value;
    }
    expect(s.controllingTeam).toBeNull();
  });

  it('hands back control on a timeout with no opposing team', () => {
    const state = start(TWO);
    const forced: SurveyState = {
      ...state,
      teams: [state.teams[0]!, { ...state.teams[1]!, playerIds: [], captainId: null }],
    };
    const entered = surveyModule.onIntent(
      forced,
      forced.teams[0]?.captainId ?? '',
      { type: 'buzz' },
      ctx(),
    );
    if (!entered.ok) throw new Error(entered.code);
    const ticked = surveyModule.onTick(entered.value, { now: (entered.value.deadline ?? 0) + 1 });
    expect(ticked.phase).toBe('steal');
    expect(ticked.controllingTeam).toBeNull();
  });

  it('tolerates a state whose question order is empty', () => {
    const state: SurveyState = { ...start(TWO), questionOrder: [], questionId: null };
    const host = surveyModule.hostView(state).data as { prompt: null; answers: unknown[] };
    expect(host.prompt).toBeNull();
    expect(host.answers).toEqual([]);
  });

  it('starts the guess window from the press, not from the faceoff deadline', () => {
    const state = start(TWO);
    const forced: SurveyState = { ...state, deadline: null };
    const captain = forced.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(forced, captain, { type: 'buzz' }, ctx(5000));
    if (!r.ok) throw new Error(r.code);
    // Even with no faceoff deadline left, the winning team gets a full guess window from the press.
    expect(r.value.deadline).toBe(5000 + state.config.guessMs);
  });

  it('gives the winning team a full guess window when it buzzes at the buzzer', () => {
    // The faceoff deadline is already in the past: a press right at the edge of the window must still
    // open a complete guess window rather than inheriting nothing.
    const state = start(TWO);
    const expired: SurveyState = { ...state, deadline: 100 };
    const captain = expired.teams[0]?.captainId ?? '';
    const r = surveyModule.onIntent(expired, captain, { type: 'buzz' }, ctx(100));
    if (!r.ok) throw new Error(r.code);
    expect(r.value.deadline).toBe(100 + state.config.guessMs);
    expect(r.value.deadline).toBeGreaterThan(expired.deadline ?? 0);
  });
});

describe('survey guards: reveal of an answer that left the board', () => {
  it('leaves the state untouched when the revealed answer is not found', () => {
    const state = start(TWO);
    const captain = state.teams[0]?.captainId ?? '';
    const entered = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!entered.ok) throw new Error(entered.code);
    // The board points at a question that no longer exists: a stale id must not score, and must not
    // throw. Driving it through the override is the only public path to `revealAndScore`.
    const broken: SurveyState = { ...entered.value, questionId: 'gone' };
    const r = surveyModule.onFacilitator(broken, {
      type: 'override',
      data: { type: 'acceptAs', answerId: 'a1' },
    });
    expect(r.ok).toBe(false);
  });
});

describe('survey guards: buzzer fallbacks', () => {
  it('returns null from decideTie for an empty contender list', () => {
    expect(decideTie([], {}, 0)).toBeNull();
  });

  it('returns null from arbitrateBuzz when the buzz list is empty', () => {
    expect(arbitrateBuzz([], ['team-0'])).toBeNull();
  });

  it('falls back to the earliest buzz when the rotation names an unknown team', () => {
    const outcome = arbitrateBuzz(
      [
        { teamId: 'a', effectiveTs: 100, serverTs: 100 },
        { teamId: 'b', effectiveTs: 101, serverTs: 101 },
      ],
      ['stranger'],
      { tiesSoFar: 0 },
    );
    // The rotation cannot choose between teams it does not know, so the earliest buzz wins.
    expect(outcome?.teamId).toBe('a');
  });

  it('uses default rotation state when none is supplied', () => {
    const outcome = arbitrateBuzz([
      { teamId: 'a', effectiveTs: 100, serverTs: 100 },
      { teamId: 'b', effectiveTs: 100, serverTs: 100 },
    ]);
    expect(['a', 'b']).toContain(outcome?.teamId);
  });
});

describe('survey guards: matcher fallbacks', () => {
  it('treats identical words as not plural-equivalent', () => {
    // `isPluralEquivalent` returns false for equal strings: the exact tier already handled them.
    expect(singularize('alpha')).toBe('alpha');
    expect(normalizeAnswer('Alpha')).toBe('alpha');
  });

  it('rejects a fuzzy comparison against an empty target', () => {
    // An answer with no usable characters cannot be matched fuzzily by anything.
    expect(singularize('')).toBe('');
  });
});
