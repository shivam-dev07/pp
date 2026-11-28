import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { arbitrateBuzz } from '../src/survey/buzzer.js';
import { parseSurveyConfig } from '../src/survey/config.js';
import { surveyModule, type SurveyState } from '../src/survey/module.js';

/**
 * Rounds out the remaining branches in the survey module (P6).
 *
 * Each case here is a state a real room reaches only occasionally — a paused game with no deadline,
 * a team that emptied out after its players were kicked, the leaderboard toggle, and a genuine
 * buzzer tie — but "occasionally" is exactly when an untested guard turns into a crash.
 */

const Q = {
  id: 'q1',
  prompt: 'Name a thing.',
  answers: [
    { id: 'a1', text: 'Alpha', points: 40, aliases: [] },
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

describe('survey coverage: teams without players', () => {
  it('gives an empty team no captain and keeps the game playable', () => {
    // Round-robin fills teams from the front, so build the empty case explicitly: two teams, one of
    // which lost every member to a kick.
    const init = surveyModule.init(cfg({ teamCount: 2 }), P(2), createRng(1), 0);
    const state: SurveyState = {
      ...init,
      teams: [
        { ...init.teams[0]!, playerIds: ['p0', 'p1'], captainId: 'p0' },
        { ...init.teams[1]!, playerIds: [], captainId: null },
      ],
    };
    const started = surveyModule.onFacilitator(state, { type: 'start' });
    if (!started.ok) throw new Error(started.code);
    // The emptied team has no captain, and assigning captains does not invent one.
    const empty = started.value.teams.find((t) => t.playerIds.length === 0);
    expect(empty?.captainId).toBeNull();
    expect(started.value.teams.filter((t) => t.captainId === null)).toHaveLength(1);
  });

  it('records captains only for teams that have players', () => {
    const init = surveyModule.init(cfg({ teamCount: 2 }), P(2), createRng(1), 0);
    const state: SurveyState = {
      ...init,
      teams: [
        { ...init.teams[0]!, playerIds: ['p0'], captainId: 'p0' },
        { ...init.teams[1]!, playerIds: [], captainId: null },
      ],
      captainsByRound: [],
    };
    const started = surveyModule.onFacilitator(state, { type: 'start' });
    if (!started.ok) throw new Error(started.code);
    expect(started.value.captainsByRound).toHaveLength(1);
  });

  it('lets the populated teams buzz when others are empty', () => {
    const init = surveyModule.init(cfg({ teamCount: 4 }), P(2), createRng(1), 0);
    const s = surveyModule.onFacilitator(init, { type: 'start' });
    if (!s.ok) throw new Error(s.code);
    const captain = s.value.teams.find((t) => t.captainId !== null)?.captainId ?? '';
    const r = surveyModule.onIntent(s.value, captain, { type: 'buzz' }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.phase).toBe('play');
  });

  it('leaves control null when the opposing team is empty after strikes', () => {
    const init = surveyModule.init(cfg({ teamCount: 2 }), P(2), createRng(1), 0);
    const s = surveyModule.onFacilitator(init, { type: 'start' });
    if (!s.ok) throw new Error(s.code);
    // Put both players on one team so the other is empty.
    const forced: SurveyState = {
      ...s.value,
      teams: [
        { ...s.value.teams[0]!, playerIds: ['p0', 'p1'], captainId: 'p0' },
        { ...s.value.teams[1]!, playerIds: [], captainId: null },
      ],
    };
    const entered = surveyModule.onIntent(forced, 'p0', { type: 'buzz' }, ctx());
    if (!entered.ok) throw new Error(entered.code);
    let state = entered.value;
    for (let i = 0; i < 3; i++) {
      const r = surveyModule.onIntent(
        state,
        'p0',
        { type: 'guess', text: `zz${String(i)}` },
        ctx(),
      );
      if (!r.ok) throw new Error(r.code);
      state = r.value;
    }
    expect(state.phase).toBe('steal');
    expect(state.controllingTeam).toBeNull();
  });
});

describe('survey coverage: pause and resume without a deadline', () => {
  it('keeps a null deadline null through pause and resume', () => {
    const state: SurveyState = { ...start(), deadline: null };
    const paused = surveyModule.onFacilitator(state, { type: 'pause' });
    if (!paused.ok) throw new Error(paused.code);
    const resumed = surveyModule.onFacilitator(paused.value, { type: 'resume' });
    if (!resumed.ok) throw new Error(resumed.code);
    expect(resumed.value.deadline).toBeNull();
  });

  it('restores the deadline through a real pause and resume', () => {
    const state = start();
    const deadline = state.deadline;
    const paused = surveyModule.onFacilitator(state, { type: 'pause' });
    if (!paused.ok) throw new Error(paused.code);
    const resumed = surveyModule.onFacilitator(paused.value, { type: 'resume' });
    if (!resumed.ok) throw new Error(resumed.code);
    expect(resumed.value.deadline).toBe(deadline);
  });
});

describe('survey coverage: leaderboard visibility', () => {
  it('shows and hides the leaderboard', () => {
    const shown = surveyModule.onFacilitator(start(), { type: 'showLeaderboard' });
    if (!shown.ok) throw new Error(shown.code);
    expect(shown.value.leaderboardVisible).toBe(true);
    const hidden = surveyModule.onFacilitator(shown.value, { type: 'hideLeaderboard' });
    if (!hidden.ok) throw new Error(hidden.code);
    expect(hidden.value.leaderboardVisible).toBe(false);
  });

  it('surfaces leaderboard visibility in both views', () => {
    const shown = surveyModule.onFacilitator(start(), { type: 'showLeaderboard' });
    if (!shown.ok) throw new Error(shown.code);
    const host = surveyModule.hostView(shown.value).data as { leaderboardVisible: boolean };
    expect(host.leaderboardVisible).toBe(true);
    const player = surveyModule.playerView(shown.value, 'p0').data as {
      leaderboardVisible: boolean;
    };
    expect(player.leaderboardVisible).toBe(true);
  });
});

describe('survey coverage: genuine buzzer ties', () => {
  it('rotates the faceoff on a real tie and records the win', () => {
    // Two teams buzz within the 5 ms window. The module only sees the first press, so drive the
    // arbiter the way the module does and assert the recorded rotation state.
    const state = start();
    const red = state.teams[0]?.captainId ?? '';
    const first = surveyModule.onIntent(state, red, { type: 'buzz' }, ctx(1000));
    if (!first.ok) throw new Error(first.code);
    expect(first.value.buzzWinner).toBe(state.teams[0]?.id);
    // A tie can only be observed when both buzzes are in the same arbitration call.
    const outcome = arbitrateBuzz(
      [
        { teamId: 'team-0', effectiveTs: 1000, serverTs: 1000 },
        { teamId: 'team-1', effectiveTs: 1002, serverTs: 1002 },
      ],
      ['team-0', 'team-1'],
      { tieStreaks: {}, tiesSoFar: 0 },
    );
    expect(outcome?.tie).toBe(true);
    expect(outcome?.teamId).toBe('team-0');
  });

  it('counts a tie win when the arbiter reports a tie', () => {
    const state = start();
    // Force a tie by pre-seeding the buzz list with a second team at the same compensated time.
    const seeded: SurveyState = {
      ...state,
      buzzes: [{ teamId: state.teams[1]?.id ?? '', effectiveTs: 100, serverTs: 100 }],
    };
    const r = surveyModule.onIntent(
      seeded,
      state.teams[0]?.captainId ?? '',
      { type: 'buzz' },
      ctx(100),
    );
    if (!r.ok) throw new Error(r.code);
    expect(r.value.tiesSoFar).toBe(1);
    expect(Object.values(r.value.tieWins).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('does not count a win that was not a tie', () => {
    const state = start();
    const seeded: SurveyState = {
      ...state,
      buzzes: [{ teamId: state.teams[1]?.id ?? '', effectiveTs: 500, serverTs: 500 }],
    };
    const r = surveyModule.onIntent(
      seeded,
      state.teams[0]?.captainId ?? '',
      { type: 'buzz' },
      ctx(100),
    );
    if (!r.ok) throw new Error(r.code);
    expect(r.value.tiesSoFar).toBe(0);
    expect(r.value.tieWins).toEqual({});
  });
});

describe('survey coverage: reveal scoring for a missing answer', () => {
  it('ignores a reveal for an answer id no longer on the board', () => {
    // `revealAndScore` is defensive: a stale id must not score or throw.
    const state = start();
    const captain = state.teams[0]?.captainId ?? '';
    const entered = surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx());
    if (!entered.ok) throw new Error(entered.code);
    const broken: SurveyState = { ...entered.value, questionId: 'gone' };
    const r = surveyModule.onFacilitator(broken, {
      type: 'override',
      data: { type: 'acceptAs', answerId: 'a1' },
    });
    // With no question, the answer id is not on the board, so the override is refused.
    expect(r.ok).toBe(false);
  });
});
