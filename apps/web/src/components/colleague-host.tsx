import { Badge, Card, CountdownBar, EmptyState } from '@party/ui';
import { useMemo } from 'react';

import { useGameStore } from '../state/game-store';
import { useRemaining } from '../state/use-remaining';

/**
 * Guess the Colleague — host board (P8).
 *
 * This is the projector: it carries the facts one at a time, the four names, and the tally of how
 * many people have answered. The host view knows the correct option, so the job here is to *not* show
 * it until the room has answered — `answerIndex` arrives as null until the round closes, and the
 * highlight is keyed off that rather than off a local phase guess.
 */

type ColleaguePhase = 'intro' | 'reveal' | 'answer' | 'result' | 'score' | 'finished';

type HostPayload = {
  phase: ColleaguePhase;
  roundIndex: number;
  roundCount: number;
  facts: string[];
  factsTotal: number;
  options: string[];
  answerIndex: number | null;
  answeredCount: number;
  playerCount: number;
  correctCount: number;
  photoUrl: string | null;
  subjectName: string | null;
  deadline: number | null;
  paused: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asHostPayload(value: unknown): HostPayload | null {
  const p = asRecord(value);
  if (!p || typeof p.phase !== 'string') return null;
  const strings = (input: unknown): string[] =>
    Array.isArray(input) ? input.filter((x): x is string => typeof x === 'string') : [];
  const num = (input: unknown, fallback: number): number =>
    typeof input === 'number' ? input : fallback;
  return {
    phase: p.phase as ColleaguePhase,
    roundIndex: num(p.roundIndex, 0),
    roundCount: num(p.roundCount, 1),
    facts: strings(p.facts),
    factsTotal: num(p.factsTotal, 0),
    options: strings(p.options),
    answerIndex: typeof p.answerIndex === 'number' ? p.answerIndex : null,
    answeredCount: num(p.answeredCount, 0),
    playerCount: num(p.playerCount, 0),
    correctCount: num(p.correctCount, 0),
    photoUrl: typeof p.photoUrl === 'string' ? p.photoUrl : null,
    subjectName: typeof p.subjectName === 'string' ? p.subjectName : null,
    deadline: typeof p.deadline === 'number' ? p.deadline : null,
    paused: p.paused === true,
  };
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export function ColleagueHost() {
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asHostPayload(game?.payload);
  const remainingMs = useRemaining(payload?.deadline ?? null);

  const prompt = useMemo(() => {
    if (!payload) return '';
    if (payload.paused) return 'Paused';
    switch (payload.phase) {
      case 'reveal':
        return 'Whose fun fact is this?';
      case 'answer':
        return 'Lock in your answer';
      case 'result':
        return payload.subjectName ? `It was ${payload.subjectName}` : 'That was it';
      case 'finished':
        return 'Final scores';
      default:
        return 'Get ready';
    }
  }, [payload]);

  if (!payload) {
    return (
      <EmptyState
        title="No game running"
        description="Start Guess the Colleague once the colleagues have submitted."
      />
    );
  }

  const revealed = payload.answerIndex !== null;

  return (
    <div className="flex min-h-full flex-col gap-6 p-8">
      <header className="flex items-center justify-between">
        <h1 className="text-display font-bold">Guess the Colleague</h1>
        <div className="flex items-center gap-3">
          <Badge tone="neutral">
            Round {payload.roundIndex + 1} / {payload.roundCount}
          </Badge>
          <Badge tone="accent">
            {payload.answeredCount} / {payload.playerCount} answered
          </Badge>
        </div>
      </header>

      <p className="text-heading text-text-muted" role="status" aria-live="polite">
        {prompt}
      </p>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {payload.facts.map((fact, index) => (
            <Card
              key={`${String(index)}-${fact}`}
              className="p-6"
              // The newest clue is the one the room is reading; a slightly louder treatment draws the
              // eye there without a colour-only signal.
              data-testid={`colleague-fact-${String(index)}`}
            >
              <p className="text-heading font-medium">“{fact}”</p>
            </Card>
          ))}
          {payload.facts.length === 0 ? (
            <p className="text-body text-text-muted">Waiting for the first clue…</p>
          ) : null}
          {payload.photoUrl ? (
            <img
              src={payload.photoUrl}
              alt={
                payload.subjectName ? `Photo of ${payload.subjectName}` : 'Photo of the colleague'
              }
              className="max-h-80 w-full rounded-xl border border-border object-cover"
            />
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {payload.options.map((name, index) => {
            const isAnswer = payload.answerIndex === index;
            return (
              <Card
                key={`${String(index)}-${name}`}
                className={[
                  'flex items-center gap-3 p-6',
                  revealed && isAnswer ? 'border-2 border-accent' : '',
                ].join(' ')}
                data-testid={revealed && isAnswer ? 'colleague-answer' : undefined}
              >
                <span className="font-mono text-heading text-text-muted">
                  {LETTERS[index] ?? '?'}
                </span>
                <span className="text-heading font-semibold">{name}</span>
              </Card>
            );
          })}
        </div>
      </div>

      {payload.phase === 'result' ? (
        <p className="text-body text-text-muted">
          {payload.correctCount} of {payload.answeredCount} got it right.
        </p>
      ) : null}

      {payload.deadline !== null && payload.phase !== 'result' ? (
        <CountdownBar remaining={remainingMs} total={Math.max(remainingMs, 1)} label="Time left" />
      ) : null}
    </div>
  );
}

/** Exposed for the stage's test seam, mirroring the other games. */
export const colleagueHostParser = asHostPayload;
