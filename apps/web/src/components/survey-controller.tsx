import type { GameId } from '@party/protocol';
import { Badge, Button, Card, CountdownBar, EmptyState } from '@party/ui';
import { motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';
import { useRemaining } from '../state/use-remaining';

/**
 * Survey Showdown — player controller (P6).
 *
 * Three jobs, decided entirely by what the server puts in the payload:
 *  - the **captain** sees a buzzer during the faceoff, then an answer box while their team controls;
 *  - a **teammate** sees a suggestion box that sends answers to their captain, never to the board;
 *  - everyone sees their team's score and the strikes.
 *
 * The controller never decides who may act: `canBuzz` and `canGuess` come from the server, which is
 * the only party that knows the faceoff result. Rendering a button because the phase "looks right" is
 * how a client and a server drift apart.
 */

type SurveyPhase = 'question' | 'faceoff' | 'play' | 'steal' | 'reveal_all' | 'score' | 'finished';

type RevealedAnswer = { id: string; text: string; points: number };

type SurveyPlayerPayload = {
  phase: SurveyPhase;
  roundIndex: number;
  roundCount: number;
  prompt: string | null;
  teamId: string | null;
  teamName: string | null;
  isCaptain: boolean;
  isControlling: boolean;
  canBuzz: boolean;
  canGuess: boolean;
  strikes: number;
  strikesAllowed: number;
  score: number;
  revealedAnswers: RevealedAnswer[];
  suggestions: { text: string; fromName: string }[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asPhase(value: unknown): SurveyPhase {
  const phases: SurveyPhase[] = [
    'question',
    'faceoff',
    'play',
    'steal',
    'reveal_all',
    'score',
    'finished',
  ];
  return phases.find((p) => p === value) ?? 'question';
}

function asPlayerPayload(value: unknown): SurveyPlayerPayload | null {
  const p = asRecord(value);
  if (!p) return null;
  const revealed: RevealedAnswer[] = Array.isArray(p.revealedAnswers)
    ? p.revealedAnswers.flatMap((item) => {
        const r = asRecord(item);
        if (!r || typeof r.id !== 'string' || typeof r.text !== 'string') return [];
        return [{ id: r.id, text: r.text, points: typeof r.points === 'number' ? r.points : 0 }];
      })
    : [];
  const suggestions: { text: string; fromName: string }[] = Array.isArray(p.suggestions)
    ? p.suggestions.flatMap((item) => {
        const r = asRecord(item);
        if (!r || typeof r.text !== 'string') return [];
        return [
          { text: r.text, fromName: typeof r.fromName === 'string' ? r.fromName : 'Teammate' },
        ];
      })
    : [];
  return {
    phase: asPhase(p.phase),
    roundIndex: typeof p.roundIndex === 'number' ? p.roundIndex : 0,
    roundCount: typeof p.roundCount === 'number' ? p.roundCount : 1,
    prompt: typeof p.prompt === 'string' ? p.prompt : null,
    teamId: typeof p.teamId === 'string' ? p.teamId : null,
    teamName: typeof p.teamName === 'string' ? p.teamName : null,
    isCaptain: p.isCaptain === true,
    isControlling: p.isControlling === true,
    canBuzz: p.canBuzz === true,
    canGuess: p.canGuess === true,
    strikes: typeof p.strikes === 'number' ? p.strikes : 0,
    strikesAllowed: typeof p.strikesAllowed === 'number' ? p.strikesAllowed : 3,
    score: typeof p.score === 'number' ? p.score : 0,
    revealedAnswers: revealed,
    suggestions,
  };
}

const HINT: Partial<Record<SurveyPhase, string>> = {
  question: 'The host is reading the question…',
  faceoff: 'Captains, get ready to buzz.',
  play: 'Your team is guessing.',
  steal: 'Steal attempt — one guess.',
  reveal_all: 'Here are the answers.',
  score: 'Round over.',
  finished: 'Game over.',
};

export function SurveyController() {
  const { sendGameIntent } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asPlayerPayload(game?.payload);

  const [guess, setGuess] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const remainingMs = useRemaining(game?.deadline ?? null);

  const phase = payload?.phase ?? 'question';

  // Clear the input when the turn moves on, so a stale answer is not resent by an accidental double tap.
  useEffect(() => {
    setGuess('');
    setSuggestion('');
  }, [phase, payload?.roundIndex]);

  const buzz = useCallback(() => {
    if (!game) return;
    setBusy(true);
    void sendGameIntent(game.gameId as GameId, { type: 'buzz' }).finally(() => {
      setBusy(false);
    });
  }, [game, sendGameIntent]);

  const submitGuess = useCallback(() => {
    if (!game) return;
    const text = guess.trim();
    if (text.length === 0) return;
    setBusy(true);
    setNotice(null);
    void sendGameIntent(game.gameId as GameId, { type: 'guess', text }).finally(() => {
      setBusy(false);
      setGuess('');
    });
  }, [game, guess, sendGameIntent]);

  const submitSuggestion = useCallback(() => {
    if (!game) return;
    const text = suggestion.trim();
    if (text.length === 0) return;
    setBusy(true);
    void sendGameIntent(game.gameId as GameId, { type: 'suggest', text })
      .then(() => {
        // A rejected send throws (see `IntentError`), so a resolved promise means it landed.
        setNotice('Sent to your captain.');
      })
      .finally(() => {
        setBusy(false);
        setSuggestion('');
      });
  }, [game, suggestion, sendGameIntent]);

  const strikes = useMemo(
    () =>
      Array.from({ length: payload?.strikesAllowed ?? 3 }, (_, i) => i < (payload?.strikes ?? 0)),
    [payload?.strikes, payload?.strikesAllowed],
  );

  if (!payload) {
    return (
      <EmptyState
        title="Waiting for the game"
        description="This screen fills in as soon as the host starts a round."
      />
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-heading font-bold">Survey Showdown</h1>
        <Badge tone="neutral">
          Round {payload.roundIndex + 1} / {payload.roundCount}
        </Badge>
      </header>

      {payload.teamName ? (
        <Card className="flex items-center justify-between p-4">
          <div className="flex flex-col">
            <span className="text-label text-text-muted">Your team</span>
            <span className="text-heading font-semibold">{payload.teamName}</span>
          </div>
          <div className="text-right">
            <span className="text-label text-text-muted">Score</span>
            <p className="text-heading font-bold tabular-nums">{payload.score}</p>
          </div>
        </Card>
      ) : (
        <Card className="p-4">
          <p className="text-body text-text-muted">You are spectating this round.</p>
        </Card>
      )}

      {payload.prompt ? (
        <Card className="p-4">
          <p className="text-body font-semibold">{payload.prompt}</p>
        </Card>
      ) : null}

      <p role="status" aria-live="polite" className="text-label text-text-muted">
        {HINT[phase] ?? ''}
      </p>

      {payload.strikes > 0 ? (
        <div
          className="flex gap-2"
          role="img"
          aria-label={`${payload.strikes} of ${payload.strikesAllowed} strikes`}
        >
          {strikes.map((hit, i) => (
            <motion.span
              key={i}
              initial={{ scale: 0.6 }}
              animate={{ scale: 1 }}
              className={hit ? 'text-heading font-black text-danger' : 'text-heading text-border'}
              aria-hidden="true"
            >
              ✕
            </motion.span>
          ))}
        </div>
      ) : null}

      {payload.canBuzz ? (
        <Button size="lg" onClick={buzz} disabled={busy} className="min-h-24 text-heading">
          BUZZ
        </Button>
      ) : null}

      {payload.canGuess ? (
        <Card className="flex flex-col gap-3 p-4">
          <label htmlFor="survey-guess" className="text-label font-semibold">
            Your answer
          </label>
          <input
            id="survey-guess"
            value={guess}
            onChange={(e) => {
              setGuess(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitGuess();
            }}
            maxLength={80}
            autoComplete="off"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-body"
            placeholder="Type the answer…"
          />
          <Button onClick={submitGuess} disabled={busy || guess.trim().length === 0}>
            Guess
          </Button>
        </Card>
      ) : null}

      {payload.isControlling && !payload.isCaptain ? (
        <Card className="flex flex-col gap-3 p-4">
          <p className="text-label text-text-muted">
            Only your captain types the answer. Send a hint:
          </p>
          <label htmlFor="survey-suggest" className="sr-only">
            Suggest an answer
          </label>
          <input
            id="survey-suggest"
            value={suggestion}
            onChange={(e) => {
              setSuggestion(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitSuggestion();
            }}
            maxLength={60}
            autoComplete="off"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-body"
            placeholder="Suggest an answer…"
          />
          <Button
            variant="secondary"
            onClick={submitSuggestion}
            disabled={busy || suggestion.trim().length === 0}
          >
            Send to captain
          </Button>
        </Card>
      ) : null}

      {payload.isCaptain && payload.suggestions.length > 0 ? (
        <Card className="p-4" aria-label="Suggestions from your team">
          <p className="text-label font-semibold">From your team</p>
          <ul className="mt-2 flex flex-col gap-1">
            {payload.suggestions.map((s, i) => (
              <li key={`${s.fromName}-${String(i)}`} className="text-body">
                {s.text}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {payload.revealedAnswers.length > 0 ? (
        <Card className="p-4">
          <p className="text-label font-semibold">Answers</p>
          <ol className="mt-2 flex flex-col gap-1">
            {payload.revealedAnswers.map((a) => (
              <li key={a.id} className="flex justify-between text-body">
                <span>{a.text}</span>
                <span className="tabular-nums">{a.points}</span>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      {notice ? (
        <p role="status" aria-live="polite" className="text-label text-text-muted">
          {notice}
        </p>
      ) : null}

      {game?.deadline ? (
        <CountdownBar remaining={remainingMs} total={Math.max(remainingMs, 1)} label="Time left" />
      ) : null}
    </div>
  );
}
