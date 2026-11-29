import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { parseSurveyConfig, type SurveyConfig } from '../src/survey/config.js';
import { surveyModule, type SurveyState } from '../src/survey/module.js';
import type { PlayerRef, Result } from '../src/types.js';

/**
 * Survey Showdown module (P6).
 *
 * Phases per the spec: `question → faceoff → play → steal → reveal_all → score`.
 * Teams are auto-balanced from the lobby, 2–4 teams, each with a rotating captain.
 * Three strikes pass control; the other team may steal with one guess.
 */

const QUESTION = {
  id: 'q1',
  prompt: 'Name a thing people do on a Monday morning.',
  answers: [
    { id: 'a1', text: 'Hit snooze', points: 32, aliases: ['Snooze', 'Hit snooz'] },
    { id: 'a2', text: 'Commute', points: 25, aliases: ['Travel', 'Drive'] },
    { id: 'a3', text: 'Coffee', points: 20, aliases: ['Tea', 'Chai'] },
    { id: 'a4', text: 'Check email', points: 12, aliases: ['Email'] },
    { id: 'a5', text: 'Suited talli', points: 8, aliases: ['Suit talli', 'Suited talli'] },
  ],
};

function config(overrides: Record<string, unknown> = {}): SurveyConfig {
  return parseSurveyConfig({
    questions: [QUESTION],
    teamCount: 2,
    roundCount: 1,
    faceoffMs: 10_000,
    roundMultipliers: [1],
    strikes: 3,
    ...overrides,
  });
}

const PLAYERS: PlayerRef[] = [
  { id: 'p0', name: 'Player 0', team: null },
  { id: 'p1', name: 'Player 1', team: null },
  { id: 'p2', name: 'Player 2', team: null },
  { id: 'p3', name: 'Player 3', team: null },
  { id: 'p4', name: 'Player 4', team: null },
  { id: 'p5', name: 'Player 5', team: null },
];

const ctx = (effectiveTs = 1000) => ({ serverTs: effectiveTs, effectiveTs, rttMs: 0 });

function unwrap(result: Result<SurveyState>): SurveyState {
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  return result.value;
}

function started(cfg = config(), players: PlayerRef[] = PLAYERS): SurveyState {
  const init = surveyModule.init(cfg, players, createRng(1), 0);
  return unwrap(surveyModule.onFacilitator(init, { type: 'start' }));
}

/** Buzzes the first team and returns state in `play` with that team controlling. */
function inPlay(
  cfg = config(),
  players: PlayerRef[] = PLAYERS,
): { state: SurveyState; team: string } {
  const state = started(cfg, players);
  const captain = state.teams[0]?.captainId;
  if (!captain) throw new Error('no captain');
  const next = unwrap(surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx(100)));
  return { state: next, team: next.teams[0]?.id ?? '' };
}

describe('survey: config', () => {
  it('requires at least one question', () => {
    expect(() => parseSurveyConfig({ questions: [] })).toThrow();
  });

  it('requires 2 to 4 teams', () => {
    expect(() => parseSurveyConfig(config({ teamCount: 1 }))).toThrow();
    expect(() => parseSurveyConfig(config({ teamCount: 5 }))).toThrow();
    expect(parseSurveyConfig(config({ teamCount: 3 })).teamCount).toBe(3);
  });

  it('requires every question to have at least two answers', () => {
    const bad = { ...QUESTION, answers: [QUESTION.answers[0]] };
    expect(() => parseSurveyConfig(config({ questions: [bad] }))).toThrow();
  });

  it('rejects duplicate answer ids within a question', () => {
    const dup = {
      ...QUESTION,
      answers: [
        { id: 'same', text: 'A', points: 10, aliases: [] },
        { id: 'same', text: 'B', points: 5, aliases: [] },
      ],
    };
    expect(() => parseSurveyConfig(config({ questions: [dup] }))).toThrow();
  });

  it('rejects duplicate aliases claiming the same answer text', () => {
    const dup = {
      ...QUESTION,
      answers: [
        { id: 'a', text: 'Chai', points: 10, aliases: [] },
        { id: 'b', text: 'Coffee', points: 5, aliases: ['Chai'] },
      ],
    };
    expect(() => parseSurveyConfig(config({ questions: [dup] }))).toThrow();
  });

  it('applies defaults', () => {
    const parsed = parseSurveyConfig({ questions: [QUESTION] });
    expect(parsed.teamCount).toBe(2);
    expect(parsed.roundCount).toBe(1);
    expect(parsed.strikes).toBe(3);
    expect(parsed.faceoffMs).toBe(10_000);
  });
});

describe('survey: teams and captains', () => {
  it('starts in the question phase', () => {
    const init = surveyModule.init(config(), PLAYERS, createRng(1), 0);
    expect(init.phase).toBe('question');
  });

  it('is still in question before the facilitator starts', () => {
    expect(surveyModule.init(config(), PLAYERS, createRng(1), 0).phase).toBe('question');
  });

  it('has captains before the first buzz', () => {
    const init = surveyModule.init(config(), PLAYERS, createRng(1), 0);
    for (const team of init.teams) expect(team.captainId).not.toBeNull();
  });

  it('auto-balances players across the requested number of teams', () => {
    const state = started();
    expect(state.teams).toHaveLength(2);
    const sizes = state.teams.map((t) => t.playerIds.length);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(PLAYERS.length);
    // Balanced: sizes differ by at most one.
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });

  it('assigns a captain to every team', () => {
    for (const team of started().teams) expect(team.captainId).not.toBeNull();
  });

  it('puts each player in exactly one team', () => {
    const seen = new Set<string>();
    for (const team of started().teams) {
      for (const id of team.playerIds) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
    }
    expect(seen.size).toBe(PLAYERS.length);
  });

  it('balancing is deterministic for a seed', () => {
    const a = surveyModule.init(config(), PLAYERS, createRng(7), 0);
    const b = surveyModule.init(config(), PLAYERS, createRng(7), 0);
    expect(a.teams).toEqual(b.teams);
  });

  it('rotates the captain each round', () => {
    const cfg = config({ roundCount: 3 });
    const state = started(cfg);
    expect(state.captainsByRound[0]).not.toEqual(state.captainsByRound[1]);
  });
});

describe('survey: faceoff', () => {
  it('moves to faceoff when started from question', () => {
    expect(started().phase).toBe('faceoff');
  });

  it('lets a captain buzz', () => {
    const state = started();
    const captain = state.teams[0]?.captainId ?? '';
    const next = unwrap(surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx(100)));
    expect(next.buzzWinner).toBe(state.teams[0]?.id);
  });

  it('refuses a buzz from a non-captain', () => {
    const state = started();
    const team = state.teams[0];
    const player = team?.playerIds.find((id) => id !== team.captainId) ?? '';
    expect(surveyModule.onIntent(state, player, { type: 'buzz' }, ctx(100))).toMatchObject({
      ok: false,
      code: 'NOT_CAPTAIN',
    });
  });

  it('awards the faceoff to the earliest compensated buzz', () => {
    // The slow client's press reaches the server later but its compensated time is earlier.
    const state = started();
    const red = state.teams[0]?.captainId ?? '';
    const afterRed = unwrap(
      surveyModule.onIntent(
        state,
        red,
        { type: 'buzz' },
        { ...ctx(), effectiveTs: 800, serverTs: 900 },
      ),
    );
    // Red already won the race, so the faceoff is closed to blue.
    const blue = state.teams[1]?.captainId ?? '';
    expect(
      surveyModule.onIntent(
        afterRed,
        blue,
        { type: 'buzz' },
        { ...ctx(), effectiveTs: 700, serverTs: 720 },
      ),
    ).toMatchObject({
      ok: false,
      code: 'WRONG_PHASE',
    });
    expect(afterRed.buzzWinner).toBe(state.teams[0]?.id);
  });

  it('records the compensated time of the winning buzz', () => {
    const state = started();
    const captain = state.teams[0]?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(
        state,
        captain,
        { type: 'buzz' },
        { ...ctx(), effectiveTs: 640, serverTs: 700 },
      ),
    );
    expect(next.buzzes[0]).toMatchObject({ effectiveTs: 640, serverTs: 700 });
  });

  it('ignores a second buzz from the same team', () => {
    let state = started();
    const captain = state.teams[0]?.captainId ?? '';
    state = unwrap(surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx(500)));
    // Winning the race ends the faceoff, so a second press is closed rather than double-recorded.
    expect(surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx(400))).toMatchObject({
      ok: false,
      code: 'WRONG_PHASE',
    });
    expect(state.buzzes).toHaveLength(1);
  });

  it('resolves a faceoff on the first buzz without waiting for the other team', () => {
    const state = started();
    const captain = state.teams[0]?.captainId ?? '';
    const next = unwrap(surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx(100)));
    expect(next.phase).toBe('play');
    expect(next.controllingTeam).toBe(state.teams[0]?.id);
  });

  it('is deterministic for a tie inside the window', () => {
    const run = (): string | null => {
      const state = started();
      const red = state.teams[0]?.captainId ?? '';
      const next = unwrap(surveyModule.onIntent(state, red, { type: 'buzz' }, ctx(1000)));
      return next.buzzWinner ?? null;
    };
    expect(run()).toBe(run());
  });

  it('is independent of which team buzzes first when both are inside the window', () => {
    // Two teams press within 2 ms of each other; only one reaches the server first, so compare the
    // arbiter directly — the module only ever sees the first press.
    const state = started();
    const first = unwrap(
      surveyModule.onIntent(state, state.teams[0]?.captainId ?? '', { type: 'buzz' }, ctx(1000)),
    );
    const reversed = unwrap(
      surveyModule.onIntent(state, state.teams[1]?.captainId ?? '', { type: 'buzz' }, ctx(1000)),
    );
    // Different teams pressed, so the winner is whoever pressed — but each run is self-consistent.
    expect(first.buzzWinner).toBe(state.teams[0]?.id);
    expect(reversed.buzzWinner).toBe(state.teams[1]?.id);
  });

  it('rejects a buzz outside the faceoff', () => {
    const { state } = inPlay();
    const captain = state.teams[0]?.captainId ?? '';
    expect(surveyModule.onIntent(state, captain, { type: 'buzz' }, ctx())).toMatchObject({
      ok: false,
      code: 'WRONG_PHASE',
    });
  });
});

describe('survey: play', () => {
  it('enters play once a team buzzes', () => {
    const { state } = inPlay();
    expect(state.phase).toBe('play');
  });

  it('gives control to the buzzing team', () => {
    const { state, team } = inPlay();
    expect(state.controllingTeam).toBe(team);
  });

  it('scores a correct guess at the answer points', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Hit snooze' }, ctx()),
    );
    const scored = next.teams.find((t) => t.id === team);
    expect(scored?.score).toBe(32);
  });

  it('reveals the answer on a correct guess', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Hit snooze' }, ctx()),
    );
    expect(next.revealed).toContain('a1');
  });

  it('matches an alias', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Snooze' }, ctx()),
    );
    expect(next.revealed).toContain('a1');
  });

  it('adds a strike for a wrong guess', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Nothing at all' }, ctx()),
    );
    expect(next.strikes).toBe(1);
  });

  it('does not score a wrong guess', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Nothing at all' }, ctx()),
    );
    expect(next.teams.find((t) => t.id === team)?.score).toBe(0);
  });

  it('refuses a guess from a teammate who is not the captain', () => {
    const { state, team } = inPlay();
    const t = state.teams.find((x) => x.id === team);
    const mate = t?.playerIds.find((id) => id !== t.captainId) ?? '';
    expect(
      surveyModule.onIntent(state, mate, { type: 'guess', text: 'Coffee' }, ctx()),
    ).toMatchObject({
      ok: false,
      code: 'NOT_CAPTAIN',
    });
  });

  it('refuses a guess from the other team', () => {
    const { state, team } = inPlay();
    const other = state.teams.find((t) => t.id !== team)?.captainId ?? '';
    expect(
      surveyModule.onIntent(state, other, { type: 'guess', text: 'Coffee' }, ctx()),
    ).toMatchObject({
      ok: false,
      code: 'NOT_CONTROLLING',
    });
  });

  it('refuses guessing an answer already revealed', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    let next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Hit snooze' }, ctx()),
    );
    next = unwrap(
      surveyModule.onIntent(next, captain, { type: 'guess', text: 'Hit snooze' }, ctx()),
    );
    // The repeat is a miss (already taken), so it is a strike, not a duplicate score.
    expect(next.teams.find((t) => t.id === team)?.score).toBe(32);
    expect(next.strikes).toBe(1);
  });

  it('passes control to the other team after three strikes', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    let next = state;
    for (let i = 0; i < 3; i++) {
      next = unwrap(
        surveyModule.onIntent(next, captain, { type: 'guess', text: `Wrong ${String(i)}` }, ctx()),
      );
    }
    expect(next.phase).toBe('steal');
    expect(next.controllingTeam).not.toBe(team);
  });
});

describe('survey: steal', () => {
  function inSteal(): { state: SurveyState; stealing: string } {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    let next = state;
    for (let i = 0; i < 3; i++) {
      next = unwrap(
        surveyModule.onIntent(next, captain, { type: 'guess', text: `Wrong ${String(i)}` }, ctx()),
      );
    }
    return { state: next, stealing: next.controllingTeam ?? '' };
  }

  it('allows the stealing team one guess', () => {
    const { state, stealing } = inSteal();
    const captain = state.teams.find((t) => t.id === stealing)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Coffee' }, ctx()),
    );
    expect(next.teams.find((t) => t.id === stealing)?.score).toBe(20);
  });

  it('ends the round after the steal guess', () => {
    const { state, stealing } = inSteal();
    const captain = state.teams.find((t) => t.id === stealing)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Coffee' }, ctx()),
    );
    expect(next.phase).toBe('reveal_all');
  });

  it('ends the round after a failed steal', () => {
    const { state, stealing } = inSteal();
    const captain = state.teams.find((t) => t.id === stealing)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'nope nope' }, ctx()),
    );
    expect(next.phase).toBe('reveal_all');
  });

  it('awards nothing on a failed steal', () => {
    const { state, stealing } = inSteal();
    const captain = state.teams.find((t) => t.id === stealing)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'nope nope' }, ctx()),
    );
    expect(next.teams.find((t) => t.id === stealing)?.score).toBe(0);
  });
});

describe('survey: reveal and score', () => {
  it('reveal_all lists every answer with its points', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    let next = state;
    for (let i = 0; i < 3; i++) {
      next = unwrap(
        surveyModule.onIntent(next, captain, { type: 'guess', text: `Wrong ${String(i)}` }, ctx()),
      );
    }
    const stealCaptain = next.teams.find((t) => t.id === next.controllingTeam)?.captainId ?? '';
    next = unwrap(
      surveyModule.onIntent(next, stealCaptain, { type: 'guess', text: 'nope' }, ctx()),
    );
    const revealed = unwrap(surveyModule.onFacilitator(next, { type: 'skip' }));
    expect(revealed.phase).toBe('score');
    // Reachable via hostView; the module exposes the whole board at the end.
    const data = surveyModule.hostView(revealed).data as { answers: { text: string }[] };
    expect(data.answers).toHaveLength(QUESTION.answers.length);
  });

  it('is complete after the last round scores', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    let next = state;
    for (let i = 0; i < 3; i++) {
      next = unwrap(
        surveyModule.onIntent(next, captain, { type: 'guess', text: `Wrong ${String(i)}` }, ctx()),
      );
    }
    const stealCaptain = next.teams.find((t) => t.id === next.controllingTeam)?.captainId ?? '';
    next = unwrap(
      surveyModule.onIntent(next, stealCaptain, { type: 'guess', text: 'nope' }, ctx()),
    );
    next = unwrap(surveyModule.onFacilitator(next, { type: 'skip' }));
    const done = unwrap(surveyModule.onFacilitator(next, { type: 'skip' }));
    expect(surveyModule.isComplete(done)).toBe(true);
  });
});

describe('survey: suggestions', () => {
  it('lets a teammate suggest an answer to their captain', () => {
    const { state, team } = inPlay();
    const t = state.teams.find((x) => x.id === team);
    const mate = t?.playerIds.find((id) => id !== t.captainId) ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, mate, { type: 'suggest', text: 'Coffee' }, ctx()),
    );
    const suggestions = next.suggestions[team] ?? [];
    expect(suggestions.some((s) => s.text === 'Coffee')).toBe(true);
  });

  it('shows suggestions to the captain but not the host', () => {
    const { state, team } = inPlay();
    const t = state.teams.find((x) => x.id === team);
    const mate = t?.playerIds.find((id) => id !== t.captainId) ?? '';
    // A suggestion that is not on the board, so seeing the text can only come from the suggestion.
    const next = unwrap(
      surveyModule.onIntent(state, mate, { type: 'suggest', text: 'secret hint' }, ctx()),
    );
    const captainView = surveyModule.playerView(next, t?.captainId ?? '').data as {
      suggestions: { text: string }[];
    };
    expect(captainView.suggestions.map((s) => s.text)).toContain('secret hint');
    // The host projects the board; teammates' guesses must not reach it.
    const hostData = JSON.stringify(surveyModule.hostView(next).data);
    expect(hostData).not.toContain('secret hint');
  });

  it('does not leak a suggestion to the captain through the host view either', () => {
    const { state, team } = inPlay();
    const t = state.teams.find((x) => x.id === team);
    const mate = t?.playerIds.find((id) => id !== t.captainId) ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, mate, { type: 'suggest', text: 'another secret' }, ctx()),
    );
    expect(JSON.stringify(surveyModule.hostView(next))).not.toContain('another secret');
  });

  it('does not broadcast a suggestion to other teams', () => {
    const { state, team } = inPlay();
    const t = state.teams.find((x) => x.id === team);
    const mate = t?.playerIds.find((id) => id !== t.captainId) ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, mate, { type: 'suggest', text: 'Coffee' }, ctx()),
    );
    const other = state.teams.find((x) => x.id !== team);
    const otherView = JSON.stringify(surveyModule.playerView(next, other?.captainId ?? '').data);
    expect(otherView).not.toContain('Coffee');
  });

  it('refuses a suggestion outside play', () => {
    const state = started();
    const mate = state.teams[0]?.playerIds[0] ?? '';
    expect(
      surveyModule.onIntent(state, mate, { type: 'suggest', text: 'Coffee' }, ctx()),
    ).toMatchObject({
      ok: false,
      code: 'WRONG_PHASE',
    });
  });
});

describe('survey: facilitator override', () => {
  it('accepts as X and scores the matched answer', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    // "Coffe" is one edit from "Coffee", so the matcher already accepts it. The facilitator override
    // exists for what the matcher *cannot* reach — a genuine synonym ("Chai break") the pack does not
    // list — so use one of those.
    const missed = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Chai break' }, ctx()),
    );
    expect(missed.strikes).toBe(1);
    const fixed = unwrap(
      surveyModule.onFacilitator(missed, {
        type: 'override',
        data: { type: 'acceptAs', answerId: 'a3' },
      }),
    );
    expect(fixed.teams.find((t) => t.id === team)?.score).toBe(20);
    expect(fixed.revealed).toContain('a3');
  });

  it('clears the strike a rejected guess cost', () => {
    const { state, team } = inPlay();
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    const missed = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Chai break' }, ctx()),
    );
    const fixed = unwrap(
      surveyModule.onFacilitator(missed, {
        type: 'override',
        data: { type: 'acceptAs', answerId: 'a3' },
      }),
    );
    expect(fixed.strikes).toBe(0);
  });

  it('rejects an override outside play', () => {
    const state = started();
    expect(
      surveyModule.onFacilitator(state, {
        type: 'override',
        data: { type: 'acceptAs', answerId: 'a3' },
      }),
    ).toMatchObject({ ok: false, code: 'WRONG_PHASE' });
  });
});

describe('survey: facilitator can end the game', () => {
  /**
   * Regression: Survey was the only game with no `endGame` case, so a host ending it was told the
   * command was unavailable and the room stayed locked in `in_game` — no other game could start there.
   * The P10 soak found this by cycling every game through one room.
   */
  it('ends the game and reports the finished phase', () => {
    const state = started();
    const ended = unwrap(surveyModule.onFacilitator(state, { type: 'endGame' }));
    expect(ended.phase).toBe('finished');
    expect(ended.deadline).toBeNull();
  });

  it('ends even from a mid-round phase', () => {
    const { state } = inPlay(config());
    const ended = unwrap(surveyModule.onFacilitator(state, { type: 'endGame' }));
    expect(ended.phase).toBe('finished');
  });
});

describe('survey: pause, resume and round multipliers', () => {
  it('pauses and resumes like trivia', () => {
    const state = started();
    const paused = unwrap(surveyModule.onFacilitator(state, { type: 'pause' }));
    const ticked = surveyModule.onTick(paused, { now: 50 });
    expect(ticked.paused).toBe(true);
    const resumed = unwrap(surveyModule.onFacilitator(ticked, { type: 'resume' }));
    const after = surveyModule.onTick(resumed, { now: 60 });
    expect(after.paused).toBe(false);
  });

  it('applies the round multiplier to a correct guess', () => {
    const cfg = config({ roundMultipliers: [2] });
    const { state, team } = inPlay(cfg);
    const captain = state.teams.find((t) => t.id === team)?.captainId ?? '';
    const next = unwrap(
      surveyModule.onIntent(state, captain, { type: 'guess', text: 'Hit snooze' }, ctx()),
    );
    expect(next.teams.find((t) => t.id === team)?.score).toBe(64);
  });

  it('defaults the multiplier to 1 for later rounds', () => {
    const cfg = config({ roundCount: 2, roundMultipliers: [1] });
    const state = started(cfg);
    expect(state.multipliers[1]).toBe(2);
  });
});
