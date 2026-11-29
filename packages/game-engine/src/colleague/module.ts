import type { Rng } from '@party/protocol';

import { err, ok, rankStandings, type Result, type Standing } from '../types.js';

import {
  COLLEAGUE_LIMITS,
  parseColleagueConfig,
  pointsForFact,
  type ColleagueConfig,
  type ColleagueEntry,
  type ColleagueSettings,
} from './config.js';
import { buildOptions, selectSubjects } from './options.js';

/**
 * Guess the Colleague (P8) — the room works out who a fun fact belongs to.
 *
 * Authority model: every fact, every name and every option list is decided on the server. A player
 * frame carries only the facts shown so far and the option labels; the mapping from option to
 * colleague is applied in the state, and the correct option index is never sent to a player until
 * they have answered or the round has closed. That matters more here than in the other games,
 * because the "answer" is a real person's name and the facts are personal.
 */

export type ColleagueIntent = { type: 'answer'; optionIndex: number };

export type ColleaguePhase = 'intro' | 'reveal' | 'answer' | 'result' | 'score' | 'finished';

export type ColleaguePlayer = {
  id: string;
  name: string;
  score: number;
  /** How many rounds this player answered correctly. */
  correct: number;
};

/** Per-round answer tally. */
export type ColleagueAnswer = {
  playerId: string;
  optionIndex: number;
  correct: boolean;
  points: number;
  at: number;
};

export type ColleagueState = {
  phase: ColleaguePhase;
  config: ColleagueConfig;
  players: ColleaguePlayer[];
  /** Subjects for every round, chosen once so the board never repeats a colleague. */
  rounds: ColleagueEntry[];
  /**
   * Option order and answer index for every round, dealt up front.
   *
   * Pre-dealing is what lets `nextRound` work without an rng: `onFacilitator` has no randomness
   * source (the module contract passes none), so a round that had to be shuffled on demand could
   * only ever be advanced by the server. Dealing the whole board at `init` keeps the module pure and
   * keeps the shuffles unpredictable to anyone watching.
   */
  dealt: { names: string[]; answerIndex: number }[];
  roundIndex: number;
  /** How many of the subject's facts are on screen (1..facts.length). */
  factsShown: number;
  /** Option names for the current round. */
  options: string[];
  /** Index of the correct option. Never exposed to players before they answer. */
  answerIndex: number;
  deadline: number | null;
  answers: ColleagueAnswer[];
  roundCompleteAt: number | null;
  paused: boolean;
  pausedRemainingMs: number | null;
  /** Mirrors `Date.now()` for the pure facilitator path (see D-0xx note in the draw module). */
  clockMs: number;
};

function playerOf(state: ColleagueState, id: string): ColleaguePlayer | undefined {
  return state.players.find((p) => p.id === id);
}

function subjectOf(state: ColleagueState): ColleagueEntry | null {
  return state.rounds[state.roundIndex] ?? null;
}

/** Opens round `roundIndex`, showing only its first fact. */
function openRound(state: ColleagueState, roundIndex: number, now: number): ColleagueState {
  const subject = state.rounds[roundIndex];
  if (!subject) {
    return { ...state, phase: 'finished', roundIndex, deadline: null, answerIndex: 0, options: [] };
  }
  // The board is dealt at init, so every round already has its option order: the facilitator path
  // needs no rng to open the next one. States only ever come from `init` (and its own transitions),
  // so a missing entry here cannot happen and is not "handled" with a guess.
  const built = state.dealt[roundIndex];
  if (!built) throw new Error('colleague: round deal is missing');
  return {
    ...state,
    phase: 'reveal',
    roundIndex,
    factsShown: 1,
    options: built.names,
    answerIndex: built.answerIndex,
    deadline: now + state.config.revealMs,
    answers: [],
    roundCompleteAt: null,
    paused: false,
    pausedRemainingMs: null,
    clockMs: now,
  };
}

/** Moves to the answer phase once every fact is showing, or when the reveal timer runs out. */
function startAnswering(state: ColleagueState, now: number): ColleagueState {
  return { ...state, phase: 'answer', deadline: now + state.config.answerMs, clockMs: now };
}

/** Scores the round and moves to `result`. */
function closeRound(state: ColleagueState, now: number): ColleagueState {
  const players = state.players.map((p) => {
    const answer = state.answers.find((a) => a.playerId === p.id);
    if (!answer?.correct) return p;
    return { ...p, score: p.score + answer.points, correct: p.correct + 1 };
  });
  return {
    ...state,
    players,
    phase: 'result',
    deadline: null,
    roundCompleteAt: now,
    clockMs: now,
  };
}

/** The ranked board; a plain function so both standings and the view can call it. */
function standingsOf(state: ColleagueState): Standing[] {
  return rankStandings(
    state.players.map((p) => ({
      playerId: p.id,
      name: p.name,
      team: null,
      score: p.score,
      // A correct answer given on fewer facts is the better performance at equal score.
      tiebreak: -p.correct,
    })),
  );
}

export const colleagueModule = {
  id: 'colleague' as const,

  validateConfig(raw: unknown): ColleagueConfig {
    return parseColleagueConfig(raw);
  },

  init(
    config: ColleagueConfig,
    players: { id: string; name: string; team: string | null }[],
    rng: Rng,
    now: number,
  ): ColleagueState {
    const rounds = selectSubjects(config.entries, config.roundCount, rng);
    // Deal every round's options now; see `dealt` on ColleagueState for why.
    const dealt = rounds.map((subject) => buildOptions(subject, rounds, rng));
    const base: ColleagueState = {
      phase: 'intro',
      config,
      players: players.map((p) => ({ id: p.id, name: p.name, score: 0, correct: 0 })),
      rounds,
      dealt,
      roundIndex: 0,
      factsShown: 0,
      options: [],
      answerIndex: 0,
      deadline: null,
      answers: [],
      roundCompleteAt: null,
      paused: false,
      pausedRemainingMs: null,
      clockMs: now,
    };
    return openRound(base, 0, now);
  },

  onIntent(
    state: ColleagueState,
    playerId: string,
    intent: ColleagueIntent,
    ctx: { serverTs: number; effectiveTs: number; rttMs: number },
  ): Result<ColleagueState> {
    // Intents arrive over the socket as arbitrary JSON, so the compiled type is a promise the server
    // cannot keep. Reading through `unknown` keeps this guard real rather than provably dead: against
    // the closed union TypeScript would narrow to `never` and delete the check itself.
    const raw = intent as unknown as { type?: unknown; optionIndex?: unknown };
    if (raw.type !== 'answer') return err('INVALID_PAYLOAD', 'Unknown intent.');
    const optionIndex = typeof raw.optionIndex === 'number' ? raw.optionIndex : Number.NaN;
    if (state.phase !== 'answer') return err('WRONG_PHASE', 'Answers are closed.');
    if (state.paused) return err('PAUSED', 'The game is paused.');
    const player = playerOf(state, playerId);
    if (!player) return err('NOT_IN_GAME', 'You are not playing this game.');
    if (state.answers.some((a) => a.playerId === playerId)) {
      return err('ALREADY_ANSWERED', 'You already answered this one.');
    }
    if (
      !Number.isInteger(intent.optionIndex) ||
      intent.optionIndex < 0 ||
      intent.optionIndex >= state.options.length
    ) {
      return err('INVALID_PAYLOAD', 'That is not one of the options.');
    }

    const correct = optionIndex === state.answerIndex;
    const points = correct ? pointsForFact(state.factsShown, state.config, maxFactsOf(state)) : 0;
    const answer: ColleagueAnswer = {
      playerId,
      optionIndex,
      correct,
      points,
      at: ctx.effectiveTs,
    };
    const next: ColleagueState = {
      ...state,
      answers: [...state.answers, answer],
      clockMs: ctx.effectiveTs,
    };
    // Everyone answering closes the round early rather than making the room wait out the timer.
    if (next.answers.length >= next.players.length) return ok(closeRound(next, ctx.effectiveTs));
    return ok(next);
  },

  onTick(state: ColleagueState, ctx: { now: number }): ColleagueState {
    const clocked: ColleagueState = { ...state, clockMs: ctx.now };
    if (state.paused) return clocked;
    const deadline = state.deadline;
    if (deadline === null) return clocked;
    if (ctx.now < deadline) return clocked;

    if (state.phase === 'reveal') {
      // Time on a fact ran out: show the next one, or start answering if that was the last.
      const subject = subjectOf(state);
      const total = subject?.facts.length ?? 1;
      if (state.factsShown < total) {
        return {
          ...clocked,
          factsShown: state.factsShown + 1,
          deadline: ctx.now + state.config.revealMs,
        };
      }
      return startAnswering(clocked, ctx.now);
    }
    if (state.phase === 'answer') {
      return closeRound(clocked, ctx.now);
    }
    return clocked;
  },

  onFacilitator(
    state: ColleagueState,
    cmd: { type: string; amountMs?: number; data?: unknown },
  ): Result<ColleagueState> {
    const now = state.clockMs;
    switch (cmd.type) {
      case 'start': {
        // `intro` never happens in practice (init opens a round) but keeping it symmetric means a
        // restored state cannot wedge here.
        if (state.phase !== 'intro') return err('WRONG_PHASE', 'The game is already under way.');
        return ok(state);
      }
      case 'skip': {
        switch (state.phase) {
          case 'reveal': {
            const subject = subjectOf(state);
            const total = subject?.facts.length ?? 1;
            if (state.factsShown < total) {
              return ok({
                ...state,
                factsShown: state.factsShown + 1,
                deadline: now + state.config.revealMs,
              });
            }
            return ok(startAnswering(state, now));
          }
          case 'answer':
            return ok(closeRound(state, now));
          case 'result': {
            if (state.roundIndex + 1 >= state.rounds.length) {
              return ok({ ...state, phase: 'finished', deadline: null });
            }
            return err('USE_NEXT_ROUND', 'The server deals the next colleague.');
          }
          case 'score':
            return ok({ ...state, phase: 'finished', deadline: null });
          default:
            return err('WRONG_PHASE', 'There is nothing to skip.');
        }
      }
      case 'nextRound': {
        if (state.phase !== 'result') return err('WRONG_PHASE', 'The round is not over.');
        return err('USE_NEXT_ROUND', 'The server deals the next colleague.');
      }
      case 'pause': {
        if (state.paused) return err('WRONG_PHASE', 'Already paused.');
        const remaining = state.deadline === null ? null : Math.max(0, state.deadline - now);
        return ok({
          ...state,
          paused: true,
          pausedRemainingMs: remaining,
          deadline: null,
          clockMs: now,
        });
      }
      case 'resume': {
        if (!state.paused) return err('WRONG_PHASE', 'Not paused.');
        const remaining = state.pausedRemainingMs;
        return ok({
          ...state,
          paused: false,
          pausedRemainingMs: null,
          deadline: remaining === null ? null : now + remaining,
          clockMs: now,
        });
      }
      case 'override': {
        const data = (cmd.data ?? {}) as { type?: string; optionId?: string };
        // The board is pre-dealt, so opening the next round needs no rng and the facilitator path can
        // do it directly. The verb is also on the server's per-game allow-list (D-046), so a client
        // cannot invent one.
        if (data.type === 'nextRound') {
          if (state.phase !== 'result') return err('WRONG_PHASE', 'The round is not over.');
          return ok(openRound(state, state.roundIndex + 1, now));
        }
        if (data.type === 'exclude' && typeof data.optionId === 'string') {
          // Excluding a colleague means dropping them from the remaining order, not deleting them.
          const rounds = state.rounds.filter((r) => r.id !== data.optionId);
          const current = state.rounds[state.roundIndex];
          if (current?.id === data.optionId) {
            return err('NOT_ALLOWED', 'That colleague is already on the board.');
          }
          return ok({ ...state, rounds });
        }
        return err('INVALID_PAYLOAD', 'Unknown override.');
      }
      default:
        return err('INVALID_PAYLOAD', 'Unknown facilitator command.');
    }
  },

  hostView(state: ColleagueState) {
    const subject = subjectOf(state);
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.paused,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.rounds.length,
        /** The host projects the board, so it knows the answer. */
        facts: subject ? subject.facts.slice(0, state.factsShown) : [],
        factsTotal: subject?.facts.length ?? 0,
        options: state.options,
        // Only once answers are closed — a correct highlight mid-question is the spoiler.
        answerIndex:
          state.phase === 'result' || state.phase === 'finished' ? state.answerIndex : null,
        answeredCount: state.answers.length,
        playerCount: state.players.length,
        correctCount: state.answers.filter((a) => a.correct).length,
        photoUrl:
          subject && state.config.showPhotos && state.phase !== 'reveal' ? subject.photoKey : null,
        subjectName:
          state.phase === 'result' || state.phase === 'finished' ? (subject?.name ?? null) : null,
        /**
         * The board, only once the game is over. The host projects the final standings, and sending
         * them earlier would let a host screen left on the projector spoil the next question.
         */
        leaderboard: state.phase === 'finished' ? standingsOf(state) : [],
      },
    };
  },

  playerView(state: ColleagueState, playerId: string) {
    const subject = subjectOf(state);
    const player = playerOf(state, playerId);
    const mine = state.answers.find((a) => a.playerId === playerId) ?? null;
    // A player learns the right answer only after they have answered or the round has closed.
    const revealed = state.phase === 'result' || state.phase === 'finished';
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.paused,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.rounds.length,
        facts: subject ? subject.facts.slice(0, state.factsShown) : [],
        factsTotal: subject?.facts.length ?? 0,
        options: state.options,
        /** This player's own choice, so the UI can show it as selected. */
        myAnswerIndex: mine?.optionIndex ?? null,
        myAnswerCorrect: mine?.correct ?? null,
        myPoints: mine?.points ?? 0,
        answerIndex: revealed || mine ? state.answerIndex : null,
        score: player?.score ?? 0,
        answeredCount: state.answers.length,
        playerCount: state.players.length,
        // The photo is shown only once the round is over, and only if the submitter consented.
        photoUrl: revealed && state.config.showPhotos ? (subject?.photoKey ?? null) : null,
        /**
         * The final board, only once the game is over. Players get it because a party game has to end
         * with everyone knowing where they finished; nothing earlier, because a board mid-game would
         * tell a player exactly how many others still had to answer.
         */
        leaderboard: state.phase === 'finished' ? standingsOf(state) : [],
      },
    };
  },

  standings(state: ColleagueState) {
    return standingsOf(state);
  },

  isComplete(state: ColleagueState): boolean {
    return state.phase === 'finished';
  },

  addPlayer(
    state: ColleagueState,
    player: { id: string; name: string },
    _now: number,
  ): ColleagueState {
    if (state.players.some((p) => p.id === player.id)) return state;
    return {
      ...state,
      players: [...state.players, { id: player.id, name: player.name, score: 0, correct: 0 }],
    };
  },
};

/** The largest fact count among this game's subjects, used to scale the points curve. */
function maxFactsOf(state: ColleagueState): number {
  // Explicitly typed: `COLLEAGUE_LIMITS` is `as const`, so its members are literal types and
  // `Math.max` would otherwise be narrowed to the literal `1`.
  let max: number = COLLEAGUE_LIMITS.minFacts;
  for (const entry of state.rounds) max = Math.max(max, entry.facts.length);
  return max;
}

/** Settings shim so `pointsForFact` can be called with the config directly. */
export type { ColleagueSettings };
