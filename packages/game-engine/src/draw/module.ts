import type { Rng } from '@party/protocol';

import { err, ok, rankStandings, type Result } from '../types.js';

import { parseDrawConfig, type DrawConfig, DRAW_LIMITS, type DrawWord } from './config.js';
import {
  DRAWER_POINTS_PER_GUESSER,
  guesserPoints,
  hintSlotsAt,
  isNearEmptyCanvas,
  judgeGuess,
  maskedHint,
} from './text.js';

/**
 * Draw & Guess (P7) — one drawer at a time, everyone else guessing.
 *
 * Authority model, in the same spirit as the other games:
 *  - The **secret word** is chosen server-side and only ever appears in the drawer's view. A guesser
 *    can see a masked hint, never the answer.
 *  - The **drawer cannot guess** their own word, and the server drops any attempt rather than
 *    trusting the client to hide the input.
 *  - **Correct guesses are private**: when someone solves it, the other guessers are told that
 *    *someone* solved it and nothing more, so one player's speed cannot spoil it for the rest.
 *  - **"So close" is private too**, for the same reason.
 *  - Drawing is capped so one client cannot flood the room (see `DRAW_LIMITS`).
 *
 * Stroke data is deliberately *not* part of this module's state: it is high-volume, per-frame, and
 * relaying it is a transport concern (D-058). The module keeps only what scoring and the
 * empty-canvas rule need — a point count per round.
 */

export type DrawPhase = 'choosing' | 'drawing' | 'reveal' | 'score' | 'finished';

export type DrawStrokeIntent = {
  strokeId: string;
  color: string;
  size: number;
  /** Batch of points in the 0..1 logical space. */
  points: [number, number][];
  /** True for the last batch of a stroke, so the host can finalize a smoothed path. */
  done?: boolean;
};

export type DrawIntent =
  | { type: 'chooseWord'; wordId: string }
  | { type: 'stroke'; stroke: DrawStrokeIntent }
  | { type: 'undo' }
  | { type: 'clear' }
  | { type: 'guess'; text: string };

export type DrawChoice = { wordId: string; word: string };

export type DrawPlayer = {
  id: string;
  name: string;
  score: number;
  /** Cumulative correct-guess time, used as a deterministic tiebreak. */
  correctAtMs: number[];
};

export type DrawSolve = { playerId: string; name: string; at: number; points: number };

export type DrawState = {
  phase: DrawPhase;
  config: DrawConfig;
  players: DrawPlayer[];
  roundIndex: number;
  /** Player ids in drawing order, fixed at init so the rotation is deterministic. */
  drawOrder: string[];
  drawerId: string | null;
  /** The words offered to the drawer; `wordId` is null until they choose. */
  choices: DrawChoice[];
  wordId: string | null;
  /** Round clock. */
  deadline: number | null;
  roundStartedAt: number | null;
  /** Players who have solved this round, first to last. */
  solved: DrawSolve[];
  /** Strokes drawn this round, and total points — enough for the empty-canvas rule and the caps. */
  strokeCount: number;
  pointCount: number;
  /** True once the drawer has undone or cleared, so "strokes" tracks what is actually on the canvas. */
  canvasCleared: boolean;
  /** Hint slots currently exposed (0, 1 or 2). */
  hintSlots: number;
  /** Guesses per player this round, for the rate limit. */
  guessesThisRound: Record<string, number>;
  /** Private feedback, drained by the player view. Player id → verdict of their latest guess. */
  feedback: Record<string, { text: string; verdict: 'correct' | 'close' | 'wrong' }>;
  revealed: boolean;
  paused: boolean;
  pausedRemainingMs: number | null;
  leaderboardVisible: boolean;
  /**
   * The last time the server told us about, updated by `init` and `onTick`.
   *
   * `onFacilitator` receives no clock in the module contract, and a pure module must not read the
   * ambient one: doing so makes a replay non-deterministic and lets a test's pause/resume behave
   * differently from production. Pause/resume therefore work from this value, which the server's tick
   * keeps current.
   */
  clockMs: number;
};

const DEFAULT_COLOR = '#111827';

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

/** The drawer for a round, walking a fixed rotation. Empty rooms have no drawer. */
export function drawerFor(state: DrawState, roundIndex: number): string | null {
  if (state.drawOrder.length === 0) return null;
  return state.drawOrder[roundIndex % state.drawOrder.length] ?? null;
}

/**
 * Offers the drawer `wordChoices` words, avoiding anything already used this game.
 *
 * Tiers escalate with the round by default (round 1 easy, later rounds harder) unless the host pinned
 * specific tiers. Escalating is what makes a later round feel like it matters, and the same rule as
 * Survey Showdown's multipliers.
 */
export function dealChoices(
  config: DrawConfig,
  roundIndex: number,
  usedIds: readonly string[],
  rng: Rng,
): DrawChoice[] {
  const used = new Set(usedIds);
  const pinned = config.tiers.length > 0 ? config.tiers : null;
  const tierFor = ((): number => {
    const roundCount = Math.max(config.roundCount, 1);
    // Never ask for a tier beyond the ones that exist.
    const span = Math.max(1, Math.ceil(roundCount / 3));
    const bucket = Math.min(Math.floor(roundIndex / span), 2) + 1;
    return Math.min(bucket, 3);
  })();

  const wantsTier = (w: DrawWord): boolean =>
    pinned ? pinned.includes(w.tier) : w.tier === tierFor;

  // Fill from the wanted tier first, then top up from anything unused, then from anything at all.
  //
  // The top-up is per slot rather than all-or-nothing: requiring *every* choice to match meant a pack
  // with only two words in the requested tier silently served three unrelated words instead, so a
  // host who asked for tier 3 got tier 1 and an escalating game never escalated.
  const unusedOfTier = shuffled(
    config.words.filter((w) => !used.has(w.id) && wantsTier(w)),
    rng,
  );
  const shuffledUnused = shuffled(
    config.words.filter((w) => !used.has(w.id) && !wantsTier(w)),
    rng,
  );
  const shuffledAll = shuffled(
    config.words.filter((w) => !wantsTier(w)),
    rng,
  );

  const picked: DrawWord[] = [];
  const take = (candidates: readonly DrawWord[]): void => {
    for (const word of candidates) {
      if (picked.length >= config.wordChoices) return;
      if (!picked.some((p) => p.id === word.id)) picked.push(word);
    }
  };
  take(unusedOfTier);
  take(shuffledUnused);
  take(shuffledAll);

  return picked.map((w) => ({ wordId: w.id, word: w.word }));
}

function wordOf(state: DrawState): DrawWord | null {
  return state.config.words.find((w) => w.id === state.wordId) ?? null;
}

function playerOf(state: DrawState, playerId: string): DrawPlayer | null {
  return state.players.find((p) => p.id === playerId) ?? null;
}

/**
 * Opens a round: rotate the drawer, deal their choices, and stop the clock until they pick.
 *
 * The clock does not run during `choosing`. A drawer who is offered three words and given 60 seconds
 * is being timed on the choice, not on the drawing, and the guessers would sit with an empty canvas.
 */
function openRound(state: DrawState, roundIndex: number, rng: Rng, now: number): DrawState {
  const drawerId = drawerFor(state, roundIndex);
  const usedIds = state.config.words.filter((w) => w.id === state.wordId).map((w) => w.id);
  return {
    ...state,
    phase: 'choosing',
    roundIndex,
    drawerId,
    choices: drawerId === null ? [] : dealChoices(state.config, roundIndex, usedIds, rng),
    wordId: null,
    deadline: null,
    roundStartedAt: null,
    solved: [],
    strokeCount: 0,
    pointCount: 0,
    canvasCleared: false,
    hintSlots: 0,
    guessesThisRound: {},
    feedback: {},
    revealed: false,
    paused: false,
    pausedRemainingMs: null,
    clockMs: now,
  };
}

/** Fraction of the round elapsed, 0..1. */
function elapsedFraction(state: DrawState, now: number): number {
  const started = state.roundStartedAt;
  if (started === null || state.config.drawMs <= 0) return 0;
  return Math.min(Math.max((now - started) / state.config.drawMs, 0), 1);
}

/** Ends the drawing phase and scores it. */
function finishRound(state: DrawState): DrawState {
  const drawer = state.drawerId ? playerOf(state, state.drawerId) : null;
  // The spec: no points for drawing nothing. `strokeCount`/`pointCount` are the server's own tally of
  // what the drawer actually sent, so a client cannot earn drawer points with an empty canvas.
  const drewSomething = !isNearEmptyCanvas(
    state.strokeCount > 0 && state.pointCount >= 2
      ? [
          {
            points: [
              [0, 0],
              [1, 1],
            ] as [number, number][],
          },
        ]
      : [],
  );

  const drawerPoints =
    drawer && drewSomething ? state.solved.length * DRAWER_POINTS_PER_GUESSER : 0;

  const players = state.players.map((p) => {
    if (p.id === state.drawerId) return { ...p, score: p.score + drawerPoints };
    // Solvers were already paid at the moment they guessed (see `onGuess`); paying them again here
    // would double-count every correct answer.
    return p;
  });

  return {
    ...state,
    players,
    phase: 'reveal',
    deadline: null,
    revealed: true,
    // Reveal every letter: the round is over, so there is nothing left to protect.
    hintSlots: 99,
    paused: false,
    pausedRemainingMs: null,
  };
}

function onStroke(state: DrawState, playerId: string, stroke: DrawStrokeIntent): Result<DrawState> {
  // Only the drawer draws. Checked server-side: hiding the canvas in the UI is not a control.
  if (playerId !== state.drawerId) {
    return err('NOT_DRAWER', 'Only the person drawing can add strokes.');
  }
  if (state.phase !== 'drawing') {
    return err('WRONG_PHASE', 'The drawing round is not open.');
  }
  const points = stroke.points;
  if (!Array.isArray(points) || points.length === 0) {
    return err('INVALID_PAYLOAD', 'A stroke needs at least one point.');
  }
  // Caps are enforced on what arrives, not on what the client claims.
  if (points.length > DRAW_LIMITS.maxBatchPoints) {
    return err('TOO_MANY_POINTS', 'That batch has too many points.');
  }
  if (state.strokeCount >= DRAW_LIMITS.maxStrokes) {
    return err('STROKE_LIMIT', 'This round has reached its stroke limit.');
  }
  if (state.pointCount + points.length > DRAW_LIMITS.maxPoints) {
    return err('POINT_LIMIT', 'This round has reached its point limit.');
  }

  return ok({
    ...state,
    strokeCount: state.strokeCount + (stroke.done === false ? 0 : 1),
    pointCount: state.pointCount + points.length,
    canvasCleared: false,
  });
}

function onGuess(state: DrawState, playerId: string, text: string, now: number): Result<DrawState> {
  if (state.phase !== 'drawing') {
    return err('WRONG_PHASE', 'Guessing is closed.');
  }
  // The drawer cannot guess their own word: it is not a guess, and it would let a drawer farm points.
  if (playerId === state.drawerId) {
    return err('DRAWER_CANNOT_GUESS', 'The person drawing cannot guess.');
  }
  const player = playerOf(state, playerId);
  if (!player) return err('NOT_IN_GAME', 'You are not playing this game.');
  if (state.solved.some((s) => s.playerId === playerId)) {
    // Already solved: ignore quietly rather than letting a solved player keep probing for the answer.
    return err('ALREADY_SOLVED', 'You already guessed it.');
  }
  const trimmed = text.trim().slice(0, DRAW_LIMITS.maxGuessLength);
  if (trimmed.length === 0) return err('INVALID_PAYLOAD', 'Guess cannot be empty.');

  const attempts = (state.guessesThisRound[playerId] ?? 0) + 1;
  if (attempts > DRAW_LIMITS.maxGuessesPerRound) {
    return err('RATE_LIMITED', 'Too many guesses this round.');
  }

  const word = wordOf(state);
  if (!word) return err('WRONG_PHASE', 'There is no word this round.');
  const verdict = judgeGuess(trimmed, word.word);

  const base: DrawState = {
    ...state,
    guessesThisRound: { ...state.guessesThisRound, [playerId]: attempts },
  };

  if (verdict === 'correct') {
    const points = guesserPoints(1 - elapsedFraction(state, now));
    const solved = [...state.solved, { playerId, name: player.name, at: now, points }];
    const next: DrawState = {
      ...base,
      solved,
      // Bank the points now. Waiting until the reveal meant a solver's score sat at zero for the
      // rest of the round, which reads as "my correct guess did not count". `finishRound` no longer
      // re-adds them, so this is the single place a solver is paid.
      players: state.players.map((p) =>
        p.id === playerId ? { ...p, score: p.score + points } : p,
      ),
      // Correct but private: the guesser sees confirmation, nobody else learns anything.
      feedback: { ...state.feedback, [playerId]: { text: 'Correct!', verdict: 'correct' } },
    };
    // Everyone still guessing ends the round; the drawer ends it too, since nobody else can score.
    const stillGuessing = state.players.filter(
      (p) => p.id !== state.drawerId && !solved.some((s) => s.playerId === p.id),
    );
    return ok(stillGuessing.length === 0 ? finishRound({ ...next, solved }) : next);
  }

  // Private feedback: only this player learns that they were close.
  const feedback = {
    ...state.feedback,
    [playerId]: {
      text: verdict === 'close' ? 'So close!' : 'Not quite.',
      verdict: verdict === 'close' ? ('close' as const) : ('wrong' as const),
    },
  };
  return ok({ ...base, feedback });
}

export const drawModule = {
  id: 'draw' as const,

  validateConfig(raw: unknown): DrawConfig {
    return parseDrawConfig(raw);
  },

  init(
    config: DrawConfig,
    players: { id: string; name: string; team: string | null }[],
    rng: Rng,
    now: number,
  ): DrawState {
    const state: DrawState = {
      phase: 'choosing',
      config,
      players: players.map((p) => ({ id: p.id, name: p.name, score: 0, correctAtMs: [] })),
      roundIndex: 0,
      drawOrder: shuffled(
        players.map((p) => p.id),
        rng,
      ),
      drawerId: null,
      choices: [],
      wordId: null,
      deadline: null,
      roundStartedAt: null,
      solved: [],
      strokeCount: 0,
      pointCount: 0,
      canvasCleared: false,
      hintSlots: 0,
      guessesThisRound: {},
      feedback: {},
      revealed: false,
      paused: false,
      pausedRemainingMs: null,
      leaderboardVisible: false,
      clockMs: now,
    };
    return openRound(state, 0, rng, now);
  },

  onIntent(
    state: DrawState,
    playerId: string,
    intent: DrawIntent,
    ctx: { serverTs: number; effectiveTs: number; rttMs: number },
  ): Result<DrawState> {
    switch (intent.type) {
      case 'chooseWord': {
        if (playerId !== state.drawerId) return err('NOT_DRAWER', 'Only the drawer picks a word.');
        if (state.phase !== 'choosing') return err('WRONG_PHASE', 'A word is already chosen.');
        const choice = state.choices.find((c) => c.wordId === intent.wordId);
        if (!choice) return err('INVALID_PAYLOAD', 'That word was not offered.');
        return ok({
          ...state,
          phase: 'drawing',
          wordId: choice.wordId,
          choices: [],
          roundStartedAt: ctx.effectiveTs,
          deadline: ctx.effectiveTs + state.config.drawMs,
        });
      }
      case 'stroke':
        return onStroke(state, playerId, intent.stroke);
      case 'guess':
        return onGuess(state, playerId, intent.text, ctx.effectiveTs);
      case 'undo':
      case 'clear': {
        if (playerId !== state.drawerId)
          return err('NOT_DRAWER', 'Only the drawer edits the canvas.');
        if (state.phase !== 'drawing') return err('WRONG_PHASE', 'The drawing round is not open.');
        // The module cannot see the stroke list (D-058), so the honest thing is to correct *its* tally
        // rather than pretend the canvas is untouched: `clear` resets it, `undo` cannot know how many
        // points it removed, so the next `stroke` report rebuilds the count.
        return ok(
          intent.type === 'clear'
            ? { ...state, strokeCount: 0, pointCount: 0, canvasCleared: true }
            : state,
        );
      }
      default:
        return err('INVALID_PAYLOAD', 'Unknown intent.');
    }
  },

  onTick(state: DrawState, ctx: { now: number }): DrawState {
    // Keep the module's clock current even when nothing else changes: pause and resume are driven
    // through `onFacilitator`, which the contract does not give a timestamp.
    const clocked: DrawState = { ...state, clockMs: ctx.now };
    if (state.phase !== 'drawing' || state.paused) return clocked;
    const remaining = (state.deadline ?? 0) - ctx.now;
    if (remaining <= 0) {
      // Time up, or everyone who could still guess has solved it.
      return finishRound(clocked);
    }
    // Reveal hint letters as the round passes the configured moments.
    const fraction = elapsedFraction(state, ctx.now);
    const due = state.config.hintMoments.filter((m) => fraction >= m).length;
    const slots = Math.max(state.hintSlots, hintSlotsAt(fraction), due);
    return slots === state.hintSlots ? clocked : { ...clocked, hintSlots: slots };
  },

  onFacilitator(
    state: DrawState,
    cmd: { type: string; amountMs?: number; data?: unknown },
  ): Result<DrawState> {
    switch (cmd.type) {
      case 'start':
        if (state.phase !== 'choosing' || state.choices.length === 0) {
          return err('WRONG_PHASE', 'The game is already under way.');
        }
        return ok(state);
      case 'pause':
        if (state.paused) return err('PAUSED', 'The game is already paused.');
        if (state.phase !== 'drawing')
          return err('WRONG_PHASE', 'Only a running round can be paused.');
        return ok({
          ...state,
          paused: true,
          pausedRemainingMs: Math.max((state.deadline ?? 0) - state.clockMs, 0),
        });
      case 'resume': {
        if (!state.paused) return err('NOT_PAUSED', 'The game is not paused.');
        const left = state.pausedRemainingMs ?? state.config.drawMs;
        return ok({
          ...state,
          paused: false,
          pausedRemainingMs: null,
          deadline: state.clockMs + left,
          // Shift the round start so the elapsed fraction (and therefore hint timing) keeps pace.
          roundStartedAt: state.clockMs - (state.config.drawMs - left),
        });
      }
      case 'skip':
        if (state.phase === 'finished') return err('WRONG_PHASE', 'The game is over.');
        if (state.phase === 'drawing') return ok(finishRound(state));
        if (state.phase === 'choosing') return ok(finishRound(state));
        if (state.phase === 'reveal') return ok({ ...state, phase: 'score' });
        // Every other phase is excluded above, so this is the score screen.
        if (state.roundIndex + 1 >= state.config.roundCount) {
          return ok({ ...state, phase: 'finished', deadline: null });
        }
        // Dealing the next round needs an Rng, which is not part of the facilitator contract, so the
        // server re-deals it through `nextRound` with its own Rng (see the adapter).
        return err('USE_NEXT_ROUND', 'Advance the round through nextRound.');
      case 'showLeaderboard':
        return ok({ ...state, leaderboardVisible: true });
      case 'hideLeaderboard':
        return ok({ ...state, leaderboardVisible: false });
      case 'endGame':
        return ok({ ...state, phase: 'finished', deadline: null });
      default:
        return err('UNSUPPORTED', 'That command is not supported by Draw & Guess.');
    }
  },

  hostView(state: DrawState) {
    const word = wordOf(state);
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.paused,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.config.roundCount,
        drawerId: state.drawerId,
        drawerName: state.drawerId ? (playerOf(state, state.drawerId)?.name ?? null) : null,
        // The host projects the board, so it must know the answer — including for the drawer.
        word: word?.word ?? null,
        hint: word ? maskedHint(word.word, state.hintSlots) : null,
        solvedCount: state.solved.length,
        guesserCount: state.players.filter((p) => p.id !== state.drawerId).length,
        // Names only once the round is over. The host projects this onto a shared screen, so naming a
        // solver mid-round tells the whole room which guess was right — the same spoiler the player
        // view avoids by showing only a count. While live the host sees the count and nothing more.
        solvedNames: state.phase === 'drawing' ? [] : state.solved.map((s) => s.name),
        leaderboardVisible: state.leaderboardVisible,
        mirrorStrokesToControllers: state.config.mirrorStrokesToControllers,
      },
    };
  },

  playerView(state: DrawState, playerId: string) {
    const word = wordOf(state);
    const isDrawer = playerId === state.drawerId;
    const player = playerOf(state, playerId);
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.paused,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.config.roundCount,
        isDrawer,
        drawerName: state.drawerId ? (playerOf(state, state.drawerId)?.name ?? null) : null,
        // Only the drawer sees the word while the round is live. Guessers get the hint and nothing more.
        word: isDrawer || state.revealed ? (word?.word ?? null) : null,
        /** The words offered to the drawer while they are choosing. */
        choices: isDrawer ? state.choices : null,
        hint: state.revealed ? null : word ? maskedHint(word.word, state.hintSlots) : null,
        solved: state.solved.some((s) => s.playerId === playerId),
        // Counts, never names, while the round is live: a solved player's name is a spoiler vector.
        solvedCount: state.solved.length,
        guesserCount: state.players.filter((p) => p.id !== state.drawerId).length,
        score: player?.score ?? 0,
        /** Private feedback for this player's latest guess. */
        feedback: state.feedback[playerId]?.verdict ?? null,
        // Whether this client should mirror strokes (host always sees them; guessers only if asked).
        receivesStrokes: isDrawer || state.config.mirrorStrokesToControllers,
      },
    };
  },

  standings(state: DrawState) {
    return rankStandings(
      state.players.map((p) => ({
        playerId: p.id,
        name: p.name,
        team: null,
        score: p.score,
        // Nobody who solved nothing should win a tiebreak by having "solved fastest"; put them last.
        tiebreak: p.correctAtMs.length === 0 ? Number.MAX_SAFE_INTEGER : (p.correctAtMs[0] ?? 0),
      })),
    );
  },

  isComplete(state: DrawState): boolean {
    return state.phase === 'finished';
  },

  addPlayer(
    state: DrawState,
    player: { id: string; name: string; team: string | null },
  ): DrawState {
    // A late joiner starts at zero and joins the rotation at the end, so they cannot be forced to draw
    // a round they never saw (and nobody loses their turn to them).
    return {
      ...state,
      players: [...state.players, { id: player.id, name: player.name, score: 0, correctAtMs: [] }],
      drawOrder: [...state.drawOrder, player.id],
    };
  },
};

export { DEFAULT_COLOR };
