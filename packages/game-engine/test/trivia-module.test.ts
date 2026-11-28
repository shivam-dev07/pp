import { createRng } from '@party/protocol/runtime';
import { describe, expect, it } from 'vitest';

import type { FacilitatorCmd, PlayerRef } from '../src/index.js';
import { triviaConfigSchema, type Question, type TriviaConfig } from '../src/trivia/config.js';
import {
  loadQuestions,
  selectQuestions,
  teamScores,
  triviaModule,
  type TriviaState,
} from '../src/trivia/module.js';

const T0 = 1_000_000;

const bank: Question[] = [
  {
    id: 'q1',
    text: 'Capital of India?',
    options: ['Mumbai', 'Delhi', 'Kolkata', 'Chennai'],
    correctIndex: 1,
  },
  { id: 'q2', text: '2 + 2?', options: ['3', '4'], correctIndex: 1 },
  { id: 'q3', text: 'Sun rises in the?', options: ['East', 'West'], correctIndex: 0 },
];

const players: PlayerRef[] = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
];

function config(patch: Partial<TriviaConfig> = {}): TriviaConfig {
  return triviaConfigSchema.parse({ questionTimerSec: 20, ...patch });
}

/** Config with shuffling off, so question and option indices are predictable in assertions. */
function quiet(patch: Partial<TriviaConfig> = {}): TriviaConfig {
  return config({ shuffleQuestions: false, shuffleOptions: false, ...patch });
}

/** A game in `intro` with the bank loaded and no shuffling, so indices are predictable. */
function newGame(patch: Partial<TriviaConfig> = {}, refs: PlayerRef[] = players): TriviaState {
  const cfg = config({
    shuffleQuestions: false,
    shuffleOptions: false,
    questionCount: 3,
    ...patch,
  });
  const state = triviaModule.init(cfg, refs, createRng(1), T0);
  return loadQuestions(state, selectQuestions(cfg, bank, createRng(2)));
}

/** Applies a facilitator command, throwing on rejection (tests that expect rejection assert directly). */
function fac(state: TriviaState, cmd: FacilitatorCmd): TriviaState {
  const result = triviaModule.onFacilitator(state, cmd);
  if (!result.ok) throw new Error(`command ${cmd.type} rejected: ${result.code} ${result.message}`);
  return result.value;
}

/** Answers as `playerId` with `msLeft` on the clock. */
function answer(
  state: TriviaState,
  playerId: string,
  optionIndex: number,
  msLeft: number,
): TriviaState {
  const now = (state.deadline ?? 0) - msLeft;
  const result = triviaModule.onIntent(
    state,
    playerId,
    { type: 'answer', optionIndex },
    { serverTs: now, effectiveTs: now, rttMs: 30 },
  );
  if (!result.ok) throw new Error(`answer rejected: ${result.code} ${result.message}`);
  return result.value;
}

/** Ticks until the state's phase changes (or a step budget runs out). */
function tickTo(state: TriviaState, phase: string, from?: number): TriviaState {
  let cur = state;
  let now = from ?? state.deadline ?? state.phaseStartedAt;
  for (let i = 0; i < 5000 && cur.phase !== phase; i++) {
    now += 100;
    cur = triviaModule.onTick(cur, { now });
  }
  expect(cur.phase).toBe(phase);
  return cur;
}

describe('question selection', () => {
  it('respects questionCount and keeps bank order without shuffling', () => {
    const questions = selectQuestions(quiet({ questionCount: 2 }), bank, createRng(1));
    expect(questions.map((q) => q.id)).toEqual(['q1', 'q2']);
  });

  it('pins explicit ids in author order and ignores unknown ids', () => {
    const questions = selectQuestions(
      config({ questionIds: ['q3', 'nope', 'q1'] }),
      bank,
      createRng(1),
    );
    expect(questions.map((q) => q.id)).toEqual(['q3', 'q1']);
  });

  it('shuffles questions deterministically for a given seed', () => {
    const a = selectQuestions(config({ shuffleQuestions: true }), bank, createRng(7));
    const b = selectQuestions(config({ shuffleQuestions: true }), bank, createRng(7));
    expect(a.map((q) => q.id)).toEqual(b.map((q) => q.id));
  });

  it('shuffling options keeps the same correct answer', () => {
    isPermutationPreserved('q1', ['Mumbai', 'Delhi', 'Kolkata', 'Chennai'], 1);
  });

  function isPermutationPreserved(id: string, options: string[], correctIndex: number): void {
    const question = bank.find((q) => q.id === id);
    if (!question) throw new Error('missing question');
    const [prepared] = selectQuestions(
      config({ shuffleOptions: true, questionCount: 1 }),
      [{ ...question, options, correctIndex }],
      createRng(99),
    );
    expect(prepared?.options.slice().sort()).toEqual(options.slice().sort());
    expect(prepared?.options[prepared.answerIndex]).toBe(options[correctIndex]);
  }

  it('does not shuffle options when disabled', () => {
    const [q] = selectQuestions(quiet({ questionCount: 1 }), bank, createRng(1));
    expect(q?.options).toEqual(bank[0]?.options);
    expect(q?.answerIndex).toBe(1);
  });
});

describe('init and intro', () => {
  it('starts in intro with every player at zero', () => {
    const state = newGame();
    expect(state.phase).toBe('intro');
    expect(state.players.map((p) => [p.id, p.score])).toEqual([
      ['p1', 0],
      ['p2', 0],
    ]);
  });

  it('refuses to start when no questions are loaded', () => {
    const cfg = config();
    const empty = triviaModule.init(cfg, players, createRng(1), T0);
    const result = triviaModule.onFacilitator(empty, { type: 'start' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NO_QUESTIONS');
  });

  it('start opens the first question with a full timer', () => {
    const state = fac(newGame(), { type: 'start' });
    expect(state.phase).toBe('question');
    expect(state.questionIndex).toBe(0);
    expect(state.deadline).toBe(T0 + 20_000);
  });

  it('rejects a second start', () => {
    const started = fac(newGame(), { type: 'start' });
    const result = triviaModule.onFacilitator(started, { type: 'start' });
    expect(result.ok).toBe(false);
  });
});

describe('answering', () => {
  it('accepts one answer per player and locks the first', () => {
    let state = fac(newGame(), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000);
    expect(state.answers.p1?.optionIndex).toBe(1);

    const again = triviaModule.onIntent(
      state,
      'p1',
      { type: 'answer', optionIndex: 0 },
      { serverTs: T0, effectiveTs: T0, rttMs: 0 },
    );
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('ALREADY_ANSWERED');
  });

  it('rejects answers outside the option range and non-integers', () => {
    const state = fac(newGame(), { type: 'start' });
    // q1 has 4 options, so 2 is valid; 4 and -1 are out of range.
    for (const optionIndex of [-1, 4, 1.5]) {
      const result = triviaModule.onIntent(
        state,
        'p1',
        { type: 'answer', optionIndex },
        { serverTs: T0, effectiveTs: T0, rttMs: 0 },
      );
      expect(result.ok, `optionIndex ${String(optionIndex)}`).toBe(false);
    }
  });

  it('rejects answers from outside the game and outside the question phase', () => {
    const intro = newGame();
    const wrongPhase = triviaModule.onIntent(
      intro,
      'p1',
      { type: 'answer', optionIndex: 0 },
      { serverTs: T0, effectiveTs: T0, rttMs: 0 },
    );
    expect(wrongPhase.ok).toBe(false);
    if (!wrongPhase.ok) expect(wrongPhase.code).toBe('WRONG_PHASE');

    const started = fac(intro, { type: 'start' });
    const stranger = triviaModule.onIntent(
      started,
      'ghost',
      { type: 'answer', optionIndex: 0 },
      { serverTs: T0, effectiveTs: T0, rttMs: 0 },
    );
    expect(stranger.ok).toBe(false);
    if (!stranger.ok) expect(stranger.code).toBe('NOT_IN_GAME');
  });

  it('late answers are recorded but score nothing', () => {
    let state = fac(newGame(), { type: 'start' });
    // effectiveTs beyond the deadline
    const result = triviaModule.onIntent(
      state,
      'p1',
      { type: 'answer', optionIndex: 1 },
      { serverTs: T0 + 99_999, effectiveTs: T0 + 99_999, rttMs: 40 },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      state = result.value;
      expect(state.answers.p1?.late).toBe(true);
      expect(state.answers.p1?.timeRemainingMs).toBe(0);
    }
  });

  it('everyone answering closes the question immediately with no wait', () => {
    let state = fac(newGame(), { type: 'start' });
    state = answer(state, 'p1', 1, 18_000);
    expect(state.phase).toBe('question');
    state = answer(state, 'p2', 0, 17_000);
    expect(state.phase).toBe('locked');
    expect(state.deadline).not.toBeNull();
  });

  it('rejects answers while paused', () => {
    let state = fac(newGame(), { type: 'start' });
    state = fac(state, { type: 'pause' });
    state = triviaModule.onTick(state, { now: T0 + 100 });
    expect(state.pausedAt).not.toBeNull();
    const result = triviaModule.onIntent(
      state,
      'p1',
      { type: 'answer', optionIndex: 0 },
      { serverTs: T0, effectiveTs: T0, rttMs: 0 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PAUSED');
  });
});

describe('scoring and streaks through the phase machine', () => {
  it('awards speed-scaled points and advances through locked → reveal → leaderboard', () => {
    let state = fac(newGame(), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000); // instantaneous: 1000
    state = answer(state, 'p2', 1, 10_000); // half time: 750

    expect(state.phase).toBe('locked');
    state = tickTo(state, 'reveal');
    const scores = Object.fromEntries(state.players.map((p) => [p.id, p.score]));
    expect(scores).toEqual({ p1: 1000, p2: 750 });

    // The correct answer is only exposed once answers are closed.
    const playerView = triviaModule.playerView(state, 'p1').data as { correctIndex: number | null };
    expect(playerView.correctIndex).toBe(1);

    state = tickTo(state, 'leaderboard');
    expect(triviaModule.standings(state).map((s) => s.playerId)).toEqual(['p1', 'p2']);
  });

  it('hides the correct answer while the question is open', () => {
    const state = fac(newGame(), { type: 'start' });
    const host = triviaModule.hostView(state).data as { correctIndex: number | null };
    const player = triviaModule.playerView(state, 'p1').data as { correctIndex: number | null };
    expect(host.correctIndex).toBeNull();
    expect(player.correctIndex).toBeNull();
  });

  it('builds a streak and caps the bonus at +50%', () => {
    const cfg = { questionCount: 3, shuffleQuestions: false, shuffleOptions: false };
    let state = fac(newGame(cfg), { type: 'start' });
    // Answer all three instantly and correctly: 1000, then x1.1 = 1100, then x1.2 = 1200.
    for (let q = 0; q < 3; q++) {
      const correct = [1, 1, 0][q]!;
      state = answer(state, 'p1', correct, 20_000);
      state = answer(state, 'p2', correct === 0 ? 1 : 0, 20_000); // always wrong, breaks p2's streak
      state = tickTo(state, q === 2 ? 'reveal' : 'question');
    }
    const p1 = state.players.find((p) => p.id === 'p1');
    expect(p1?.score).toBe(1000 + 1100 + 1200);
    expect(p1?.consecutiveCorrect).toBe(3);
    expect(p1?.bestStreak).toBe(3);

    const p2 = state.players.find((p) => p.id === 'p2');
    expect(p2?.score).toBe(0);
    expect(p2?.consecutiveCorrect).toBe(0);
  });

  it('a wrong answer breaks the streak', () => {
    let state = fac(newGame({ shuffleQuestions: false, shuffleOptions: false }), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000); // correct, streak 1
    state = answer(state, 'p2', 0, 20_000);
    state = tickTo(state, 'question');
    state = answer(state, 'p1', 0, 20_000); // wrong, streak resets
    state = answer(state, 'p2', 0, 20_000);
    state = tickTo(state, 'reveal');
    expect(state.players.find((p) => p.id === 'p1')?.consecutiveCorrect).toBe(0);
  });

  it('not answering scores nothing and breaks the streak', () => {
    let state = fac(newGame({ shuffleQuestions: false, shuffleOptions: false }), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000);
    state = answer(state, 'p2', 1, 20_000);
    state = tickTo(state, 'question');
    // p2 does not answer; the timer runs out
    state = answer(state, 'p1', 1, 20_000);
    state = tickTo(state, 'reveal');
    const p2 = state.players.find((p) => p.id === 'p2');
    expect(p2?.consecutiveCorrect).toBe(0);
    expect(p2?.lastGain).toBe(0);
  });

  it('ties are broken by earlier cumulative answer time', () => {
    const cfg = { shuffleQuestions: false, shuffleOptions: false, streakBonus: false };
    // Equal scores, different answer times: the tie-break is the earlier cumulative time.
    // Different speeds give different points; make a true tie by disabling the speed bonus.
    const cfg2 = { ...cfg, speedBonus: false };
    let tie = fac(newGame(cfg2), { type: 'start' });
    tie = answer(tie, 'p1', 1, 5_000);
    tie = answer(tie, 'p2', 1, 19_000);
    tie = tickTo(tie, 'reveal');
    const standings = triviaModule.standings(tie);
    expect(standings[0]?.playerId).toBe('p2');
    expect(standings[0]?.rank).toBe(1);
    expect(standings[1]?.rank).toBe(1);
  });

  it('records the answer distribution and fastest correct player', () => {
    let state = fac(newGame(), { type: 'start' });
    state = answer(state, 'p1', 1, 12_000);
    state = answer(state, 'p2', 0, 19_000);
    state = tickTo(state, 'reveal');
    const host = triviaModule.hostView(state).data as {
      distribution: number[];
      fastestCorrectPlayerId: string | null;
    };
    expect(host.distribution).toEqual([1, 1, 0, 0]);
    expect(host.fastestCorrectPlayerId).toBe('p1');
  });
});

describe('game completion', () => {
  it('finishes after the last question and reports completeness', () => {
    let state = fac(newGame({ questionCount: 1 }), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000);
    state = answer(state, 'p2', 1, 20_000);
    state = tickTo(state, 'finished', T0 + 20_000);
    expect(triviaModule.isComplete(state)).toBe(true);
    expect(triviaModule.hostView(state).deadline).toBeNull();
  });

  it('skip advances to the next question without scoring the current one', () => {
    let state = fac(newGame(), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000);
    state = fac(state, { type: 'skip' });
    expect(state.questionIndex).toBe(1);
    expect(state.phase).toBe('question');
    expect(state.answers).toEqual({});
    expect(state.players.find((p) => p.id === 'p1')?.score).toBe(0);
  });

  it('endGame finishes immediately', () => {
    const state = fac(newGame(), { type: 'start' });
    expect(triviaModule.isComplete(fac(state, { type: 'endGame' }))).toBe(true);
  });
});

describe('late join', () => {
  it('a mid-game joiner starts at zero and scores nothing for past questions', () => {
    let state = fac(newGame(), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000);
    state = answer(state, 'p2', 1, 20_000);
    state = tickTo(state, 'question'); // now question 2
    state = triviaModule.addPlayer(state, { id: 'p3', name: 'Cy', team: null }, T0);
    const p3 = state.players.find((p) => p.id === 'p3');
    expect(p3?.score).toBe(0);
    expect(p3?.joinedAtQuestion).toBe(1);

    // p3 answering the current question now counts, but there is no retroactive credit.
    state = answer(state, 'p3', 1, 20_000);
    state = answer(state, 'p1', 1, 20_000);
    state = answer(state, 'p2', 1, 20_000);
    state = tickTo(state, 'reveal');
    const after = state.players.find((p) => p.id === 'p3');
    expect(after?.score).toBe(1000);
    // p1 has two correct answers (streak 2 -> 1000 + 1100).
    expect(state.players.find((p) => p.id === 'p1')?.score).toBe(2100);
  });

  it('adding an existing player is a no-op', () => {
    const state = newGame();
    expect(triviaModule.addPlayer(state, players[0]!, T0).players).toHaveLength(2);
  });
});

describe('pause and resume', () => {
  it('pausing freezes the clock and resuming preserves the remaining time', () => {
    let state = fac(newGame(), { type: 'start' });
    // Five seconds into the question.
    state = triviaModule.onTick(state, { now: T0 + 5_000 });
    state = fac(state, { type: 'pause' });
    state = triviaModule.onTick(state, { now: T0 + 5_000 });
    expect(state.pausedAt).toBe(T0 + 5_000);

    // Ten seconds pass while paused: the deadline must not arrive.
    state = triviaModule.onTick(state, { now: T0 + 15_000 });
    expect(state.phase).toBe('question');

    state = fac(state, { type: 'resume' });
    state = triviaModule.onTick(state, { now: T0 + 15_000 });
    expect(state.pausedAt).toBeNull();
    // 15 s left when paused -> 15 s left after resuming, so the deadline is now + 15 s.
    expect(state.deadline).toBe(T0 + 30_000);
  });

  it('cannot pause during intro or after finishing', () => {
    expect(triviaModule.onFacilitator(newGame(), { type: 'pause' }).ok).toBe(false);
    const started = fac(newGame(), { type: 'start' });
    expect(
      triviaModule.onFacilitator(fac(started, { type: 'endGame' }), { type: 'pause' }).ok,
    ).toBe(false);
  });

  it('a double pause or a resume of an unpaused game is rejected', () => {
    let state = fac(fac(newGame(), { type: 'start' }), { type: 'pause' });
    expect(triviaModule.onFacilitator(state, { type: 'pause' }).ok).toBe(false);
    state = triviaModule.onTick(state, { now: T0 });
    expect(triviaModule.onFacilitator(state, { type: 'resume' }).ok).toBe(true);

    const resumed = triviaModule.onTick(fac(state, { type: 'resume' }), { now: T0 });
    expect(triviaModule.onFacilitator(resumed, { type: 'resume' }).ok).toBe(false);
  });
});

describe('facilitator commands', () => {
  it('extends the timer by the requested amount, clamped', () => {
    const state = fac(newGame(), { type: 'start' });
    expect(fac(state, { type: 'extendTimer', amountMs: 5_000 }).deadline).toBe(T0 + 25_000);
    expect(fac(state, { type: 'extendTimer', amountMs: 999_999 }).deadline).toBe(T0 + 80_000);
    expect(fac(state, { type: 'extendTimer', amountMs: -5_000 }).deadline).toBe(T0 + 20_000);
  });

  it('skip is rejected before the game starts and after it ends', () => {
    expect(triviaModule.onFacilitator(newGame(), { type: 'skip' }).ok).toBe(false);
    const started = fac(newGame(), { type: 'start' });
    expect(triviaModule.onFacilitator(fac(started, { type: 'endGame' }), { type: 'skip' }).ok).toBe(
      false,
    );
  });

  it('showLeaderboard exposes standings in the host view', () => {
    const state = fac(fac(newGame(), { type: 'start' }), { type: 'showLeaderboard' });
    const host = triviaModule.hostView(state).data as { leaderboard: unknown };
    expect(host.leaderboard).not.toBeNull();
    const hidden = fac(state, { type: 'hideLeaderboard' });
    expect((triviaModule.hostView(hidden).data as { leaderboard: unknown }).leaderboard).toBeNull();
  });

  it('rejects overrides and unknown commands', () => {
    const state = newGame();
    expect(triviaModule.onFacilitator(state, { type: 'override', data: {} }).ok).toBe(false);
    // An unrecognised command can only arrive from untyped input (the server validates first).
    const unknown = { type: 'nope' } as unknown as FacilitatorCmd;
    expect(triviaModule.onFacilitator(state, unknown).ok).toBe(false);
  });

  it('extendTimer is rejected when there is no timer', () => {
    const state = newGame();
    expect(triviaModule.onFacilitator(state, { type: 'extendTimer', amountMs: 1000 }).ok).toBe(
      false,
    );
  });
});

describe('teams', () => {
  const teamPlayers: PlayerRef[] = [
    { id: 'a', name: 'A', team: 'red' },
    { id: 'b', name: 'B', team: 'red' },
    { id: 'c', name: 'C', team: 'blue' },
  ];

  function scoredState(teamMode: TriviaConfig['teamMode'], teamBestN = 1): TriviaState {
    const state = newGame({ teamMode, teamBestN }, teamPlayers);
    const withScores: TriviaState = {
      ...state,
      players: state.players.map((p) => ({
        ...p,
        score: { a: 300, b: 600, c: 900 }[p.id] ?? 0,
      })),
    };
    return withScores;
  }

  it('sums every member', () => {
    // red 300+600 = 900 ties blue's 900; equal scores order by team name.
    expect(teamScores(scoredState('sum'))).toEqual([
      { team: 'blue', score: 900, members: 1 },
      { team: 'red', score: 900, members: 2 },
    ]);
  });

  it('averages the members', () => {
    const scores = teamScores(scoredState('average'));
    expect(scores.find((s) => s.team === 'red')?.score).toBe(450);
    expect(scores.find((s) => s.team === 'blue')?.score).toBe(900);
  });

  it('best-N uses only the top N members', () => {
    expect(teamScores(scoredState('best-N', 1)).find((s) => s.team === 'red')?.score).toBe(600);
    expect(teamScores(scoredState('best-N', 2)).find((s) => s.team === 'red')?.score).toBe(900);
  });

  it('returns nothing when team mode is off and skips playerless teams', () => {
    expect(teamScores(scoredState(null))).toEqual([]);
    const state = scoredState('sum');
    const soloTeamless: TriviaState = {
      ...state,
      players: state.players.map((p) => ({ ...p, team: null })),
    };
    expect(teamScores(soloTeamless)).toEqual([]);
  });
});

describe('player view', () => {
  it('never leaks the image (a host-screen element) and hides the answer until reveal', () => {
    const bankWithImage: Question[] = [{ ...bank[0]!, imageUrl: 'https://example.com/chart.png' }];
    const cfg = config({ shuffleQuestions: false, shuffleOptions: false, questionCount: 1 });
    const state = fac(
      loadQuestions(
        triviaModule.init(cfg, players, createRng(1), T0),
        selectQuestions(cfg, bankWithImage, createRng(1)),
      ),
      { type: 'start' },
    );
    const player = triviaModule.playerView(state, 'p1');
    expect(JSON.stringify(player)).not.toContain('chart.png');
    expect((player.data as { correctIndex: number | null }).correctIndex).toBeNull();
    const host = triviaModule.hostView(state);
    expect(JSON.stringify(host)).toContain('chart.png');
  });

  it('reports the player streak and last gain', () => {
    let state = fac(newGame({ shuffleQuestions: false, shuffleOptions: false }), { type: 'start' });
    state = answer(state, 'p1', 1, 20_000);
    state = answer(state, 'p2', 0, 20_000);
    state = tickTo(state, 'reveal');
    const view = triviaModule.playerView(state, 'p1').data as { streak: number; lastGain: number };
    expect(view.streak).toBe(1);
    expect(view.lastGain).toBe(1000);
  });

  it('handles a player with no state yet', () => {
    const state = newGame();
    const view = triviaModule.playerView(state, 'nobody').data as { score: number; rank: number };
    expect(view.score).toBe(0);
    expect(view.rank).toBe(0);
  });
});

describe('determinism', () => {
  it('two games with the same seed and inputs are identical', () => {
    function play(): TriviaState {
      let state = fac(newGame({ shuffleQuestions: true, shuffleOptions: true }), { type: 'start' });
      state = answer(state, 'p1', 1, 15_000);
      state = answer(state, 'p2', 0, 8_000);
      return tickTo(state, 'reveal');
    }
    expect(JSON.stringify(play())).toBe(JSON.stringify(play()));
  });

  it('validateConfig fills defaults from partial input', () => {
    expect(triviaModule.validateConfig({ questionTimerSec: 30 }).questionTimerSec).toBe(30);
    expect(triviaModule.validateConfig(undefined).pointsBase).toBe(1000);
  });
});
