import { shuffle, type GameId, type Rng } from '@party/protocol/runtime';

import {
  err,
  ok,
  rankStandings,
  type FacilitatorCmd,
  type GameModule,
  type HostViewModel,
  type IntentContext,
  type PlayerRef,
  type PlayerViewModel,
  type Result,
  type Standing,
} from '../types.js';

import { triviaConfigSchema, type Question, type TriviaConfig } from './config.js';
import { answerPoints } from './scoring.js';

/**
 * Trivia Blitz phase machine.
 *
 *   intro ──(start)──→ question ──(all answered | timer)──→ locked ──(1.2 s)──→ reveal
 *                        ↑                                 └──────────────→ leaderboard ──→ next …──→ finished
 *
 * `locked` is the short window in which the last answer is in but the answer is not yet on screen,
 * so the host can show "answers received 30/30" before revealing. Without it the correct option
 * flashes at the instant the last phone answers.
 *
 * **Pause model.** A paused game stores `pausedAt`; every deadline and phase start that follows is
 * shifted forward by the pause duration on resume. Keeping a single `pausedAt` (rather than
 * accumulating elapsed time) means a pause is applied exactly once, which is what keeps "time
 * remaining" honest for scoring.
 *
 * The whole state is plain JSON: it is snapshotted, diffed and replayed by the server.
 */

export const TRIVIA_PHASES = [
  'intro',
  'question',
  'locked',
  'reveal',
  'leaderboard',
  'finished',
] as const;
export type TriviaPhase = (typeof TRIVIA_PHASES)[number];

export const INTRO_MS = 5_000;
export const LOCKED_MS = 1_200;
export const REVEAL_MS = 6_000;
export const LEADERBOARD_MS = 6_000;

/** A question as it appears in this game: options already shuffled. */
export type GameQuestion = Question & {
  /** The correct option *after* shuffling. */
  answerIndex: number;
};

export type PlayerAnswer = {
  /** The index the player chose, in shuffled order. */
  optionIndex: number;
  /** Milliseconds left on the clock when the answer was accepted. */
  timeRemainingMs: number;
  /** Arrived after the deadline: counted as an answer, scores 0. */
  late: boolean;
  correct: boolean;
  points: number;
};

export type TriviaPlayer = {
  id: string;
  name: string;
  team: string | null;
  score: number;
  /** Cumulative milliseconds taken to answer correctly; the tie-break (earlier wins). */
  cumulativeMs: number;
  consecutiveCorrect: number;
  bestStreak: number;
  correctCount: number;
  /** Points from the most recently scored question, for the reveal animation. */
  lastGain: number;
  lastRank: number;
  /** Number of questions this player has answered (for a "answered 4/5" summary). */
  answered: number;
  /** Question index at which this player joined; they score nothing for earlier questions. */
  joinedAtQuestion: number;
};

export type QuestionResult = {
  questionIndex: number;
  counts: number[];
  correctCount: number;
  fastestCorrectPlayerId: string | null;
};

export type TriviaState = {
  config: TriviaConfig;
  phase: TriviaPhase;
  questions: GameQuestion[];
  questionIndex: number;
  /** When the game object was created (used for the intro countdown). */
  createdAt: number;
  phaseStartedAt: number;
  deadline: number | null;
  /**
   * Non-null while paused. Set on the first tick after a `pause` command, so it is always a real
   * timestamp rather than an estimate made without a clock.
   */
  pausedAt: number | null;
  /** Set by `pause`, consumed by the next tick which stamps `pausedAt`. */
  pauseRequested: boolean;
  /** Set by `resume`, consumed by the next tick which shifts the timers. */
  resumeRequestedAt: number | null;
  players: TriviaPlayer[];
  /** Answers for the *current* question, keyed by playerId. */
  answers: Record<string, PlayerAnswer>;
  /** One entry per scored question, in order. */
  results: QuestionResult[];
  leaderboardVisible: boolean;
};

export type TriviaIntent = { type: 'answer'; optionIndex: number };

/**
 * Builds the game's question list.
 *
 * `questionIds` pins a specific set (host hand-pick) in author order; otherwise the whole bank is
 * used and optionally shuffled, then cut to `questionCount`. Shuffling happens here, once, so the
 * order is stable for the life of the game and identical for every observer.
 */
export function selectQuestions(
  config: TriviaConfig,
  bank: readonly Question[],
  rng: Rng,
): GameQuestion[] {
  const byId = new Map(bank.map((q) => [q.id, q]));
  const chosen = config.questionIds
    ? config.questionIds.map((id) => byId.get(id)).filter((q): q is Question => q !== undefined)
    : config.shuffleQuestions
      ? shuffle(rng, bank)
      : bank.slice();
  return chosen
    .slice(0, Math.min(config.questionCount, chosen.length))
    .map((q) => prepareQuestion(q, rng, config.shuffleOptions));
}

function prepareQuestion(question: Question, rng: Rng, shuffleOptions: boolean): GameQuestion {
  if (!shuffleOptions) return { ...question, answerIndex: question.correctIndex };
  // Shuffle indices, then read the options through the permutation: this keeps the correct answer
  // tracked by identity rather than by matching text.
  const order = shuffle(
    rng,
    question.options.map((_, i) => i),
  );
  const answerIndex = order.indexOf(question.correctIndex);
  return {
    ...question,
    // order is a permutation of this question's option indices, so the lookup is always defined.
    options: order.map((i) => question.options[i] ?? ''),
    answerIndex: answerIndex === -1 ? question.correctIndex : answerIndex,
  };
}

function windowFor(config: TriviaConfig): number {
  return config.questionTimerSec * 1000;
}

function currentQuestion(state: TriviaState): GameQuestion | undefined {
  return state.questions[state.questionIndex];
}

/** Milliseconds left on the current question at `now`, never negative. */
function remainingMs(state: TriviaState, now: number): number {
  if (state.deadline === null) return 0;
  return Math.max(0, state.deadline - now);
}

/** Enters a phase, clearing any pause and starting a fresh timer. */
function enterPhase(
  state: TriviaState,
  phase: TriviaPhase,
  now: number,
  durationMs: number | null,
): TriviaState {
  return {
    ...state,
    phase,
    phaseStartedAt: now,
    pausedAt: null,
    pauseRequested: false,
    resumeRequestedAt: null,
    deadline: durationMs === null ? null : now + durationMs,
  };
}

/**
 * Resumes a paused game at `now`, pushing every timestamp forward by the pause duration.
 *
 * Shifting the *deadline* (rather than recomputing it) preserves however much time was left when the
 * pause happened, so pausing mid-question cannot be used to gain thinking time.
 */
function resumeAt(state: TriviaState, now: number): TriviaState {
  if (state.pausedAt === null) return { ...state, resumeRequestedAt: null };
  const pausedFor = Math.max(0, now - state.pausedAt);
  return {
    ...state,
    pausedAt: null,
    resumeRequestedAt: null,
    phaseStartedAt: state.phaseStartedAt + pausedFor,
    deadline: state.deadline === null ? null : state.deadline + pausedFor,
  };
}

function toRankEntry(p: TriviaPlayer): {
  playerId: string;
  name: string;
  team: string | null;
  score: number;
  tiebreak: number;
} {
  return { playerId: p.id, name: p.name, team: p.team, score: p.score, tiebreak: p.cumulativeMs };
}

function rank(state: TriviaState): Standing[] {
  return rankStandings(state.players.map(toRankEntry));
}

/** Moves to the next question, or finishes the game when the list is exhausted. */
function advance(state: TriviaState, now: number): TriviaState {
  const nextIndex = state.questionIndex + 1;
  if (nextIndex >= state.questions.length) {
    return enterPhase(state, 'finished', now, null);
  }
  return enterPhase(
    { ...state, questionIndex: nextIndex, answers: {} },
    'question',
    now,
    windowFor(state.config),
  );
}

/**
 * Scores the current question and records its distribution.
 *
 * Scoring is deferred to the lock so streaks are evaluated in a deterministic order — fastest answer
 * first — instead of in whatever order frames happened to arrive.
 */
function lockCurrentQuestion(state: TriviaState): TriviaState {
  const question = currentQuestion(state);
  if (!question) return state;
  const win = windowFor(state.config);
  const counts = question.options.map(() => 0);
  const players = state.players.map((p) => ({ ...p }));
  const byId = new Map(players.map((p) => [p.id, p]));

  const ordered = Object.entries(state.answers)
    .map(([playerId, answer]) => ({ playerId, answer }))
    .sort(
      (a, b) =>
        b.answer.timeRemainingMs - a.answer.timeRemainingMs || a.playerId.localeCompare(b.playerId),
    );

  const scored: Record<string, PlayerAnswer> = {};
  let correctCount = 0;
  let fastestCorrect: { id: string; ms: number } | null = null;

  for (const { playerId, answer } of ordered) {
    const player = byId.get(playerId);
    if (!player) continue;
    counts[answer.optionIndex] = (counts[answer.optionIndex] ?? 0) + 1;
    const correct = !answer.late && answer.optionIndex === question.answerIndex;
    const elapsed = win - answer.timeRemainingMs;

    if (correct) {
      player.consecutiveCorrect += 1;
      player.bestStreak = Math.max(player.bestStreak, player.consecutiveCorrect);
      player.correctCount += 1;
      player.cumulativeMs += elapsed;
      correctCount += 1;
      if (!fastestCorrect || elapsed < fastestCorrect.ms)
        fastestCorrect = { id: playerId, ms: elapsed };
    } else {
      player.consecutiveCorrect = 0;
    }

    const points = answerPoints({
      correct,
      basePoints: state.config.pointsBase,
      timeRemainingMs: answer.timeRemainingMs,
      windowMs: win,
      speedBonusEnabled: state.config.speedBonus,
      consecutiveCorrect: player.consecutiveCorrect,
      streakBonusEnabled: state.config.streakBonus,
    });
    player.score += points;
    player.lastGain = points;
    scored[playerId] = { ...answer, correct, points };
  }

  // A player who did not answer gains nothing and loses the streak.
  for (const player of players) {
    if (!scored[player.id]) {
      player.consecutiveCorrect = 0;
      player.lastGain = 0;
    }
  }

  const rankById = new Map(rank({ ...state, players }).map((s) => [s.playerId, s.rank]));
  for (const player of players) player.lastRank = rankById.get(player.id) ?? player.lastRank;

  return {
    ...state,
    players,
    answers: scored,
    results: [
      ...state.results,
      {
        questionIndex: state.questionIndex,
        counts,
        correctCount,
        fastestCorrectPlayerId: fastestCorrect?.id ?? null,
      },
    ],
  };
}

/**
 * Team aggregation.
 *
 * - `sum` — every member's score, so a bigger team carries more weight.
 * - `average` — the mean, so headcount is not an advantage.
 * - `best-N` — only the top N members, so one strong player lifts a quiet team.
 */
export function teamScores(state: TriviaState): { team: string; score: number; members: number }[] {
  const mode = state.config.teamMode;
  if (!mode) return [];
  const groups = new Map<string, number[]>();
  for (const p of state.players) {
    if (p.team === null) continue;
    const list = groups.get(p.team) ?? [];
    list.push(p.score);
    groups.set(p.team, list);
  }
  const out: { team: string; score: number; members: number }[] = [];
  for (const [team, scores] of groups) {
    const sorted = scores.slice().sort((a, b) => b - a);
    const total = sorted.reduce((a, b) => a + b, 0);
    const score =
      mode === 'sum'
        ? total
        : mode === 'average'
          ? Math.round(total / sorted.length)
          : sorted.slice(0, state.config.teamBestN).reduce((a, b) => a + b, 0);
    out.push({ team, score, members: sorted.length });
  }
  return out.sort((a, b) => b.score - a.score || a.team.localeCompare(b.team));
}

function buildPlayerView(state: TriviaState, playerId: string): PlayerViewModel {
  const question = currentQuestion(state);
  const self = state.players.find((p) => p.id === playerId);
  const myAnswer = state.answers[playerId];
  const revealed =
    state.phase === 'reveal' || state.phase === 'leaderboard' || state.phase === 'finished';
  return {
    phase: state.phase,
    deadline: state.deadline,
    paused: state.pausedAt !== null,
    data: {
      questionIndex: state.questionIndex,
      questionCount: state.questions.length,
      questionText: question?.text ?? null,
      // Options are the answer buttons, so phones get them too. No image: that is a host element.
      options: question?.options ?? [],
      selectedIndex: myAnswer?.optionIndex ?? null,
      // The full answer window, so the client's timer bar has an honest denominator. Not secret:
      // the countdown already exposes how much time is left.
      windowMs: windowFor(state.config),
      // The answer and explanation exist on the wire only once answers are locked, so a modified or
      // curious client cannot read the answer early.
      correctIndex: revealed ? (question?.answerIndex ?? null) : null,
      explanation: revealed ? (question?.explanation ?? null) : null,
      streak: self?.consecutiveCorrect ?? 0,
      lastGain: self?.lastGain ?? 0,
      // The time this player had left when their answer was accepted, exposed only after reveal so
      // it can never be used to infer the answer early. It makes the awarded points auditable from
      // the client, which is what the P4 acceptance test recomputes against.
      timeRemainingMs: revealed ? (myAnswer?.timeRemainingMs ?? null) : null,
      score: self?.score ?? 0,
      rank: self?.lastRank ?? 0,
    },
  };
}

/**
 * Builds a Trivia module under a given id.
 *
 * Trivia and the festive Christmas & Bible quiz are the same game: same phases, same scoring, same
 * speed and streak bonuses. The only difference is which question bank is loaded, and that happens in
 * the server adapter - so the rules must not be duplicated. Exposing the module under a second id is
 * what lets a second title exist without a second implementation that would drift.
 *
 * `triviaModule` below is this function applied to `'trivia'`, so every existing caller and test is
 * unaffected.
 */
export function createTriviaModule(
  id: GameId,
): GameModule<TriviaConfig, TriviaState, TriviaIntent> {
  return { ...triviaRules, id };
}

/** The trivia rules themselves, independent of what the game is called. */
const triviaRules: Omit<GameModule<TriviaConfig, TriviaState, TriviaIntent>, 'id'> = {
  validateConfig(raw: unknown): TriviaConfig {
    return triviaConfigSchema.parse(raw ?? {});
  },

  /**
   * Creates the game in its `intro` phase.
   *
   * `init` does not receive the question bank (the contract predates it), so the server calls
   * `loadQuestions` before the first tick. A game with no questions stays in `intro` and refuses to
   * start, rather than showing a blank question.
   */
  init(config, players, _rng, _now) {
    return {
      config,
      phase: 'intro',
      questions: [],
      questionIndex: 0,
      createdAt: _now,
      phaseStartedAt: _now,
      deadline: null,
      pausedAt: null,
      pauseRequested: false,
      resumeRequestedAt: null,
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        score: 0,
        cumulativeMs: 0,
        consecutiveCorrect: 0,
        bestStreak: 0,
        correctCount: 0,
        lastGain: 0,
        lastRank: 0,
        answered: 0,
        joinedAtQuestion: 0,
      })),
      answers: {},
      results: [],
      leaderboardVisible: false,
    };
  },

  onIntent(state, playerId, intent, ctx: IntentContext): Result<TriviaState> {
    if (state.phase !== 'question') return err('WRONG_PHASE', 'Answers are closed.');
    if (state.pausedAt !== null) return err('PAUSED', 'The game is paused.');
    const player = state.players.find((p) => p.id === playerId);
    if (!player) return err('NOT_IN_GAME', 'You are not in this game.');
    // First answer locks: no changing it.
    if (state.answers[playerId]) return err('ALREADY_ANSWERED', 'You already answered.');
    const question = currentQuestion(state);
    if (!question) return err('NO_QUESTION', 'There is no question to answer.');
    const index = intent.optionIndex;
    if (!Number.isInteger(index) || index < 0 || index >= question.options.length) {
      return err('INVALID_OPTION', 'That answer does not exist.');
    }

    const remaining = remainingMs(state, ctx.effectiveTs);
    const answer: PlayerAnswer = {
      optionIndex: index,
      timeRemainingMs: remaining,
      late: remaining <= 0,
      correct: false,
      points: 0,
    };
    const answers = { ...state.answers, [playerId]: answer };
    const counted = state.players.map((p) =>
      p.id === playerId ? { ...p, answered: p.answered + 1 } : p,
    );
    const next: TriviaState = { ...state, answers, players: counted };

    // Everyone has answered: close the window now instead of making the room wait out the clock.
    if (state.players.length > 0 && Object.keys(answers).length >= state.players.length) {
      return ok(enterPhase(lockCurrentQuestion(next), 'locked', ctx.serverTs, LOCKED_MS));
    }
    return ok(next);
  },

  onTick(state, ctx) {
    const now = ctx.now;
    // Timers only advance when ticking, and a paused game is not advanced at all — including the
    // pause/resume bookkeeping, which is done here because `onFacilitator` has no clock.
    const resumed = state.resumeRequestedAt === null ? state : resumeAt(state, now);
    if (resumed.pausedAt !== null) return resumed;
    // A pause request is stamped on the next tick, so `pausedAt` is always a real timestamp.
    if (resumed.pauseRequested) {
      return { ...resumed, pauseRequested: false, pausedAt: now };
    }
    if (resumed.deadline === null || now < resumed.deadline) return resumed;
    switch (resumed.phase) {
      case 'question':
        return enterPhase(lockCurrentQuestion(resumed), 'locked', now, LOCKED_MS);
      case 'locked':
        return enterPhase(resumed, 'reveal', now, REVEAL_MS);
      case 'reveal':
        return enterPhase(resumed, 'leaderboard', now, LEADERBOARD_MS);
      case 'leaderboard':
        return advance(resumed, now);
      default:
        return resumed;
    }
  },

  onFacilitator(state, cmd: FacilitatorCmd): Result<TriviaState> {
    switch (cmd.type) {
      case 'start': {
        if (state.phase !== 'intro') return err('WRONG_PHASE', 'The game already started.');
        if (state.questions.length === 0)
          return err('NO_QUESTIONS', 'There are no questions loaded.');
        return ok(enterPhase(state, 'question', state.phaseStartedAt, windowFor(state.config)));
      }
      case 'pause': {
        if (state.pausedAt !== null || state.pauseRequested)
          return err('ALREADY_PAUSED', 'The game is already paused.');
        if (state.phase === 'finished' || state.phase === 'intro') {
          return err('WRONG_PHASE', 'There is nothing to pause.');
        }
        return ok({ ...state, pauseRequested: true });
      }
      case 'resume': {
        if (state.pausedAt === null) return err('NOT_PAUSED', 'The game is not paused.');
        if (state.resumeRequestedAt !== null) return err('NOT_PAUSED', 'The game is not paused.');
        return ok({ ...state, resumeRequestedAt: 0 });
      }
      case 'skip': {
        if (state.phase === 'finished') return err('WRONG_PHASE', 'The game is over.');
        if (state.phase === 'intro') return err('WRONG_PHASE', 'The game has not started.');
        return ok(advance(state, state.phaseStartedAt));
      }
      case 'extendTimer': {
        if (state.deadline === null) return err('NO_TIMER', 'There is no timer to extend.');
        const amount = Math.max(0, Math.min(60_000, cmd.amountMs));
        return ok({ ...state, deadline: state.deadline + amount });
      }
      case 'showLeaderboard':
        return ok({ ...state, leaderboardVisible: true });
      case 'hideLeaderboard':
        return ok({ ...state, leaderboardVisible: false });
      case 'endGame':
        return ok(enterPhase(state, 'finished', state.phaseStartedAt, null));
      case 'override':
        return err('UNSUPPORTED', 'Trivia does not accept overrides.');
      default:
        return err('UNSUPPORTED', 'Unknown facilitator command.');
    }
  },

  hostView(state): HostViewModel {
    const question = currentQuestion(state);
    const result = state.results[state.results.length - 1];
    const revealed = state.phase === 'reveal' || state.phase === 'leaderboard';
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.pausedAt !== null,
      data: {
        questionIndex: state.questionIndex,
        questionCount: state.questions.length,
        question: question
          ? {
              id: question.id,
              text: question.text,
              options: question.options,
              imageUrl: question.imageUrl ?? null,
              category: question.category ?? null,
            }
          : null,
        correctIndex: revealed ? (question?.answerIndex ?? null) : null,
        explanation: revealed ? (question?.explanation ?? null) : null,
        answered: Object.keys(state.answers).length,
        windowMs: windowFor(state.config),
        total: state.players.length,
        distribution: result?.counts ?? [],
        fastestCorrectPlayerId: result?.fastestCorrectPlayerId ?? null,
        // The final board must stay on screen once the game ends, or the host has nothing to show.
        leaderboard:
          state.leaderboardVisible || state.phase === 'leaderboard' || state.phase === 'finished'
            ? rank(state)
            : null,
        teams: teamScores(state),
      },
    };
  },

  playerView(state, playerId): PlayerViewModel {
    return buildPlayerView(state, playerId);
  },

  standings(state): Standing[] {
    return rank(state);
  },

  isComplete(state): boolean {
    return state.phase === 'finished';
  },

  addPlayer(state, player: PlayerRef, _now): TriviaState {
    if (state.players.some((p) => p.id === player.id)) return state;
    return {
      ...state,
      players: [
        ...state.players,
        {
          id: player.id,
          name: player.name,
          team: player.team,
          score: 0,
          cumulativeMs: 0,
          consecutiveCorrect: 0,
          bestStreak: 0,
          correctCount: 0,
          lastGain: 0,
          lastRank: 0,
          answered: 0,
          // Joined mid-game: earlier questions are worth nothing to them.
          joinedAtQuestion: state.questionIndex,
        },
      ],
    };
  },
};

/** Trivia as it is normally named, and as every caller and test already expects it. */
export const triviaModule: GameModule<TriviaConfig, TriviaState, TriviaIntent> =
  createTriviaModule('trivia');

/** Attaches a prepared question list (called by the server runner before the game starts). */
export function loadQuestions(state: TriviaState, questions: GameQuestion[]): TriviaState {
  return { ...state, questions };
}
