import {
  AnswerButton,
  Card,
  CountdownBar,
  Leaderboard,
  type LeaderboardEntry,
  type AnswerSlot,
} from '@party/ui';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';

/**
 * Trivia Blitz — controller (player) view, P4.
 *
 * The server is authoritative: this component renders whatever `selectedIndex` the snapshot reports
 * and sends exactly one `answer` intent. It never advances the question and never decides whether an
 * answer was right — both arrive from the server. So a modified client cannot score points, and a
 * reconnect is trivial because the snapshot already contains the player's own selection.
 *
 * Payload shape is `buildPlayerView` in `packages/game-engine/src/trivia/module.ts`.
 */

type TriviaPhase = 'intro' | 'question' | 'locked' | 'reveal' | 'leaderboard' | 'finished';

type TriviaPlayerPayload = {
  phase: TriviaPhase;
  paused: boolean;
  questionIndex: number;
  questionCount: number;
  questionText: string | null;
  options: string[];
  selectedIndex: number | null;
  /** The full answer window in ms; denominator for the timer bar. */
  windowMs: number;
  correctIndex: number | null;
  explanation: string | null;
  streak: number;
  lastGain: number;
  score: number;
  rank: number;
};

const SLOTS: readonly AnswerSlot[] = ['a', 'b', 'c', 'd'];

/** Assumes nothing: the payload crossed the wire, so every field is re-checked. */
function asPlayerPayload(value: unknown): TriviaPlayerPayload | null {
  if (typeof value !== 'object' || value === null) return null;
  const p = value as Record<string, unknown>;
  if (typeof p.phase !== 'string') return null;
  if (!Array.isArray(p.options)) return null;
  return {
    phase: p.phase as TriviaPhase,
    paused: p.paused === true,
    questionIndex: typeof p.questionIndex === 'number' ? p.questionIndex : 0,
    questionCount: typeof p.questionCount === 'number' ? p.questionCount : 0,
    questionText: typeof p.questionText === 'string' ? p.questionText : null,
    options: p.options.filter((o): o is string => typeof o === 'string'),
    selectedIndex: typeof p.selectedIndex === 'number' ? p.selectedIndex : null,
    windowMs: typeof p.windowMs === 'number' && p.windowMs > 0 ? p.windowMs : 20_000,
    correctIndex: typeof p.correctIndex === 'number' ? p.correctIndex : null,
    explanation: typeof p.explanation === 'string' ? p.explanation : null,
    streak: typeof p.streak === 'number' ? p.streak : 0,
    lastGain: typeof p.lastGain === 'number' ? p.lastGain : 0,
    score: typeof p.score === 'number' ? p.score : 0,
    rank: typeof p.rank === 'number' ? p.rank : 0,
  };
}

export function TriviaController({ gameId = 'trivia' }: { gameId?: 'trivia' | 'festive' }) {
  const { sendGameIntent } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asPlayerPayload(game?.payload);

  /** True between the tap and the server's echo, so a double tap cannot send twice. */
  const [submitting, setSubmitting] = useState(false);

  const phase = payload?.phase ?? 'intro';
  const questionIndex = payload?.questionIndex ?? 0;

  // A new question always clears the local guard, including after a reconnect.
  useEffect(() => {
    setSubmitting(false);
  }, [questionIndex]);

  const remainingMs = useRemaining(game?.deadline ?? null);

  const answer = useCallback(
    (optionIndex: number) => {
      if (phase !== 'question' || submitting || payload?.selectedIndex !== null) return;
      setSubmitting(true);
      // A failed intent *rejects* (only successes resolve), and a rejected answer was not recorded,
      // so the button is re-enabled to let the player try again.
      sendGameIntent(gameId, { type: 'answer', optionIndex }).catch(() => {
        setSubmitting(false);
      });
    },
    /*
     * `gameId` is in the dependency list because the intent is addressed to it: without it the
     * callback would keep answering whichever game it was first rendered for, so a player who moved
     * from Trivia to the Christmas quiz in the same session would send answers to the wrong game.
     */
    [phase, payload?.selectedIndex, sendGameIntent, submitting, gameId],
  );

  if (!game || !payload) {
    return (
      <Card padding="md">
        <p className="text-body text-text-muted">Waiting for the game to start…</p>
      </Card>
    );
  }

  if (phase === 'intro') {
    return (
      <Card padding="lg" className="flex flex-col items-center gap-3 text-center">
        <p className="text-label uppercase tracking-wider text-text-muted">Get ready</p>
        <h2 className="text-h1 font-extrabold">Trivia Blitz</h2>
        <p className="text-body text-text-muted">
          {String(payload.questionCount)} questions. Answer fast for bonus points.
        </p>
      </Card>
    );
  }

  if (phase === 'finished') {
    return (
      <Card padding="lg" className="flex flex-col items-center gap-2 text-center">
        <p className="text-label uppercase tracking-wider text-text-muted">Final score</p>
        <h2 className="text-display font-extrabold tabular-nums">
          {payload.score.toLocaleString()}
        </h2>
        <p className="text-body text-text-muted">
          {payload.rank > 0
            ? `You finished #${String(payload.rank)}`
            : 'Scores are on the big screen.'}
        </p>
      </Card>
    );
  }

  if (phase === 'leaderboard') {
    const board = readLeaderboard(game.payload);
    const selfId = snapshot?.self?.playerId ?? null;
    const entries: LeaderboardEntry[] = board.map((row) => ({
      id: row.playerId,
      name: row.name,
      score: row.score,
      rank: row.rank,
      isSelf: row.playerId === selfId,
    }));
    return (
      <Card padding="md" className="flex flex-col gap-2">
        <h2 className="text-h3 font-bold">Leaderboard</h2>
        {entries.length > 0 ? (
          <Leaderboard entries={entries} />
        ) : (
          <p className="text-body text-text-muted">Waiting for scores…</p>
        )}
      </Card>
    );
  }

  const revealed = phase === 'reveal';
  const locked = phase === 'locked';

  return (
    <div className="flex flex-col gap-3">
      <Card padding="sm" className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <p className="text-label text-text-muted">
            Question {questionIndex + 1} / {payload.questionCount}
          </p>
          <p className="text-label font-semibold tabular-nums">
            {payload.score.toLocaleString()} pts
          </p>
        </div>
        {payload.paused ? (
          <p className="text-label font-bold text-text-muted">Paused by the host</p>
        ) : (
          <CountdownBar remaining={remainingMs} total={payload.windowMs} />
        )}
      </Card>

      <AnimatePresence mode="wait">
        <motion.h2
          key={`${String(questionIndex)}-${payload.questionText ?? ''}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.18 }}
          className="text-h2 font-extrabold leading-tight"
        >
          {payload.questionText ?? '…'}
        </motion.h2>
      </AnimatePresence>

      <div className="flex flex-col gap-2" role="group" aria-label="Answer choices">
        {payload.options.map((label, index) => {
          const selected = payload.selectedIndex === index;
          const isCorrect = revealed && payload.correctIndex === index;
          const isWrong = revealed && selected && payload.correctIndex !== index;
          return (
            <AnswerButton
              key={`${String(questionIndex)}-${String(index)}`}
              slot={SLOTS[index] ?? 'a'}
              label={label}
              size="lg"
              disabled={phase !== 'question' || payload.selectedIndex !== null}
              state={
                isCorrect
                  ? 'correct'
                  : isWrong
                    ? 'wrong'
                    : selected
                      ? 'selected'
                      : revealed || locked
                        ? 'dimmed'
                        : 'idle'
              }
              onClick={() => {
                answer(index);
              }}
            />
          );
        })}
      </div>

      {revealed ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.2 }}
        >
          <Card padding="sm" className="flex flex-col gap-1">
            <p className="text-label font-bold tabular-nums">
              {payload.lastGain > 0
                ? `+${payload.lastGain.toLocaleString()} pts`
                : 'No points this round'}
              {payload.streak > 1 ? ` · ${String(payload.streak)} in a row` : ''}
            </p>
            {payload.explanation ? (
              <p className="text-body text-text-muted">{payload.explanation}</p>
            ) : null}
          </Card>
        </motion.div>
      ) : null}

      {locked ? (
        <Card padding="sm">
          <p className="text-body font-semibold">Answers locked — revealing soon…</p>
        </Card>
      ) : null}

      {phase === 'question' && payload.selectedIndex !== null ? (
        <Card padding="sm">
          <p className="text-body text-text-muted">Locked in. Answers cannot be changed.</p>
        </Card>
      ) : null}
    </div>
  );
}

/** Leaderboard rows are only sent on the leaderboard phase; read them defensively. */
function readLeaderboard(
  payload: unknown,
): { playerId: string; name: string; score: number; rank: number }[] {
  if (typeof payload !== 'object' || payload === null) return [];
  const raw = (payload as Record<string, unknown>).leaderboard;
  if (!Array.isArray(raw)) return [];
  const rows: { playerId: string; name: string; score: number; rank: number }[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.playerId !== 'string') continue;
    rows.push({
      playerId: r.playerId,
      name: typeof r.name === 'string' ? r.name : 'Player',
      score: typeof r.score === 'number' ? r.score : 0,
      rank: typeof r.rank === 'number' ? r.rank : rows.length + 1,
    });
  }
  return rows;
}

/**
 * Milliseconds remaining, derived from the server's absolute deadline.
 *
 * The deadline is epoch ms from the server, so a phone whose clock is minutes off would render a
 * nonsense countdown. `serverTs` in the same snapshot gives the offset, corrected on every snapshot.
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

export type { TriviaPhase, TriviaPlayerPayload };
