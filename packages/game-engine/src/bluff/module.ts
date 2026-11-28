import { pick, shuffle, type Rng } from '@party/protocol';

import type {
  FacilitatorCmd,
  GameModule,
  HostViewModel,
  IntentContext,
  PlayerRef,
  PlayerViewModel,
  Result,
  Standing,
} from '../types.js';
import { err, ok } from '../types.js';

import { bluffConfigSchema, type BluffConfig, type BluffPrompt } from './config.js';
import { screenText } from './moderation.js';
import { MAX_ANSWER_LENGTH, checkAnswer, clampAnswer } from './text.js';

/**
 * Bluff — "write a fake answer, then find the real one" (P5).
 *
 * Phase machine:
 *   prompt   — the prompt is on screen; a short beat before writing opens
 *   writing  — every player writes a fake answer (timer)
 *   voting   — all answers shown **anonymously**; everyone votes for the one they believe is true
 *   reveal   — authorship disclosed one answer at a time, with fooled counts
 *   scores   — the round leaderboard; the facilitator moves on to the next round
 *   finished — terminal
 *
 * **The single most important invariant: authorship never appears in a view before `reveal`** —
 * not in `playerView`, not in `hostView`, not behind a `hidden` flag the UI might ignore. The data
 * simply is not there. `test/bluff-anonymity.test.ts` asserts that for every phase, and it is why
 * answers are keyed by an opaque, position-derived option id rather than by player id.
 */

/* ------------------------------------------------------------------ state */

export type BluffPhase = 'prompt' | 'writing' | 'voting' | 'reveal' | 'scores' | 'finished';

/** How a submitted text was treated by the abuse filter. */
export type ModerationOutcome = 'masked' | 'blocked' | null;

export type BluffSubmission = {
  /** Opaque and position-derived, so it carries no signal about the author. */
  optionId: string;
  /** The author. Never present in a pre-reveal view. `null` for the truth. */
  authorId: string | null;
  text: string;
  isTruth: boolean;
  /** True when auto-generated because the player did not submit in time. */
  autoFilled: boolean;
  moderated: ModerationOutcome;
  /** Only meaningful when `reviewBeforeReveal` is on. */
  review: 'pending' | 'approved' | 'removed';
};

export type BluffPlayer = {
  id: string;
  name: string;
  score: number;
  /** Total players fooled across rounds. */
  totalVotes: number;
  truthsFound: number;
};

export type BluffRound = {
  index: number;
  prompt: BluffPrompt;
  submissions: BluffSubmission[];
  /** voterId -> optionId. */
  votes: Record<string, string>;
  truthOptionId: string;
  roundPoints: Record<string, number>;
  /** Reveal sequence when the round locked: fakes by fooled-count desc, truth last. */
  revealOrder: string[];
};

export type BluffState = {
  config: BluffConfig;
  phase: BluffPhase;
  roundIndex: number;
  rounds: BluffRound[];
  players: BluffPlayer[];
  /** Absolute epoch ms when the current phase ends, or null for untimed phases. */
  deadline: number | null;
  /** Epoch ms when the current phase began. */
  phaseStartedAt: number;
  /**
   * Pause model, matching Trivia: `pause` sets a request flag, the next tick stamps `pausedAt` from
   * the tick's own clock, and `resume` shifts every timestamp forward by the pause duration. The
   * module therefore never reads an ambient clock, and a pause is applied exactly once.
   */
  pausedAt: number | null;
  /** Set by `pause`, consumed by the next tick which stamps `pausedAt`. */
  pauseRequested: boolean;
  /** Set by `resume`, consumed by the next tick which shifts the timers. */
  resumeRequested: boolean;
  revealedCount: number;
  leaderboardVisible: boolean;
};

export type BluffIntent = { type: 'submit'; text: string } | { type: 'vote'; optionId: string };

/** Facilitator-only actions carried in the shared `override` command. */
export type BluffFacilitatorExtra =
  | { type: 'revealNext' }
  | { type: 'approve'; optionId: string }
  | { type: 'remove'; optionId: string }
  | { type: 'replace'; optionId: string; text: string }
  | { type: 'nextRound' };

/** Timing constants. Durations are seconds in config; these are the derived millisecond windows. */
export const promptMs = (): number => 3000;
export const writingMs = (c: BluffConfig): number => c.writeTimerSec * 1000;
export const votingMs = (c: BluffConfig): number => c.voteTimerSec * 1000;

/* ------------------------------------------------------------------ helpers */

function standingsOf(state: BluffState): Standing[] {
  const sorted = [...state.players].sort(
    (a, b) => b.score - a.score || a.name.localeCompare(b.name),
  );
  let rank = 0;
  let previous: number | null = null;
  return sorted.map((player, index) => {
    if (player.score !== previous) {
      rank = index + 1;
      previous = player.score;
    }
    return { playerId: player.id, name: player.name, score: player.score, rank, team: null };
  });
}

function currentRound(state: BluffState): BluffRound | undefined {
  return state.rounds[state.roundIndex];
}

const optionIdFor = (roundIndex: number, position: number): string =>
  `r${String(roundIndex)}-o${String(position)}`;

/**
 * The next free option number for this round: one past the highest suffix in use.
 *
 * Scanning the existing ids (rather than counting submissions) is what makes ids both unique and
 * stable across the auto-fill rebuild, which mutates the list without rewriting ids already shown.
 */
function nextOptionCounter(round: BluffRound): number {
  let max = -1;
  for (const submission of round.submissions) {
    const match = /-o(\d+)$/.exec(submission.optionId);
    const value = match ? Number(match[1]) : -1;
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max + 1;
}

/** True when every player has a real (non-auto-filled) submission. */
function allSubmitted(round: BluffRound, state: BluffState): boolean {
  const authors = new Set(
    round.submissions.filter((s) => s.authorId !== null).map((s) => s.authorId),
  );
  return state.players.every((p) => authors.has(p.id));
}

function allVoted(round: BluffRound, state: BluffState): boolean {
  return state.players.every((p) => typeof round.votes[p.id] === 'string');
}

/** Options a given player may see and vote for: not their own, not removed, not pending review. */
function visibleOptions(round: BluffRound, playerId: string): BluffSubmission[] {
  return round.submissions.filter((s) => s.authorId !== playerId && s.review === 'approved');
}

/**
 * Builds round `index`.
 *
 * `autoFill` distinguishes the two callers, and the distinction matters:
 *  - at *open* time (`autoFill: false`) only the truth is placed; players' slots fill as they
 *    submit. Pre-filling placeholders here would make every submission "already answered".
 *  - at *lock* time (`autoFill: true`) anyone who did not submit gets a placeholder, so a silent
 *    player still contributes something votable.
 */
function buildRound(
  index: number,
  prompt: BluffPrompt,
  state: BluffState,
  fakes: ReadonlyMap<string, { text: string; moderated: ModerationOutcome }>,
  rng: Rng,
  autoFill: boolean,
): BluffRound {
  const entries: Omit<BluffSubmission, 'optionId'>[] = [];
  const usedPlaceholders = new Set<string>();
  const review: BluffSubmission['review'] = state.config.reviewBeforeReveal
    ? 'pending'
    : 'approved';

  for (const player of [...state.players].sort((a, b) => a.id.localeCompare(b.id))) {
    const fake = fakes.get(player.id);
    if (fake) {
      entries.push({
        authorId: player.id,
        text: fake.text,
        isTruth: false,
        autoFilled: false,
        moderated: fake.moderated,
        review,
      });
      continue;
    }
    if (!autoFill) continue;
    const unused = prompt.placeholders.filter((p) => !usedPlaceholders.has(p));
    const chosen =
      pick(rng, unused.length > 0 ? unused : prompt.placeholders) ?? 'Something clever';
    usedPlaceholders.add(chosen);
    entries.push({
      authorId: player.id,
      text: clampAnswer(chosen),
      isTruth: false,
      autoFilled: true,
      moderated: null,
      review: 'approved',
    });
  }

  entries.push({
    authorId: null,
    text: prompt.truth,
    isTruth: true,
    autoFilled: false,
    moderated: null,
    review: 'approved',
  });

  const ordered = state.config.shuffleAnswers ? shuffle(rng, entries) : entries;
  const submissions = ordered.map((entry, position) => ({
    ...entry,
    optionId: optionIdFor(index, position),
  }));
  return {
    index,
    prompt,
    submissions,
    votes: {},
    truthOptionId: submissions.find((s) => s.isTruth)?.optionId ?? '',
    roundPoints: {},
    revealOrder: [],
  };
}

/** Counts, per option, how many votes it received. */
function voteCounts(round: BluffRound): Map<string, number> {
  const counts = new Map<string, number>();
  for (const optionId of Object.values(round.votes)) {
    counts.set(optionId, (counts.get(optionId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Locks a round and computes its points.
 *
 * Spec scoring: finding the truth = `pointsForTruth` to the voter; every player fooled by a fake =
 * `pointsPerFool` to its author. A player cannot vote for their own fake (enforced at intent time and
 * re-guarded here for state restored from storage).
 */
function scoreRound(
  round: BluffRound,
  state: BluffState,
): { round: BluffRound; players: BluffPlayer[] } {
  const counts = voteCounts(round);
  const roundPoints: Record<string, number> = {};
  for (const player of state.players) roundPoints[player.id] = 0;

  for (const [voterId, optionId] of Object.entries(round.votes)) {
    const target = round.submissions.find((s) => s.optionId === optionId);
    if (!target) continue;
    if (target.isTruth) {
      roundPoints[voterId] = (roundPoints[voterId] ?? 0) + state.config.pointsForTruth;
      continue;
    }
    if (target.authorId === null || target.authorId === voterId) continue;
    roundPoints[target.authorId] = (roundPoints[target.authorId] ?? 0) + state.config.pointsPerFool;
  }

  const fooledBy = new Map<string, number>();
  for (const submission of round.submissions) {
    if (submission.isTruth || submission.authorId === null) continue;
    const authorId = submission.authorId;
    let fooled = 0;
    for (const [voterId, optionId] of Object.entries(round.votes)) {
      if (optionId === submission.optionId && voterId !== authorId) fooled++;
    }
    fooledBy.set(authorId, fooled);
  }

  const players = state.players.map((player) => ({
    ...player,
    score: player.score + (roundPoints[player.id] ?? 0),
    totalVotes: player.totalVotes + (fooledBy.get(player.id) ?? 0),
    truthsFound: player.truthsFound + (round.votes[player.id] === round.truthOptionId ? 1 : 0),
  }));

  // Reveal sequence: most-convincing lie first, the truth last for the punchline.
  const fakes = round.submissions
    .filter((s) => !s.isTruth)
    .map((s) => ({ id: s.optionId, fooled: counts.get(s.optionId) ?? 0 }))
    .sort((a, b) => b.fooled - a.fooled || a.id.localeCompare(b.id));

  return {
    round: { ...round, roundPoints, revealOrder: [...fakes.map((f) => f.id), round.truthOptionId] },
    players,
  };
}

function enterPhase(
  state: BluffState,
  phase: BluffPhase,
  now: number,
  durationMs: number | null,
): BluffState {
  return {
    ...state,
    phase,
    phaseStartedAt: now,
    deadline: durationMs === null ? null : now + durationMs,
    pausedAt: null,
    pauseRequested: false,
    resumeRequested: false,
    revealedCount: 0,
  };
}

/**
 * Locks writing and opens voting, preserving the option ids already published so a vote in flight
 * cannot target an id that no longer exists.
 */
function openVoting(state: BluffState, now: number): Result<BluffState> {
  const round = currentRound(state);
  if (!round) return err('NO_ROUND', 'There is no round in progress.');
  const fakes = new Map<string, { text: string; moderated: ModerationOutcome }>();
  for (const sub of round.submissions) {
    if (sub.isTruth || sub.authorId === null) continue;
    fakes.set(sub.authorId, { text: sub.text, moderated: sub.moderated });
  }
  const rebuilt = buildRound(
    round.index,
    round.prompt,
    state,
    fakes,
    createStateRng(state, round.index),
    true,
  );

  // Option ids already handed out must survive the lock: a vote in flight may reference one. But the
  // rebuild adds the auto-filled players, whose fresh ids may collide with those preserved ids, so
  // ids are reallocated from a single counter that starts past everything already in use.
  let counter = nextOptionCounter(round) - 1;
  const preserved = rebuilt.submissions.map((submission) => {
    const existing = round.submissions.find((e) =>
      submission.isTruth ? e.isTruth : e.authorId === submission.authorId,
    );
    if (existing) {
      // Carry the facilitator's decisions through the rebuild. Dropping them would silently undo a
      // moderator's approve/remove/replace the moment voting opened — which is precisely when the
      // review queue's work has to hold.
      return {
        ...submission,
        optionId: existing.optionId,
        review: existing.review,
        text: existing.text,
        moderated: existing.moderated,
      };
    }
    counter += 1;
    return { ...submission, optionId: optionIdFor(round.index, counter) };
  });
  const merged: BluffRound = {
    ...rebuilt,
    submissions: preserved,
    truthOptionId: preserved.find((s) => s.isTruth)?.optionId ?? rebuilt.truthOptionId,
    votes: {},
  };
  const rounds = state.rounds.map((r, i) => (i === state.roundIndex ? merged : r));
  return ok(enterPhase({ ...state, rounds }, 'voting', now, votingMs(state.config)));
}

/**
 * A module must be deterministic given the Rng it was handed, but `init`'s Rng is not retained across
 * ticks. Deriving a sub-stream from the round index keeps lock-time shuffles reproducible without
 * storing RNG state (which would not be JSON-serializable).
 */
function createStateRng(state: BluffState, roundIndex: number): Rng {
  const seed = (state.players.length * 7919 + roundIndex * 104729 + state.config.roundCount) >>> 0;
  let a = seed;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** Reveal data, fully attributed. Only ever produced once a round is in `reveal` or later. */
type RevealedAnswer = {
  optionId: string;
  text: string;
  authorName: string | null;
  isTruth: boolean;
  fooled: number;
  autoFilled: boolean;
};

function revealedAnswers(
  state: BluffState,
  round: BluffRound | undefined,
): RevealedAnswer[] | null {
  if (!round) return null;
  const counts = voteCounts(round);
  const order =
    round.revealOrder.length > 0 ? round.revealOrder : round.submissions.map((s) => s.optionId);
  return order.map((optionId) => {
    const sub = round.submissions.find((s) => s.optionId === optionId);
    if (!sub) {
      return { optionId, text: '', authorName: null, isTruth: false, fooled: 0, autoFilled: false };
    }
    const author =
      sub.authorId === null ? undefined : state.players.find((p) => p.id === sub.authorId);
    return {
      optionId,
      text: sub.text,
      authorName: author?.name ?? null,
      isTruth: sub.isTruth,
      fooled: counts.get(optionId) ?? 0,
      autoFilled: sub.autoFilled,
    };
  });
}

const isRevealed = (phase: BluffPhase): boolean =>
  phase === 'reveal' || phase === 'scores' || phase === 'finished';

/* ------------------------------------------------------------------ module */

export const bluffModule: GameModule<BluffConfig, BluffState, BluffIntent> = {
  id: 'bluff',

  validateConfig(raw: unknown): BluffConfig {
    return bluffConfigSchema.parse(raw);
  },

  init(config, players: PlayerRef[], _rng: Rng, now: number): BluffState {
    return {
      config,
      phase: 'prompt',
      roundIndex: 0,
      rounds: [],
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        score: 0,
        totalVotes: 0,
        truthsFound: 0,
      })),
      deadline: now + promptMs(),
      phaseStartedAt: now,
      pausedAt: null,
      pauseRequested: false,
      resumeRequested: false,
      revealedCount: 0,
      leaderboardVisible: false,
    };
  },

  onIntent(state, playerId, intent, ctx: IntentContext): Result<BluffState> {
    const player = state.players.find((p) => p.id === playerId);
    if (!player) return err('NOT_IN_GAME', 'You are not in this game.');
    // A paused game rejects input rather than dropping it, so the client can tell the player why.
    if (state.pausedAt !== null || state.pauseRequested) {
      return err('PAUSED', 'The game is paused.');
    }

    const round = currentRound(state);
    if (!round) return err('NO_ROUND', 'There is no round in progress.');

    if (intent.type === 'submit') {
      if (state.phase !== 'writing') return err('WRONG_PHASE', 'Writing is closed.');
      // First submission wins: no editing, or a player could read the room and then swap.
      const existing = round.submissions.find((s) => s.authorId === playerId);
      if (existing) return err('ALREADY_SUBMITTED', 'You already answered.');

      const raw = typeof intent.text === 'string' ? intent.text : '';
      const verdict = screenText(raw, state.config.moderation);
      if (verdict.blocked && state.config.moderation === 'block') {
        // Nothing about the matched term is echoed back.
        return err('BLOCKED', 'That answer was blocked. Please write something else.');
      }
      const candidate = verdict.blocked ? verdict.text : raw;
      // `blocked` is deliberately not passed here: the abuse filter has already run above and either
      // rejected the answer (block mode) or masked it (mask mode), so `checkAnswer` only decides
      // emptiness, length and closeness to the truth.
      const problem = checkAnswer(candidate, round.prompt.truth);
      if (problem === 'empty') return err('EMPTY', 'Write an answer first.');
      if (problem === 'too_long') {
        return err('TOO_LONG', `Keep it under ${String(MAX_ANSWER_LENGTH)} characters.`);
      }
      if (problem === 'too_close')
        return err('TOO_CLOSE', "That's too close to the truth, try again.");

      // Option ids must be unique within the round and stable for the round's lifetime. Deriving the
      // id from the current submission count collides (the truth already occupies slot 0 at open
      // time), so a monotonic counter is used instead. It is opaque and position-independent, which
      // is what keeps it from encoding authorship.
      const optionId = optionIdFor(round.index, nextOptionCounter(round));
      const submission: BluffSubmission = {
        optionId,
        authorId: playerId,
        text: candidate.trim(),
        isTruth: false,
        autoFilled: false,
        moderated: verdict.blocked ? 'masked' : null,
        review: state.config.reviewBeforeReveal ? 'pending' : 'approved',
      };
      const nextRound: BluffRound = { ...round, submissions: [...round.submissions, submission] };
      const next: BluffState = {
        ...state,
        rounds: state.rounds.map((r, i) => (i === state.roundIndex ? nextRound : r)),
      };
      // Everyone in: open voting early rather than making the room wait out the clock.
      if (allSubmitted(nextRound, next) && !state.config.reviewBeforeReveal) {
        return openVoting(next, ctx.serverTs);
      }
      return ok(next);
    }

    if (state.phase !== 'voting') return err('WRONG_PHASE', 'Voting is closed.');
    if (round.votes[playerId]) return err('ALREADY_VOTED', 'You already voted.');
    const optionId = typeof intent.optionId === 'string' ? intent.optionId : '';
    const target = round.submissions.find((s) => s.optionId === optionId);
    if (!target || target.review === 'removed')
      return err('INVALID_OPTION', 'That answer does not exist.');
    if (target.authorId === playerId) {
      return err('OWN_ANSWER', 'You cannot vote for your own answer.');
    }
    if (target.review === 'pending')
      return err('NOT_READY', 'That answer is still being reviewed.');

    const nextRound: BluffRound = { ...round, votes: { ...round.votes, [playerId]: optionId } };
    const next: BluffState = {
      ...state,
      rounds: state.rounds.map((r, i) => (i === state.roundIndex ? nextRound : r)),
    };
    if (allVoted(nextRound, next)) {
      const scored = scoreRound(nextRound, next);
      const rounds = next.rounds.map((r, i) => (i === next.roundIndex ? scored.round : r));
      return ok(
        enterPhase({ ...next, rounds, players: scored.players }, 'reveal', ctx.serverTs, null),
      );
    }
    return ok(next);
  },

  onTick(state, ctx): BluffState {
    // Pause/resume are applied here, where `now` is available. A request is honoured exactly once.
    let working = state;
    if (working.pauseRequested) {
      working = { ...working, pauseRequested: false, pausedAt: working.pausedAt ?? ctx.now };
    }
    if (working.resumeRequested) {
      const pauseStart = working.pausedAt;
      if (pauseStart === null) {
        working = { ...working, resumeRequested: false };
      } else {
        // Shift every timestamp forward by the pause duration, so no time is lost or gained.
        const pausedFor = Math.max(0, ctx.now - pauseStart);
        working = {
          ...working,
          pausedAt: null,
          resumeRequested: false,
          phaseStartedAt: working.phaseStartedAt + pausedFor,
          deadline: working.deadline === null ? null : working.deadline + pausedFor,
        };
      }
    }
    // Frozen while paused: no phase can advance.
    if (working.pausedAt !== null) return working;

    if (working.deadline === null) return working;
    if (ctx.now < working.deadline) return working;

    // `prompt` is the pre-writing beat: the round already exists (built when the beat opened), so
    // the tick only opens writing. Appending again here would duplicate the round.
    if (working.phase === 'prompt') {
      const result = openWriting(working, ctx.now);
      return result.ok ? result.value : working;
    }

    if (working.phase === 'writing') {
      const result = openVoting(working, ctx.now);
      return result.ok ? result.value : working;
    }

    if (working.phase === 'voting') {
      const round = currentRound(working);
      if (!round) return working;
      const scored = scoreRound(round, working);
      const rounds = working.rounds.map((r, i) => (i === working.roundIndex ? scored.round : r));
      return enterPhase({ ...working, rounds, players: scored.players }, 'reveal', ctx.now, null);
    }

    return working;
  },

  onFacilitator(state, cmd: FacilitatorCmd): Result<BluffState> {
    switch (cmd.type) {
      case 'start': {
        // Acceptable at the very start, or at the pre-writing beat of a later round; both mean
        // "open writing". `openWriting` builds the round only if it is missing.
        if (state.phase !== 'prompt') {
          return err('WRONG_PHASE', 'The game has already started.');
        }
        return openWriting(state, state.phaseStartedAt);
      }

      case 'pause': {
        if (state.pausedAt !== null || state.pauseRequested) {
          return err('ALREADY_PAUSED', 'Already paused.');
        }
        // Only a request here: the tick that follows has the clock, and stamps `pausedAt` from it.
        return ok({ ...state, pauseRequested: true });
      }

      case 'resume': {
        if (state.pausedAt === null && !state.pauseRequested) {
          return err('NOT_PAUSED', 'Not paused.');
        }
        // Undo a pause that never took effect, or queue the shift for the next tick.
        if (state.pauseRequested && state.pausedAt === null) {
          return ok({ ...state, pauseRequested: false });
        }
        return ok({ ...state, resumeRequested: true });
      }

      case 'extendTimer':
        if (state.deadline === null) return err('NO_TIMER', 'There is no timer to extend.');
        return ok({ ...state, deadline: state.deadline + Math.max(0, cmd.amountMs) });

      case 'skip':
        return skipPhase(state);

      case 'showLeaderboard':
        return ok({ ...state, leaderboardVisible: true });
      case 'hideLeaderboard':
        return ok({ ...state, leaderboardVisible: false });

      case 'endGame':
        return ok(
          enterPhase(
            { ...state, leaderboardVisible: true },
            'finished',
            state.phaseStartedAt,
            null,
          ),
        );

      case 'override': {
        const extra = cmd.data as BluffFacilitatorExtra | undefined;
        if (!extra) return err('INVALID_PAYLOAD', 'No facilitator action given.');
        return applyFacilitatorExtra(state, extra);
      }

      default:
        return err('UNSUPPORTED', 'That command is not available in Bluff.');
    }
  },

  hostView(state): HostViewModel {
    const round = currentRound(state);
    const revealed = isRevealed(state.phase);
    const submitted = round ? round.submissions.filter((s) => s.authorId !== null).length : 0;
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.pausedAt !== null || state.pauseRequested,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.config.roundCount,
        prompt: round?.prompt.prompt ?? null,
        submitted,
        totalPlayers: state.players.length,
        votesCast: round ? Object.keys(round.votes).length : 0,
        // Counts while voting; the anonymous list itself is what the big screen shows.
        options:
          round && (state.phase === 'voting' || revealed)
            ? round.submissions
                .filter((s) => s.review === 'approved')
                .map((s) => ({ optionId: s.optionId, text: s.text }))
            : null,
        // Attribution appears only after the round is revealed.
        answers: revealed ? revealedAnswers(state, round) : null,
        leaderboard: standingsOf(state),
        leaderboardVisible: state.leaderboardVisible,
        // Pending review items are facilitator-only data.
        reviewQueue:
          state.config.reviewBeforeReveal && round
            ? round.submissions
                .filter((s) => s.review === 'pending')
                .map((s) => ({ optionId: s.optionId, text: s.text, autoFilled: s.autoFilled }))
            : null,
      },
    };
  },

  playerView(state, playerId): PlayerViewModel {
    const round = currentRound(state);
    const self = state.players.find((p) => p.id === playerId);
    const mine = round?.submissions.find((s) => s.authorId === playerId);
    const revealed = isRevealed(state.phase);
    return {
      phase: state.phase,
      deadline: state.deadline,
      paused: state.pausedAt !== null || state.pauseRequested,
      data: {
        roundIndex: state.roundIndex,
        roundCount: state.config.roundCount,
        prompt: round?.prompt.prompt ?? null,
        submitted: mine !== undefined && !mine.autoFilled,
        myAnswer: mine ? mine.text : null,
        // Anonymous option list: text and an opaque id, nothing else, until reveal.
        options:
          round && (state.phase === 'voting' || revealed)
            ? visibleOptions(round, playerId).map((s) => ({ optionId: s.optionId, text: s.text }))
            : null,
        myVote: round?.votes[playerId] ?? null,
        score: self?.score ?? 0,
        rank: standingsOf(state).find((s) => s.playerId === playerId)?.rank ?? 0,
        results: revealed ? revealedAnswers(state, round) : null,
        truthsFound: self?.truthsFound ?? 0,
        autoFilled: mine?.autoFilled ?? false,
      },
    };
  },

  standings(state): Standing[] {
    return standingsOf(state);
  },

  isComplete(state): boolean {
    return state.phase === 'finished';
  },

  addPlayer(state, player: PlayerRef, _now): BluffState {
    if (state.players.some((p) => p.id === player.id)) return state;
    // A late joiner starts from zero; no retroactive points, per the module contract.
    return {
      ...state,
      players: [
        ...state.players,
        { id: player.id, name: player.name, score: 0, totalVotes: 0, truthsFound: 0 },
      ],
    };
  },
};

/* ------------------------------------------------------------------ facilitator internals */

/**
 * Opens the writing phase for the current round, building the round if it does not exist yet.
 *
 * The one place writing is entered, used by `start`, `skip` and the beat timeout. Keeping it single
 * is what stops the three callers from disagreeing: previously each had its own copy and a `skip`
 * during the prompt beat fell through to `openVoting`, discarding the round's writing time.
 */
function openWriting(state: BluffState, now: number): Result<BluffState> {
  let rounds = state.rounds;
  if (!state.rounds.some((r) => r.index === state.roundIndex)) {
    const source = state.config.prompts[state.roundIndex % state.config.prompts.length];
    if (!source) return err('NO_PROMPT', 'No prompts configured.');
    rounds = [
      ...state.rounds,
      buildRound(
        state.roundIndex,
        source,
        state,
        new Map(),
        createStateRng(state, state.roundIndex),
        false,
      ),
    ];
  }
  return ok(enterPhase({ ...state, rounds }, 'writing', now, writingMs(state.config)));
}

function skipPhase(state: BluffState): Result<BluffState> {
  const now = state.phaseStartedAt;
  switch (state.phase) {
    case 'prompt':
      // Skip only the announcement: open writing, never jump past it to voting. Jumping straight to
      // voting would discard the round's writing time entirely and auto-fill everyone's answers,
      // which is never what a host tapping "open writing" means.
      return openWriting(state, now);

    case 'writing':
      return openVoting(state, now);

    case 'voting': {
      const round = currentRound(state);
      if (!round) return err('NO_ROUND', 'There is no round in progress.');
      const scored = scoreRound(round, state);
      const rounds = state.rounds.map((r, i) => (i === state.roundIndex ? scored.round : r));
      return ok(enterPhase({ ...state, rounds, players: scored.players }, 'reveal', now, null));
    }

    case 'reveal':
      return nextRoundOrScores(state, now);

    case 'scores':
      return ok(enterPhase({ ...state, leaderboardVisible: true }, 'finished', now, null));

    default:
      return err('WRONG_PHASE', 'Nothing to skip.');
  }
}

/**
 * From `reveal`, either start the next round's prompt beat or land on `scores`.
 *
 * The round is built **here**, when the beat opens, not when writing starts. Building it later left
 * the room unrecoverable: `skip` during the beat called `openVoting` with no round, which returned
 * `NO_ROUND`, so a host tapping "Open voting" on the prompt screen wedged the game permanently. The
 * beat is also the right moment because the prompt the host announces and the prompt players write
 * against must be the same object.
 */
function nextRoundOrScores(state: BluffState, now: number): Result<BluffState> {
  const isLast = state.roundIndex + 1 >= state.config.roundCount;
  if (isLast) return ok(enterPhase({ ...state, leaderboardVisible: true }, 'scores', now, null));

  const nextIndex = state.roundIndex + 1;
  const prompt = state.config.prompts[nextIndex % state.config.prompts.length];
  if (!prompt) return err('NO_PROMPT', 'No prompts configured.');
  const round = buildRound(
    nextIndex,
    prompt,
    state,
    new Map(),
    createStateRng(state, nextIndex),
    false,
  );
  return ok(
    enterPhase(
      { ...state, roundIndex: nextIndex, rounds: [...state.rounds, round] },
      'prompt',
      now,
      promptMs(),
    ),
  );
}

function applyFacilitatorExtra(
  state: BluffState,
  extra: BluffFacilitatorExtra,
): Result<BluffState> {
  if (extra.type === 'nextRound') {
    if (state.phase !== 'reveal') return err('WRONG_PHASE', 'Not in reveal.');
    return nextRoundOrScores(state, state.phaseStartedAt);
  }

  const round = currentRound(state);
  if (!round) return err('NO_ROUND', 'There is no round in progress.');

  if (extra.type === 'revealNext') {
    if (state.phase !== 'reveal') return err('WRONG_PHASE', 'Not in reveal.');
    return ok({
      ...state,
      revealedCount: Math.min(state.revealedCount + 1, round.submissions.length),
    });
  }

  const index = round.submissions.findIndex((s) => s.optionId === extra.optionId);
  const target = round.submissions[index];
  if (index === -1 || !target) return err('INVALID_OPTION', 'Unknown answer.');

  let updated: BluffSubmission;
  if (extra.type === 'approve') {
    updated = { ...target, review: 'approved' };
  } else if (extra.type === 'remove') {
    updated = { ...target, review: 'removed' };
  } else {
    const verdict = screenText(extra.text, state.config.moderation);
    if (verdict.blocked && state.config.moderation === 'block') {
      return err('BLOCKED', 'That replacement is also blocked.');
    }
    updated = {
      ...target,
      text: clampAnswer(verdict.blocked ? verdict.text : extra.text).trim(),
      review: 'approved',
      moderated: verdict.blocked ? 'masked' : null,
    };
  }
  const submissions = round.submissions.map((s, i) => (i === index ? updated : s));
  return ok({
    ...state,
    rounds: state.rounds.map((r, i) => (i === state.roundIndex ? { ...r, submissions } : r)),
  });
}
