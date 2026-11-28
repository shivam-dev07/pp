import type { FacilitatorCommand } from '@party/protocol';
import {
  Badge,
  Button,
  Card,
  CountdownBar,
  EmptyState,
  Leaderboard,
  type LeaderboardEntry,
} from '@party/ui';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';

/**
 * Bluff — host (big screen) view, P5.
 *
 * The host screen is a public surface in the room, so it obeys the same anonymity rule as the phones:
 * during writing and voting it shows counts and an anonymous answer list, and **never** an author.
 * Attribution arrives only in `reveal`, where it is the whole point.
 *
 * The reveal is a sequence rather than a table: answers appear one at a time, each with its author and
 * how many people it fooled, and the truth lands last. `revealedCount` advances on a timer here (the
 * server already knows the full order), so the animation is presentation only and a reconnect picks up
 * the same ordering from the snapshot.
 */

type BluffPhase = 'prompt' | 'writing' | 'voting' | 'reveal' | 'scores' | 'finished';

type RevealedAnswer = {
  optionId: string;
  text: string;
  authorName: string | null;
  isTruth: boolean;
  fooled: number;
  autoFilled: boolean;
};

type ReviewItem = { optionId: string; text: string; autoFilled: boolean };

type BluffHostPayload = {
  phase: BluffPhase;
  paused: boolean;
  roundIndex: number;
  roundCount: number;
  prompt: string | null;
  submitted: number;
  totalPlayers: number;
  votesCast: number;
  options: { optionId: string; text: string }[] | null;
  answers: RevealedAnswer[] | null;
  leaderboard: { playerId: string; name: string; score: number; rank: number }[];
  leaderboardVisible: boolean;
  reviewQueue: ReviewItem[] | null;
};

/** Milliseconds between auto-revealed answers. */
const REVEAL_STEP_MS = 1200;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asHostPayload(value: unknown): BluffHostPayload | null {
  const p = asRecord(value);
  if (!p || typeof p.phase !== 'string') return null;
  return {
    phase: p.phase as BluffPhase,
    paused: p.paused === true,
    roundIndex: typeof p.roundIndex === 'number' ? p.roundIndex : 0,
    roundCount: typeof p.roundCount === 'number' ? p.roundCount : 0,
    prompt: typeof p.prompt === 'string' ? p.prompt : null,
    submitted: typeof p.submitted === 'number' ? p.submitted : 0,
    totalPlayers: typeof p.totalPlayers === 'number' ? p.totalPlayers : 0,
    votesCast: typeof p.votesCast === 'number' ? p.votesCast : 0,
    options: readOptions(p.options),
    answers: readAnswers(p.answers),
    leaderboard: readLeaderboard(p.leaderboard),
    leaderboardVisible: p.leaderboardVisible === true,
    reviewQueue: readReview(p.reviewQueue),
  };
}

function readOptions(value: unknown): { optionId: string; text: string }[] | null {
  if (!Array.isArray(value)) return null;
  const out: { optionId: string; text: string }[] = [];
  for (const item of value) {
    const o = asRecord(item);
    if (!o || typeof o.optionId !== 'string' || typeof o.text !== 'string') continue;
    out.push({ optionId: o.optionId, text: o.text });
  }
  return out;
}

function readAnswers(value: unknown): RevealedAnswer[] | null {
  if (!Array.isArray(value)) return null;
  const out: RevealedAnswer[] = [];
  for (const item of value) {
    const a = asRecord(item);
    if (!a || typeof a.optionId !== 'string') continue;
    out.push({
      optionId: a.optionId,
      text: typeof a.text === 'string' ? a.text : '',
      authorName: typeof a.authorName === 'string' ? a.authorName : null,
      isTruth: a.isTruth === true,
      fooled: typeof a.fooled === 'number' ? a.fooled : 0,
      autoFilled: a.autoFilled === true,
    });
  }
  return out;
}

function readLeaderboard(
  value: unknown,
): { playerId: string; name: string; score: number; rank: number }[] {
  if (!Array.isArray(value)) return [];
  const out: { playerId: string; name: string; score: number; rank: number }[] = [];
  for (const item of value) {
    const r = asRecord(item);
    if (!r || typeof r.playerId !== 'string') continue;
    out.push({
      playerId: r.playerId,
      name: typeof r.name === 'string' ? r.name : 'Player',
      score: typeof r.score === 'number' ? r.score : 0,
      rank: typeof r.rank === 'number' ? r.rank : out.length + 1,
    });
  }
  return out;
}

function readReview(value: unknown): ReviewItem[] | null {
  if (!Array.isArray(value)) return null;
  const out: ReviewItem[] = [];
  for (const item of value) {
    const r = asRecord(item);
    if (!r || typeof r.optionId !== 'string' || typeof r.text !== 'string') continue;
    out.push({ optionId: r.optionId, text: r.text, autoFilled: r.autoFilled === true });
  }
  return out;
}

export function BluffHost() {
  const { sendFacilitator } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asHostPayload(game?.payload);

  const [busy, setBusy] = useState(false);
  const [revealedCount, setRevealedCount] = useState(0);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [replacement, setReplacement] = useState('');

  const roundIndex = payload?.roundIndex ?? 0;
  const phase = payload?.phase ?? 'prompt';

  // A new round resets the reveal animation.
  useEffect(() => {
    setRevealedCount(0);
  }, [roundIndex, phase]);

  const totalAnswers = payload?.answers?.length ?? 0;

  // Advance the reveal on a timer while the facilitator is not driving it by hand.
  useEffect(() => {
    if (phase !== 'reveal' || totalAnswers === 0) return;
    if (revealedCount >= totalAnswers) return;
    const id = setTimeout(() => {
      setRevealedCount((n) => Math.min(n + 1, totalAnswers));
    }, REVEAL_STEP_MS);
    return () => {
      clearTimeout(id);
    };
  }, [phase, revealedCount, totalAnswers]);

  const command = useCallback(
    (command: FacilitatorCommand) => {
      if (busy) return;
      setBusy(true);
      sendFacilitator(command, 'bluff')
        .catch(() => {
          /* the snapshot is authoritative; nothing to reconcile locally */
        })
        .finally(() => {
          setBusy(false);
        });
    },
    [busy, sendFacilitator],
  );

  const entries: LeaderboardEntry[] = useMemo(
    () =>
      (payload?.leaderboard ?? []).map((row) => ({
        id: row.playerId,
        name: row.name,
        score: row.score,
        rank: row.rank,
      })),
    [payload?.leaderboard],
  );

  if (!game || !payload) {
    return (
      <Card padding="lg" className="text-center">
        <p className="text-body text-text-muted">Waiting for a game to start…</p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge tone="accent">Bluff</Badge>
          <p className="text-label text-text-muted">
            Round {payload.roundIndex + 1} of {payload.roundCount}
          </p>
        </div>
        <FacilitatorControls
          phase={phase}
          paused={payload.paused}
          leaderboardVisible={payload.leaderboardVisible}
          busy={busy}
          onCommand={command}
        />
      </div>

      {payload.prompt ? (
        <motion.h1
          key={`${String(roundIndex)}-prompt`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-h1 font-extrabold leading-tight"
        >
          {payload.prompt}
        </motion.h1>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <Card padding="sm" className="flex items-center justify-between">
          <p className="text-label text-text-muted">Answers written</p>
          <p className="text-h3 font-bold tabular-nums">
            {payload.submitted} / {payload.totalPlayers}
          </p>
        </Card>
        <Card padding="sm" className="flex items-center justify-between">
          <p className="text-label text-text-muted">Votes cast</p>
          <p className="text-h3 font-bold tabular-nums">
            {payload.votesCast} / {payload.totalPlayers}
          </p>
        </Card>
      </div>

      {phase === 'voting' && payload.options ? (
        <Card padding="md" className="flex flex-col gap-2">
          <p className="text-label uppercase tracking-wider text-text-muted">
            {payload.options.length} answers — vote for the real one
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {payload.options.map((option) => (
              <li
                key={option.optionId}
                className="rounded-lg border border-border bg-surface px-4 py-3 text-body font-semibold"
              >
                {option.text}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {phase === 'reveal' && payload.answers ? (
        <RevealList answers={payload.answers} revealedCount={revealedCount} />
      ) : null}

      {payload.reviewQueue && payload.reviewQueue.length > 0 ? (
        <Card padding="md" className="flex flex-col gap-2">
          <p className="text-label font-bold uppercase tracking-wider text-warning">
            Review before reveal ({payload.reviewQueue.length})
          </p>
          <ul className="flex flex-col gap-2">
            {payload.reviewQueue.map((item) => (
              <li
                key={item.optionId}
                className="flex flex-col gap-2 rounded-lg border border-border p-3"
              >
                <p className="text-body font-semibold">{item.text}</p>
                {replacing === item.optionId ? (
                  <div className="flex flex-col gap-2">
                    <input
                      className="w-full rounded-md border border-border bg-surface px-3 py-2 text-body"
                      value={replacement}
                      onChange={(e) => {
                        setReplacement(e.target.value);
                      }}
                      maxLength={60}
                      placeholder="Replacement text"
                      aria-label="Replacement text"
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => {
                          command({
                            cmd: 'override',
                            action: 'replace',
                            target: item.optionId,
                            text: replacement,
                          });
                          setReplacing(null);
                          setReplacement('');
                        }}
                        disabled={replacement.trim().length === 0}
                      >
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setReplacing(null);
                          setReplacement('');
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        command({ cmd: 'override', action: 'approve', target: item.optionId });
                      }}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setReplacing(item.optionId);
                      }}
                    >
                      Replace
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        command({ cmd: 'override', action: 'remove', target: item.optionId });
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {phase === 'scores' || phase === 'finished' || payload.leaderboardVisible ? (
        <Card padding="md" className="flex flex-col gap-2">
          <h2 className="text-h3 font-bold">Leaderboard</h2>
          {entries.length > 0 ? (
            <Leaderboard entries={entries} />
          ) : (
            <EmptyState title="No scores yet" description="Scores appear after the first round." />
          )}
        </Card>
      ) : null}
    </div>
  );
}

function RevealList({
  answers,
  revealedCount,
}: {
  answers: RevealedAnswer[];
  revealedCount: number;
}) {
  const visible = answers.slice(0, revealedCount);
  return (
    <Card padding="md" className="flex flex-col gap-2">
      <p className="text-label uppercase tracking-wider text-text-muted">The reveal</p>
      <ul className="flex flex-col gap-2">
        <AnimatePresence initial={false}>
          {visible.map((answer, index) => (
            <motion.li
              key={answer.optionId}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.25, delay: index === visible.length - 1 ? 0 : 0 }}
              className={[
                'flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 px-4 py-3',
                answer.isTruth ? 'border-success bg-success/10' : 'border-border bg-surface',
              ].join(' ')}
            >
              <div className="flex flex-col">
                <span className="text-body font-semibold">{answer.text}</span>
                <span className="text-label text-text-muted">
                  {answer.isTruth
                    ? 'The real answer'
                    : answer.authorName
                      ? `Written by ${answer.authorName}${answer.autoFilled ? ' (auto)' : ''}`
                      : 'No author'}
                </span>
              </div>
              {answer.isTruth ? (
                <Badge tone="success">THE TRUTH</Badge>
              ) : (
                <Badge tone={answer.fooled > 0 ? 'accent' : 'neutral'}>
                  {answer.fooled} fooled
                </Badge>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {revealedCount < answers.length ? (
        <p className="text-label text-text-muted">
          {answers.length - revealedCount} more to reveal…
        </p>
      ) : null}
    </Card>
  );
}

function FacilitatorControls(props: {
  phase: BluffPhase;
  paused: boolean;
  leaderboardVisible: boolean;
  busy: boolean;
  onCommand: (command: FacilitatorCommand) => void;
}) {
  const { phase, paused, busy, onCommand } = props;
  return (
    <div className="flex flex-wrap gap-2">
      {phase === 'prompt' || phase === 'writing' ? (
        <>
          <Button
            size="sm"
            onClick={() => {
              onCommand({ cmd: 'skip' });
            }}
            disabled={busy}
          >
            Open voting
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onCommand({ cmd: 'extendTimer', amount: 30_000 });
            }}
            disabled={busy}
          >
            +30s
          </Button>
        </>
      ) : null}
      {phase === 'voting' ? (
        <Button
          size="sm"
          onClick={() => {
            onCommand({ cmd: 'skip' });
          }}
          disabled={busy}
        >
          Close voting
        </Button>
      ) : null}
      {phase === 'reveal' ? (
        <Button
          size="sm"
          onClick={() => {
            onCommand({ cmd: 'override', action: 'nextRound' });
          }}
          disabled={busy}
        >
          Next round
        </Button>
      ) : null}
      {phase === 'scores' ? (
        <Button
          size="sm"
          onClick={() => {
            onCommand({ cmd: 'skip' });
          }}
          disabled={busy}
        >
          Finish
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          onCommand({ cmd: paused ? 'resume' : 'pause' });
        }}
        disabled={busy}
      >
        {paused ? 'Resume' : 'Pause'}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          onCommand({ cmd: props.leaderboardVisible ? 'hideLeaderboard' : 'showLeaderboard' });
        }}
        disabled={busy}
      >
        {props.leaderboardVisible ? 'Hide board' : 'Show board'}
      </Button>
      <Button
        size="sm"
        variant="danger"
        onClick={() => {
          onCommand({ cmd: 'endGame' });
        }}
        disabled={busy}
      >
        End
      </Button>
    </div>
  );
}

/** Exposed for a timer bar if the stage needs one; the host screen uses the counts instead. */
export function BluffCountdown({ remaining, total }: { remaining: number; total: number }) {
  return <CountdownBar remaining={remaining} total={total} />;
}

export type { BluffHostPayload, BluffPhase };
