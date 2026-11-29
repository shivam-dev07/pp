import { Badge, Button, Card, CountdownBar, EmptyState } from '@party/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';
import { useRemaining } from '../state/use-remaining';

/**
 * Guess the Colleague — player controller (P8).
 *
 * Four big name buttons and a fact. The whole interaction is one tap, because this is played on a
 * phone, in a room, often one-handed, and the social pressure is already the hard part.
 *
 * The server decides what a player may see: `answerIndex` is null until the player has answered or
 * the round has closed, and `myAnswerCorrect` is only set once they have. A client that guessed from
 * the layout could not do better than the option order, which is shuffled per round.
 */

type ColleaguePhase = 'intro' | 'reveal' | 'answer' | 'result' | 'score' | 'finished';

type PlayerPayload = {
  phase: ColleaguePhase;
  roundIndex: number;
  roundCount: number;
  facts: string[];
  factsTotal: number;
  options: string[];
  myAnswerIndex: number | null;
  myAnswerCorrect: boolean | null;
  myPoints: number;
  answerIndex: number | null;
  score: number;
  answeredCount: number;
  playerCount: number;
  photoUrl: string | null;
  deadline: number | null;
  paused: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asPlayerPayload(value: unknown): PlayerPayload | null {
  // `GameRunner.viewFor` flattens the module's `data` into the payload, so the view is already flat.
  const p = asRecord(value);
  if (!p || typeof p.phase !== 'string') return null;
  const strings = (input: unknown): string[] =>
    Array.isArray(input) ? input.filter((x): x is string => typeof x === 'string') : [];
  const num = (input: unknown, fallback: number): number =>
    typeof input === 'number' ? input : fallback;
  const nullableNum = (input: unknown): number | null => (typeof input === 'number' ? input : null);

  return {
    phase: p.phase as ColleaguePhase,
    roundIndex: num(p.roundIndex, 0),
    roundCount: num(p.roundCount, 1),
    facts: strings(p.facts),
    factsTotal: num(p.factsTotal, 0),
    options: strings(p.options),
    myAnswerIndex: nullableNum(p.myAnswerIndex),
    myAnswerCorrect: typeof p.myAnswerCorrect === 'boolean' ? p.myAnswerCorrect : null,
    myPoints: num(p.myPoints, 0),
    answerIndex: nullableNum(p.answerIndex),
    score: num(p.score, 0),
    answeredCount: num(p.answeredCount, 0),
    playerCount: num(p.playerCount, 0),
    photoUrl: typeof p.photoUrl === 'string' ? p.photoUrl : null,
    deadline: nullableNum(p.deadline),
    paused: p.paused === true,
  };
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export function ColleagueController() {
  const { sendGameIntent } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asPlayerPayload(game?.payload);

  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const remainingMs = useRemaining(payload?.deadline ?? null);

  // A new round clears the local "I tapped this" marker, so a stale highlight cannot survive.
  useEffect(() => {
    setPending(null);
  }, [payload?.roundIndex, payload?.phase]);

  const answer = useCallback(
    (optionIndex: number) => {
      if (!game) return;
      setPending(optionIndex);
      setBusy(true);
      void sendGameIntent(game.gameId as never, { type: 'answer', optionIndex }).finally(() => {
        setBusy(false);
      });
    },
    [game, sendGameIntent],
  );

  const statusLine = useMemo(() => {
    if (!payload) return '';
    if (payload.paused) return 'Paused.';
    switch (payload.phase) {
      case 'reveal':
        return payload.factsTotal > 1 && payload.facts.length < payload.factsTotal
          ? 'Reading the clues…'
          : 'Whose is it?';
      case 'answer':
        return payload.myAnswerIndex === null
          ? 'Pick the name you think it is.'
          : 'Waiting for the others…';
      case 'result':
        return payload.myAnswerCorrect === true
          ? 'You got it!'
          : payload.myAnswerCorrect === false
            ? 'Not this time.'
            : "You didn't answer.";
      case 'finished':
        return 'Game over.';
      default:
        return 'Get ready…';
    }
  }, [payload]);

  if (!payload) {
    return (
      <EmptyState
        title="Waiting for the game"
        description="This screen fills in as soon as the host starts a round."
      />
    );
  }

  const chosen = payload.myAnswerIndex ?? pending;

  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-heading font-bold">Guess the Colleague</h1>
        <div className="flex items-center gap-2">
          <Badge tone="neutral">
            Round {payload.roundIndex + 1} / {payload.roundCount}
          </Badge>
          <Badge tone="accent" aria-label={`Your score ${String(payload.score)}`}>
            {payload.score}
          </Badge>
        </div>
      </header>

      <p className="text-label text-text-muted" role="status" aria-live="polite">
        {statusLine}
      </p>

      {payload.photoUrl ? (
        <img
          src={payload.photoUrl}
          alt="Photo of the colleague"
          className="max-h-64 w-full rounded-xl border border-border object-cover"
          data-testid="colleague-photo"
        />
      ) : null}

      {payload.facts.length > 0 ? (
        <Card className="flex flex-col gap-2 p-4">
          <p className="text-label font-semibold text-text-muted">
            {payload.factsTotal > 1
              ? `Clue ${String(payload.facts.length)} of ${String(payload.factsTotal)}`
              : 'Clue'}
          </p>
          {payload.facts.map((fact, index) => (
            <p key={`${String(index)}-${fact}`} className="text-body">
              “{fact}”
            </p>
          ))}
        </Card>
      ) : null}

      <div className="flex flex-col gap-2" role="group" aria-label="Who is it?">
        {payload.options.map((name, index) => {
          const isChosen = chosen === index;
          const isAnswer = payload.answerIndex === index;
          // Only decorate the button once the round is closed, so the colour cannot leak the answer
          // to a player who has not answered yet.
          const revealed = payload.answerIndex !== null;
          return (
            <Button
              key={`${String(index)}-${name}`}
              size="lg"
              variant={revealed && isAnswer ? 'primary' : isChosen ? 'secondary' : 'secondary'}
              onClick={() => answer(index)}
              disabled={busy || payload.phase !== 'answer' || payload.myAnswerIndex !== null}
              aria-pressed={isChosen}
              className="justify-start text-left"
            >
              <span className="mr-2 font-mono text-text-muted">{LETTERS[index] ?? '?'}</span>
              {name}
            </Button>
          );
        })}
      </div>

      {payload.phase === 'result' && payload.myAnswerIndex !== null ? (
        <Card className="p-4">
          <p className="text-body">
            {payload.myAnswerCorrect === true ? (
              <>
                Correct — <strong>+{payload.myPoints}</strong> points.
              </>
            ) : (
              <>No points this round.</>
            )}
          </p>
        </Card>
      ) : null}

      {payload.phase === 'result' ? (
        <p className="text-label text-text-muted">
          {payload.answeredCount} of {payload.playerCount} answered.
        </p>
      ) : null}

      {payload.deadline !== null && payload.phase !== 'result' ? (
        <CountdownBar remaining={remainingMs} total={Math.max(remainingMs, 1)} label="Time left" />
      ) : null}
    </div>
  );
}
