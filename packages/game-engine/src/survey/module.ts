import type { Rng } from '@party/protocol';

import { err, ok, rankStandings, type Result } from '../types.js';

import { arbitrateBuzz, type Buzz } from './buzzer.js';
import { multiplierFor, parseSurveyConfig, type SurveyConfig } from './config.js';
import { matchAnswer } from './match.js';

/**
 * Survey Showdown (P6) — a Family-Feud-style team game.
 *
 * Authority model: the server decides everything that a player could otherwise forge. Buzz winners
 * come from RTT-compensated times, matching is done server-side against the hidden pack, and only
 * the controlling team's captain may guess. Hidden answer text never appears in a player view before
 * `reveal_all`; a test asserts that by scanning the serialized view.
 */

export type SurveyIntent =
  { type: 'buzz' } | { type: 'guess'; text: string } | { type: 'suggest'; text: string };

export type SurveyPhase =
  'question' | 'faceoff' | 'play' | 'steal' | 'reveal_all' | 'score' | 'finished';

export type SurveyTeam = {
  id: string;
  name: string;
  playerIds: string[];
  captainId: string | null;
  score: number;
};

export type Suggestion = {
  fromId: string;
  fromName: string;
  text: string;
  at: number;
};

export type SurveyState = {
  phase: SurveyPhase;
  config: SurveyConfig;
  teams: SurveyTeam[];
  roundIndex: number;
  /** Question order chosen from the seed, so a replay deals the same board. */
  questionOrder: string[];
  questionId: string | null;
  revealed: string[];
  strikes: number;
  /** 0-based index of an answer the matcher rejected, held for the facilitator's "accept as X". */
  pendingReject: { answerId: string } | null;
  buzzes: Buzz[];
  buzzWinner: string | null;
  controllingTeam: string | null;
  /** Tie wins per team, so consecutive ties rotate fairly (D-051). */
  tieWins: Record<string, number>;
  tiesSoFar: number;
  suggestions: Record<string, Suggestion[]>;
  captainsByRound: string[];
  multipliers: number[];
  /** Player id → cumulative response time, used as the standings tiebreak. */
  responseMs: Record<string, number>;
  deadline: number | null;
  /** True while paused. A separate flag from the deadline: a phase may legitimately have none. */
  paused: boolean;
  /** Milliseconds left on the clock at the moment of pausing, restored on resume. */
  pausedRemainingMs: number | null;
  leaderboardVisible: boolean;
  startedAt: number;
};

const MAX_SUGGESTION_LENGTH = 60;
const MAX_SUGGESTIONS = 20;

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const a = copy[i];
    const b = copy[j];
    if (a !== undefined && b !== undefined) {
      copy[i] = b;
      copy[j] = a;
    }
  }
  return copy;
}

/**
 * Deals players into `teamCount` teams, round-robin in shuffled order.
 *
 * Round-robin over a shuffled list is balanced by construction (sizes differ by at most one) and
 * deterministic for a seed. A player who already has a team keeps it, which lets `addPlayer` extend
 * a room without reshuffling everyone mid-game.
 */
function balance(
  players: readonly { id: string; team: string | null }[],
  teamCount: number,
  rng: Rng,
): string[][] {
  const teams: string[][] = Array.from({ length: teamCount }, () => []);
  const unassigned = players.filter((p) => p.team === null).map((p) => p.id);
  const deck = shuffled(unassigned, rng);
  deck.forEach((id, index) => {
    teams[index % teamCount]?.push(id);
  });
  return teams;
}

function currentQuestion(state: SurveyState) {
  return state.config.questions.find((q) => q.id === state.questionId) ?? null;
}

function teamOf(state: SurveyState, playerId: string): SurveyTeam | null {
  return state.teams.find((t) => t.playerIds.includes(playerId)) ?? null;
}

/** Re-derives captains for a round, rotating within each team. */
function captainsForRound(teams: SurveyTeam[], roundIndex: number): string[] {
  return teams.map((team) => {
    if (team.playerIds.length === 0) return '';
    return team.playerIds[roundIndex % team.playerIds.length] ?? '';
  });
}

function withCaptains(state: SurveyState, roundIndex: number): SurveyState {
  const captains = captainsForRound(state.teams, roundIndex);
  const alreadyRecorded = state.captainsByRound.length > roundIndex;
  return {
    ...state,
    // An empty team has no captain. Using '' here would make a kick-everyone team look like it
    // has a captain whose id is the empty string.
    teams: state.teams.map((team, i) => {
      const captain = captains[i];
      return { ...team, captainId: captain === undefined || captain === '' ? null : captain };
    }),
    // One entry per round: `init` records round 0, later rounds append. Re-recording would make the
    // rotation history lie about how often a player has captained.
    captainsByRound: alreadyRecorded
      ? state.captainsByRound
      : [...state.captainsByRound, ...captains.filter((c) => c !== '')],
  };
}

function beginRound(state: SurveyState, roundIndex: number, now: number): SurveyState {
  const questionId = state.questionOrder[roundIndex] ?? null;
  const withCaptainsState = withCaptains(state, roundIndex);
  return {
    ...withCaptainsState,
    phase: 'faceoff',
    roundIndex,
    questionId,
    revealed: [],
    strikes: 0,
    pendingReject: null,
    buzzes: [],
    buzzWinner: null,
    controllingTeam: null,
    suggestions: {},
    deadline: now + state.config.faceoffMs,
  };
}

/**
 * Reveals an answer: adds it to `revealed`, awards `points * multiplier` to the guessing team, and
 * clears any pending reject.
 */
function revealAndScore(state: SurveyState, teamId: string, answerId: string): SurveyState {
  const answer = currentQuestion(state)?.answers.find((a) => a.id === answerId);
  if (!answer) return state;
  const gained = Math.round(answer.points * multiplierFor(state.config, state.roundIndex));
  return {
    ...state,
    revealed: [...state.revealed, answerId],
    pendingReject: null,
    teams: state.teams.map((t) => (t.id === teamId ? { ...t, score: t.score + gained } : t)),
  };
}

function clearDeadline(state: SurveyState): SurveyState {
  return { ...state, deadline: null };
}

export const surveyModule = {
  id: 'survey' as const,

  validateConfig(raw: unknown): SurveyConfig {
    return parseSurveyConfig(raw);
  },

  init(
    config: SurveyConfig,
    players: readonly { id: string; name: string; team: string | null }[],
    rng: Rng,
    now: number,
  ): SurveyState {
    const balanced = balance(players, config.teamCount, rng);
    const teams: SurveyTeam[] = balanced.map((playerIds, index) => ({
      id: `team-${String(index)}`,
      name: `Team ${String(index + 1)}`,
      playerIds,
      captainId: null,
      score: 0,
    }));
    const questionOrder = shuffled(
      config.questions.map((q) => q.id),
      rng,
    );
    // Captains exist from the first frame: a team with no captain cannot buzz, and the buzz is the
    // very first thing that happens in the game.
    const initialCaptains = captainsForRound(teams, 0);
    const teamsWithCaptains = teams.map((team, i) => ({
      ...team,
      captainId: initialCaptains[i] ?? null,
    }));
    const state: SurveyState = {
      phase: 'question',
      config,
      teams: teamsWithCaptains,
      roundIndex: 0,
      questionOrder,
      // Deal round 0 immediately: the host screen shows the board the moment the game exists, and a
      // `null` prompt until `start` would render an empty host view.
      questionId: questionOrder[0] ?? null,
      revealed: [],
      strikes: 0,
      pendingReject: null,
      buzzes: [],
      buzzWinner: null,
      controllingTeam: null,
      tieWins: {},
      tiesSoFar: 0,
      suggestions: {},
      captainsByRound: initialCaptains.filter((c) => c !== ''),
      multipliers: Array.from({ length: config.roundCount }, (_, i) => multiplierFor(config, i)),
      responseMs: {},
      deadline: now + config.faceoffMs,
      paused: false,
      pausedRemainingMs: null,
      leaderboardVisible: false,
      startedAt: now,
    };
    return state;
  },

  onIntent(
    state: SurveyState,
    playerId: string,
    intent: SurveyIntent,
    ctx: { serverTs: number; effectiveTs: number; rttMs: number },
  ): Result<SurveyState> {
    switch (intent.type) {
      case 'buzz':
        return onBuzz(state, playerId, ctx);
      case 'guess':
        return onGuess(state, playerId, intent.text, ctx);
      case 'suggest':
        return onSuggest(state, playerId, intent.text, ctx);
      default:
        return err('UNKNOWN_INTENT', 'That action is not part of this game.');
    }
  },

  onTick(state: SurveyState, ctx: { now: number }): SurveyState {
    if (state.paused) return state;
    const now = ctx.now;
    const deadline = state.deadline;
    if (deadline === null || now < deadline) return state;

    if (state.phase === 'faceoff') {
      // Nobody buzzed: reveal the board and move on rather than stalling the room.
      return { ...clearDeadline(state), phase: 'reveal_all' };
    }
    if (state.phase === 'play') {
      // The controlling team ran out of time: hand the board over for a steal.
      const other = state.teams.find(
        (t) => t.id !== state.controllingTeam && t.playerIds.length > 0,
      );
      return {
        ...state,
        phase: 'steal',
        controllingTeam: other?.id ?? null,
        strikes: 0,
        deadline: now + state.config.guessMs,
      };
    }
    if (state.phase === 'steal') {
      return { ...clearDeadline(state), phase: 'reveal_all' };
    }
    return state;
  },

  onFacilitator(state: SurveyState, cmd: { type: string; data?: unknown }): Result<SurveyState> {
    switch (cmd.type) {
      case 'start':
        if (state.phase !== 'question' || state.roundIndex !== 0 || state.buzzes.length > 0) {
          return err('WRONG_PHASE', 'The game has already started.');
        }
        // Round 0's captains were assigned in `init`, so the buzzer works immediately.
        return ok(beginRound(state, 0, 0));
      case 'pause':
        if (state.paused) return err('ALREADY_PAUSED', 'The game is already paused.');
        // Capture the time left, not the absolute deadline: a phase may have no deadline at all,
        // and using the deadline as the pause flag made such a phase impossible to pause.
        return ok({
          ...state,
          paused: true,
          pausedRemainingMs: state.deadline === null ? null : Math.max(0, state.deadline),
          deadline: null,
        });
      case 'resume': {
        if (!state.paused) return err('NOT_PAUSED', 'The game is not paused.');
        // Restart the clock from now, with exactly the time that was left when it stopped.
        return ok({
          ...state,
          paused: false,
          pausedRemainingMs: null,
          deadline: state.pausedRemainingMs,
        });
      }
      case 'skip':
        return skipPhase(state);
      case 'showLeaderboard':
        return ok({ ...state, leaderboardVisible: true });
      case 'hideLeaderboard':
        return ok({ ...state, leaderboardVisible: false });
      /**
       * Ending a game is part of the facilitator contract, not a game-specific extra.
       *
       * Survey was the one game that never implemented it, so a host who ended a Survey Showdown got
       * "That command is not available in this game" and the room stayed locked in `in_game` forever —
       * no other game could be started in it. Found by the P10 soak, which cycles every game in one
       * room and therefore could not get past Survey.
       */
      case 'endGame':
        return ok({ ...state, phase: 'finished', deadline: null });
      case 'override':
        return onOverride(state, cmd.data);
      default:
        return err('UNKNOWN_COMMAND', 'That command is not available in this game.');
    }
  },

  hostView(state: SurveyState) {
    const question = currentQuestion(state);
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.paused,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.config.roundCount,
        prompt: question?.prompt ?? null,
        answers: (question?.answers ?? []).map((a) => ({
          id: a.id,
          text: a.text,
          points: a.points,
          revealed: state.revealed.includes(a.id),
        })),
        teams: state.teams.map((t) => ({
          id: t.id,
          name: t.name,
          score: t.score,
          members: t.playerIds.length,
        })),
        strikes: state.strikes,
        strikesAllowed: state.config.strikes,
        buzzWinner: state.buzzWinner,
        controllingTeam: state.controllingTeam,
        multiplier: multiplierFor(state.config, state.roundIndex),
        buzzed: state.buzzes.map((b) => b.teamId),
        leaderboardVisible: state.leaderboardVisible,
      },
    };
  },

  playerView(state: SurveyState, playerId: string) {
    const team = teamOf(state, playerId);
    const question = currentQuestion(state);
    const isCaptain = team?.captainId === playerId;
    const controlling = team?.id === state.controllingTeam;
    // Answer text is withheld until reveal_all, and while playing only the revealed rows are sent:
    // sending the full board with a `revealed` flag would hand every client the answers.
    const showAnswers =
      state.phase === 'reveal_all' || state.phase === 'score' || state.phase === 'finished';
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.paused,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.config.roundCount,
        prompt: question?.prompt ?? null,
        teamId: team?.id ?? null,
        teamName: team?.name ?? null,
        isCaptain,
        isControlling: controlling,
        canBuzz: state.phase === 'faceoff' && isCaptain,
        canGuess: (state.phase === 'play' || state.phase === 'steal') && isCaptain && controlling,
        strikes: state.strikes,
        strikesAllowed: state.config.strikes,
        score: team?.score ?? 0,
        // Only answers already revealed are ever named before the reveal.
        revealedAnswers: showAnswers
          ? (question?.answers ?? []).map((a) => ({ id: a.id, text: a.text, points: a.points }))
          : (question?.answers ?? [])
              .filter((a) => state.revealed.includes(a.id))
              .map((a) => ({ id: a.id, text: a.text, points: a.points })),
        // Teammate suggestions are shown to the captain only, and never leave their team.
        suggestions: isCaptain
          ? (state.suggestions[team.id] ?? []).map((s) => ({ text: s.text, fromName: s.fromName }))
          : [],
        leaderboardVisible: state.leaderboardVisible,
      },
    };
  },

  standings(state: SurveyState) {
    const members = state.teams.flatMap((team) =>
      team.playerIds.map((id) => ({
        playerId: id,
        name: id,
        team: team.id,
        score: team.score,
        tiebreak: state.responseMs[id] ?? 0,
      })),
    );
    return rankStandings(members);
  },

  isComplete(state: SurveyState): boolean {
    return state.phase === 'finished';
  },

  addPlayer(
    state: SurveyState,
    player: { id: string; name: string; team: string | null },
  ): SurveyState {
    if (state.teams.some((t) => t.playerIds.includes(player.id))) return state;
    // Join the smallest team so a mid-game joiner does not unbalance the board.
    const target = state.teams
      .slice()
      .sort((a, b) => a.playerIds.length - b.playerIds.length || a.id.localeCompare(b.id))[0];
    if (!target) return state;
    return {
      ...state,
      teams: state.teams.map((t) =>
        t.id === target.id ? { ...t, playerIds: [...t.playerIds, player.id] } : t,
      ),
    };
  },
} satisfies {
  id: 'survey';
  validateConfig(raw: unknown): SurveyConfig;
  init(
    config: SurveyConfig,
    players: readonly { id: string; name: string; team: string | null }[],
    rng: Rng,
    now: number,
  ): SurveyState;
  onIntent(
    state: SurveyState,
    playerId: string,
    intent: SurveyIntent,
    ctx: { serverTs: number; effectiveTs: number; rttMs: number },
  ): Result<SurveyState>;
  onTick(state: SurveyState, ctx: { now: number }): SurveyState;
  onFacilitator(state: SurveyState, cmd: { type: string; data?: unknown }): Result<SurveyState>;
  hostView(state: SurveyState): {
    phase: string;
    deadline: number | null;
    paused: boolean;
    data: unknown;
  };
  playerView(
    state: SurveyState,
    playerId: string,
  ): { phase: string; deadline: number | null; paused: boolean; data: unknown };
  standings(
    state: SurveyState,
  ): { playerId: string; name: string; score: number; rank: number; team: string | null }[];
  isComplete(state: SurveyState): boolean;
  addPlayer(
    state: SurveyState,
    player: { id: string; name: string; team: string | null },
  ): SurveyState;
};

function onBuzz(
  state: SurveyState,
  playerId: string,
  ctx: { serverTs: number; effectiveTs: number; rttMs: number },
): Result<SurveyState> {
  if (state.phase !== 'faceoff') return err('WRONG_PHASE', 'The buzzer is closed.');
  const team = teamOf(state, playerId);
  if (!team) return err('NOT_IN_GAME', 'You are not on a team.');
  if (team.captainId !== playerId) return err('NOT_CAPTAIN', 'Only the captain can buzz.');
  const already = state.buzzes.some((b) => b.teamId === team.id);

  const buzzes = already
    ? state.buzzes
    : [...state.buzzes, { teamId: team.id, effectiveTs: ctx.effectiveTs, serverTs: ctx.serverTs }];

  const outcome = arbitrateBuzz(
    buzzes,
    state.teams.map((t) => t.id),
    { tieStreaks: state.tieWins, tiesSoFar: state.tiesSoFar },
  );
  if (!outcome) return err('NO_BUZZ', 'No buzz was recorded.');

  const tieWins = outcome.tie
    ? { ...state.tieWins, [outcome.teamId]: (state.tieWins[outcome.teamId] ?? 0) + 1 }
    : state.tieWins;

  // A face-off is a race: the first team to press wins control and starts guessing. The window is
  // handled by the RTT tie-break, not by waiting for the other team to also press.
  return ok({
    ...state,
    buzzes,
    buzzWinner: outcome.teamId,
    tieWins,
    tiesSoFar: state.tiesSoFar + (outcome.tie ? 1 : 0),
    phase: 'play',
    strikes: 0,
    controllingTeam: outcome.teamId,
    // The guess window starts *now*, from the compensated press time — not from the faceoff
    // deadline. Adding to the old deadline meant a team that buzzed near the end of the faceoff got
    // only the remainder of it (and none at all once the deadline had passed), so the round skipped
    // straight to `steal` and the winning team never got to guess.
    deadline: ctx.effectiveTs + state.config.guessMs,
  });
}

function onGuess(
  state: SurveyState,
  playerId: string,
  text: string,
  ctx: { serverTs: number; effectiveTs: number; rttMs: number },
): Result<SurveyState> {
  if (state.phase !== 'play' && state.phase !== 'steal') {
    return err('WRONG_PHASE', 'Guessing is closed.');
  }
  const team = teamOf(state, playerId);
  if (!team) return err('NOT_IN_GAME', 'You are not on a team.');
  if (team.id !== state.controllingTeam)
    return err('NOT_CONTROLLING', 'Your team does not have control.');
  if (team.captainId !== playerId) return err('NOT_CAPTAIN', 'Only the captain can guess.');

  const question = currentQuestion(state);
  if (!question) return err('NO_QUESTION', 'There is no question in play.');

  const revealed = new Set(state.revealed);
  const result = matchAnswer(text, question.answers, revealed);
  const responseMs = {
    ...state.responseMs,
    [playerId]: (state.responseMs[playerId] ?? 0) + ctx.rttMs,
  };

  if (result.matched && result.answer) {
    const scored = revealAndScore({ ...state, responseMs }, team.id, result.answer.id);
    // A correct guess in play keeps the same team guessing; a steal ends the round.
    if (state.phase === 'steal') {
      return ok({ ...clearDeadline(scored), phase: 'reveal_all' });
    }
    // All answers found ends the round immediately.
    if (scored.revealed.length >= question.answers.length) {
      return ok({ ...clearDeadline(scored), phase: 'reveal_all' });
    }
    return ok({ ...scored, pendingReject: null });
  }

  // A miss. In a steal, the round is over; in play, a strike may pass control.
  const strikes = state.strikes + 1;
  if (state.phase === 'steal') {
    return ok({ ...clearDeadline(state), responseMs, phase: 'reveal_all' });
  }
  if (strikes >= state.config.strikes) {
    // Hand control to the other team that can actually play: an emptied team (every member kicked)
    // must not inherit the board, or the round would stall with nobody able to guess.
    const other = state.teams.find((t) => t.id !== team.id && t.playerIds.length > 0);
    return ok({
      ...state,
      responseMs,
      strikes: 0,
      phase: 'steal',
      controllingTeam: other?.id ?? null,
      deadline: ctx.effectiveTs + state.config.guessMs,
    });
  }
  return ok({ ...state, responseMs, strikes });
}

function onSuggest(
  state: SurveyState,
  playerId: string,
  text: string,
  ctx: { serverTs: number; effectiveTs: number; rttMs: number },
): Result<SurveyState> {
  if (state.phase !== 'play' && state.phase !== 'steal') {
    return err('WRONG_PHASE', 'Suggestions are only open while guessing.');
  }
  const team = teamOf(state, playerId);
  if (!team) return err('NOT_IN_GAME', 'You are not on a team.');
  if (team.captainId === playerId) return err('IS_CAPTAIN', 'Captains guess directly.');
  const trimmed = text.trim().slice(0, MAX_SUGGESTION_LENGTH);
  if (trimmed.length === 0) return err('EMPTY_SUGGESTION', 'Type something first.');
  const player = { id: playerId, name: playerId };
  const existing = state.suggestions[team.id] ?? [];
  return ok({
    ...state,
    suggestions: {
      ...state.suggestions,
      [team.id]: [
        ...existing,
        { fromId: player.id, fromName: player.name, text: trimmed, at: ctx.effectiveTs },
      ].slice(-MAX_SUGGESTIONS),
    },
  });
}

function skipPhase(state: SurveyState): Result<SurveyState> {
  switch (state.phase) {
    case 'question':
      return ok(beginRound(state, state.roundIndex, 0));
    case 'faceoff':
    case 'play':
    case 'steal':
      return ok({ ...clearDeadline(state), strikes: 0, phase: 'reveal_all' });
    case 'reveal_all':
      return ok({ ...state, phase: 'score' });
    case 'score':
      if (state.roundIndex + 1 < state.config.roundCount) {
        return ok(beginRound(state, state.roundIndex + 1, state.startedAt));
      }
      return ok({ ...state, phase: 'finished', deadline: null });
    default:
      return err('WRONG_PHASE', 'The game is over.');
  }
}

function onOverride(state: SurveyState, data: unknown): Result<SurveyState> {
  if (state.phase !== 'play' && state.phase !== 'steal') {
    return err('WRONG_PHASE', 'There is nothing to override right now.');
  }
  if (typeof data !== 'object' || data === null) {
    return err('INVALID_PAYLOAD', 'That override is not valid.');
  }
  const payload = data as { type?: unknown; answerId?: unknown };
  if (payload.type !== 'acceptAs') {
    return err('INVALID_PAYLOAD', 'That override is not available in this game.');
  }
  const answerId = typeof payload.answerId === 'string' ? payload.answerId : '';
  const question = currentQuestion(state);
  if (!question?.answers.some((a) => a.id === answerId)) {
    return err('UNKNOWN_ANSWER', 'That answer is not on the board.');
  }
  const teamId = state.controllingTeam;
  if (!teamId) return err('NO_CONTROL', 'No team has control.');

  // "Accept as X": score the answer for the controlling team and clear the strike it cost.
  const scored = revealAndScore(state, teamId, answerId);
  const withStrikeCleared = { ...scored, strikes: Math.max(0, state.strikes - 1) };
  if (state.phase === 'steal') {
    return ok({ ...clearDeadline(withStrikeCleared), phase: 'reveal_all' });
  }
  if (withStrikeCleared.revealed.length >= question.answers.length) {
    return ok({ ...clearDeadline(withStrikeCleared), phase: 'reveal_all' });
  }
  return ok(withStrikeCleared);
}
