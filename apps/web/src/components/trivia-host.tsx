import {
  AnswerButton,
  Button,
  Card,
  CountdownRing,
  Leaderboard,
  type AnswerSlot,
  type LeaderboardEntry,
} from '@party/ui';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';

/**
 * Trivia Blitz — host (big screen) view, P4.
 *
 * The host sees everything the players cannot yet: the correct answer and the distribution, but only
 * from `reveal` onwards. That is enforced by the server (`buildHostView` nulls the answer until then),
 * so this component simply renders what it was given rather than deciding what is safe to show.
 *
 * Controls are facilitator commands. They are optimistic only in the sense that the click is
 * disabled while in flight; the authoritative phase always comes back from the server.
 */

type TriviaPhase = 'intro' | 'question' | 'locked' | 'reveal' | 'leaderboard' | 'finished';

type QuestionView = {
  text: string;
  options: string[];
  category?: string | null;
  imageUrl?: string | null;
};

type TriviaHostPayload = {
  phase: TriviaPhase;
  paused: boolean;
  questionIndex: number;
  questionCount: number;
  question: QuestionView | null;
  correctIndex: number | null;
  explanation: string | null;
  /** How many seats have answered, and how many are seated. */
  answered: number;
  total: number;
  /** The full answer window in ms; denominator for the countdown ring. */
  windowMs: number;
  /** Count per option, only meaningful from `reveal`. */
  distribution: number[];
  fastestCorrectPlayerId: string | null;
  leaderboard: { playerId: string; name: string; score: number; rank: number; delta?: number }[];
  teams?: { team: string; score: number }[] | null;
};

const SLOTS: readonly AnswerSlot[] = ['a', 'b', 'c', 'd'];

/** Narrowing helpers: the payload crossed the wire, so every field is re-checked here. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asQuestion(value: unknown): QuestionView | null {
  const q = asRecord(value);
  if (!q) return null;
  return {
    text: str(q.text),
    options: Array.isArray(q.options)
      ? q.options.filter((o): o is string => typeof o === 'string')
      : [],
    category: typeof q.category === 'string' ? q.category : null,
    imageUrl: typeof q.imageUrl === 'string' ? q.imageUrl : null,
  };
}

function asHostPayload(value: unknown): TriviaHostPayload | null {
  const p = asRecord(value);
  if (!p || typeof p.phase !== 'string') return null;
  return {
    phase: p.phase as TriviaPhase,
    paused: p.paused === true,
    questionIndex: num(p.questionIndex),
    questionCount: num(p.questionCount),
    question: asQuestion(p.question),
    correctIndex: typeof p.correctIndex === 'number' ? p.correctIndex : null,
    explanation: typeof p.explanation === 'string' ? p.explanation : null,
    answered: typeof p.answered === 'number' ? p.answered : 0,
    windowMs: typeof p.windowMs === 'number' && p.windowMs > 0 ? p.windowMs : 20_000,
    total: typeof p.total === 'number' ? p.total : 0,
    distribution: Array.isArray(p.distribution)
      ? (p.distribution as unknown[]).filter((n): n is number => typeof n === 'number')
      : [],
    fastestCorrectPlayerId:
      typeof p.fastestCorrectPlayerId === 'string' ? p.fastestCorrectPlayerId : null,
    leaderboard: readRows(p.leaderboard),
  };
}

function readRows(
  raw: unknown,
): { playerId: string; name: string; score: number; rank: number; delta?: number }[] {
  if (!Array.isArray(raw)) return [];
  const rows: { playerId: string; name: string; score: number; rank: number; delta?: number }[] =
    [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.playerId !== 'string') continue;
    rows.push({
      playerId: r.playerId,
      name: typeof r.name === 'string' ? r.name : 'Player',
      score: typeof r.score === 'number' ? r.score : 0,
      rank: typeof r.rank === 'number' ? r.rank : rows.length + 1,
      ...(typeof r.delta === 'number' ? { delta: r.delta } : {}),
    });
  }
  return rows;
}

export function TriviaHost({ gameId = 'trivia' }: { gameId?: 'trivia' | 'festive' }) {
  const { sendFacilitator } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asHostPayload(game?.payload);
  const [busy, setBusy] = useState(false);

  const remainingMs = useRemaining(game?.deadline ?? null);

  // Never leave a control latched if the phase moved on without an ack.
  useEffect(() => {
    setBusy(false);
  }, [payload?.phase, payload?.questionIndex]);

  if (!game || !payload) {
    return (
      <Card padding="lg">
        <p className="text-body text-text-muted">Press Start to begin.</p>
      </Card>
    );
  }

  const command = (cmd: Parameters<typeof sendFacilitator>[0]) => {
    setBusy(true);
    void sendFacilitator(cmd, gameId);
  };

  const phase = payload.phase;

  /* ---------- intro ---------- */

  if (phase === 'intro') {
    return (
      <Card padding="lg" className="flex flex-col items-center gap-4 text-center">
        <p className="text-label uppercase tracking-widest text-text-muted">Trivia Blitz</p>
        <h1 className="text-display font-extrabold">Get ready to play</h1>
        <p className="text-body text-text-muted">
          {String(payload.questionCount)} questions · {String(payload.total)} players
        </p>
        <Button
          variant="primary"
          size="lg"
          disabled={busy}
          onClick={() => {
            command({ cmd: 'start' });
          }}
        >
          Start the game
        </Button>
      </Card>
    );
  }

  /* ---------- finished ---------- */

  if (phase === 'finished') {
    const entries = toEntries(payload.leaderboard);
    return (
      <Card padding="lg" className="flex flex-col gap-4">
        <h1 className="text-display font-extrabold">Final scores</h1>
        <Leaderboard entries={entries} emptyLabel="No scores were recorded" />
        {/* "Back to the lobby" lives on the host stage, not here, so every game gets one. */}
      </Card>
    );
  }

  /* ---------- between questions: the standings ---------- */

  // The server publishes the full ranked standings during the `leaderboard` phase, and this screen
  // never showed them: `leaderboard` was treated as "the question is revealed", so the host projector
  // kept displaying the question, the four options and the tally bars while the room was waiting for
  // the next question. A facilitator reported "the leaderboard between questions does not load" - it
  // was loading, and being thrown away.
  if (phase === 'leaderboard') {
    const entries = toEntries(payload.leaderboard);
    const isLast = payload.questionIndex + 1 >= payload.questionCount;
    return (
      <div data-testid="round-leaderboard">
        <Card padding="lg" className="flex flex-col gap-5">
          <header className="flex items-baseline justify-between gap-3">
            <h1 className="text-display font-extrabold">Standings</h1>
            <p className="text-label uppercase tracking-widest text-text-muted tabular-nums">
              After question {payload.questionIndex + 1} of {payload.questionCount}
            </p>
          </header>
          <Leaderboard entries={entries} emptyLabel="No scores yet" />
          <footer className="flex flex-wrap items-center gap-2">
            {/* The phase advances on a server timer; `skip` is the facilitator's way to cut it short,
                which is the same command that advances every other timed phase. There is no
                `nextQuestion` command - the first version of this button used one and did nothing. */}
            <Button
              size="lg"
              disabled={busy}
              onClick={() => {
                command({ cmd: 'skip' });
              }}
            >
              {isLast ? 'See final scores' : 'Next question'}
            </Button>
            <Button
              variant="ghost"
              size="md"
              disabled={busy}
              onClick={() => {
                command({ cmd: 'endGame' });
              }}
            >
              End game
            </Button>
          </footer>
        </Card>
      </div>
    );
  }

  /* ---------- question / locked / reveal ---------- */

  const revealed = phase === 'reveal';
  const question = payload.question;
  const maxTally = Math.max(1, ...payload.distribution);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-center justify-between">
        <p className="text-label uppercase tracking-widest text-text-muted">
          Question {payload.questionIndex + 1} of {payload.questionCount}
        </p>
        <div className="flex items-center gap-4">
          <p className="text-label tabular-nums text-text-muted">
            {payload.answered} / {payload.total} answered
          </p>
          {phase === 'question' ? (
            <CountdownRing
              remaining={remainingMs / 1000}
              total={payload.windowMs / 1000}
              size={72}
            />
          ) : null}
        </div>
      </header>

      {payload.paused ? (
        <Card padding="sm" className="text-center">
          <p className="text-h3 font-bold">Paused</p>
        </Card>
      ) : null}

      <AnimatePresence mode="wait">
        <motion.h1
          key={`q-${String(payload.questionIndex)}`}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.25 }}
          className="text-display font-extrabold leading-tight"
        >
          {question?.text ?? '…'}
        </motion.h1>
      </AnimatePresence>

      {question?.imageUrl ? (
        <img
          src={question.imageUrl}
          alt=""
          className="max-h-64 w-auto self-center rounded-lg object-contain"
        />
      ) : null}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2" role="group" aria-label="Answers">
        {(question?.options ?? []).map((label, index) => {
          const tally = payload.distribution[index] ?? 0;
          const isCorrect = revealed && payload.correctIndex === index;
          return (
            <div key={`${String(payload.questionIndex)}-${String(index)}`} className="relative">
              <AnswerButton
                slot={SLOTS[index] ?? 'a'}
                label={label}
                size="lg"
                disabled
                state={isCorrect ? 'correct' : revealed ? 'dimmed' : 'idle'}
              />
              {/* The tally bar is behind the label and only appears once answers are revealed. */}
              {revealed ? (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-1 rounded-b-lg bg-ink/40"
                  style={{ width: `${String((tally / maxTally) * 100)}%` }}
                  aria-hidden
                />
              ) : null}
              {revealed ? (
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-label font-bold tabular-nums">
                  {tally}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>

      {revealed && payload.explanation ? (
        <Card padding="md">
          <p className="text-body text-text-muted">{payload.explanation}</p>
        </Card>
      ) : null}

      <footer className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="md"
          disabled={busy}
          onClick={() => {
            command({ cmd: 'skip' });
          }}
        >
          Skip question
        </Button>
        <Button
          variant="secondary"
          size="md"
          disabled={busy}
          onClick={() => {
            command({ cmd: 'extendTimer', amount: 30_000 });
          }}
        >
          +30s
        </Button>
        <Button
          variant="secondary"
          size="md"
          disabled={busy}
          onClick={() => {
            command({ cmd: payload.paused ? 'resume' : 'pause' });
          }}
        >
          {payload.paused ? 'Resume' : 'Pause'}
        </Button>
        <Button
          variant="ghost"
          size="md"
          disabled={busy}
          onClick={() => {
            command({ cmd: 'endGame' });
          }}
        >
          End game
        </Button>
      </footer>
    </div>
  );
}

function toEntries(
  rows: { playerId: string; name: string; score: number; rank: number; delta?: number }[],
): LeaderboardEntry[] {
  return rows.map((row) => ({
    id: row.playerId,
    name: row.name,
    score: row.score,
    rank: row.rank,
    ...(row.delta === undefined ? {} : { delta: row.delta }),
  }));
}

/**
 * Milliseconds remaining, derived from the server's absolute deadline so the big screen and every
 * phone agree on the clock.
 */
function useRemaining(deadline: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 100);
    return () => {
      clearInterval(id);
    };
  }, [deadline]);
  if (deadline === null) return 0;
  return Math.max(0, deadline - now);
}

export type { TriviaHostPayload, TriviaPhase };
