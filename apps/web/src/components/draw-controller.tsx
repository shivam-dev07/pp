import { Badge, Button, Card, CountdownBar, EmptyState } from '@party/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';
import { useRemaining } from '../state/use-remaining';

import { DrawControllerCanvas, type StrokeBatch } from './draw-controller-canvas';

/**
 * Draw & Guess — player controller (P7).
 *
 * The drawer gets the canvas and the tools; everyone else gets a guess box and the masked hint. Which
 * of those a player sees comes from the server's `isDrawer`, never from local guesswork — a client
 * that decided for itself could show the wrong surface after a reconnect.
 *
 * Two anti-abuse rules are enforced here as well as on the server, because a client that offers an
 * input it knows will be refused is worse than one that explains why the input is not there: the
 * drawer sees no guess box, and a solved guesser sees their own answer marked correct rather than an
 * input that silently fails.
 */

type DrawPhase = 'choosing' | 'drawing' | 'reveal' | 'score' | 'finished';

/** Eight inks and three brush sizes, per the spec. Values are token names, so theming is free. */
const PALETTE = [
  'var(--draw-ink-1)',
  'var(--draw-ink-2)',
  'var(--draw-ink-3)',
  'var(--draw-ink-4)',
  'var(--draw-ink-5)',
  'var(--draw-ink-6)',
  'var(--draw-ink-7)',
  'var(--draw-ink-8)',
] as const;

const SIZES = [
  { label: 'Thin', value: 3 },
  { label: 'Medium', value: 8 },
  { label: 'Thick', value: 20 },
] as const;

type PlayerPayload = {
  phase: DrawPhase;
  roundIndex: number;
  roundCount: number;
  isDrawer: boolean;
  drawerName: string | null;
  word: string | null;
  choices: { wordId: string; word: string }[] | null;
  hint: string | null;
  solved: boolean;
  solvedCount: number;
  guesserCount: number;
  score: number;
  feedback: 'close' | 'wrong' | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asPlayerPayload(value: unknown): PlayerPayload | null {
  // The runner flattens the module's `data` into the payload and merges `phase`/`paused` in
  // (`GameRunner.viewFor`), so the view is already flat here.
  const envelope = asRecord(value);
  if (!envelope || typeof envelope.phase !== 'string') return null;
  const p = envelope;
  const choices = Array.isArray(p.choices)
    ? p.choices.flatMap((item) => {
        const c = asRecord(item);
        if (!c || typeof c.wordId !== 'string' || typeof c.word !== 'string') return [];
        return [{ wordId: c.wordId, word: c.word }];
      })
    : null;
  const feedback = p.feedback === 'close' || p.feedback === 'wrong' ? p.feedback : null;
  return {
    phase: envelope.phase as DrawPhase,
    roundIndex: typeof p.roundIndex === 'number' ? p.roundIndex : 0,
    roundCount: typeof p.roundCount === 'number' ? p.roundCount : 1,
    isDrawer: p.isDrawer === true,
    drawerName: typeof p.drawerName === 'string' ? p.drawerName : null,
    word: typeof p.word === 'string' ? p.word : null,
    choices,
    hint: typeof p.hint === 'string' ? p.hint : null,
    solved: p.solved === true,
    solvedCount: typeof p.solvedCount === 'number' ? p.solvedCount : 0,
    guesserCount: typeof p.guesserCount === 'number' ? p.guesserCount : 0,
    score: typeof p.score === 'number' ? p.score : 0,
    feedback,
  };
}

export function DrawController() {
  const { sendGameIntent } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asPlayerPayload(game?.payload);

  const [ink, setInk] = useState<string>(PALETTE[0]);
  const [brush, setBrush] = useState<number>(SIZES[1].value);
  const [guess, setGuess] = useState('');
  const [busy, setBusy] = useState(false);
  const [clearSignal, setClearSignal] = useState(0);
  const [undoSignal, setUndoSignal] = useState(0);
  const remainingMs = useRemaining(game?.deadline ?? null);
  const lastStrokeId = useRef<string | null>(null);

  // Clear the guess box when the round turns over, so a stale answer is not resent by a stray tap.
  useEffect(() => {
    setGuess('');
  }, [payload?.roundIndex, payload?.phase]);

  const sendBatch = useCallback(
    (batch: StrokeBatch) => {
      if (!game) return;
      lastStrokeId.current = batch.strokeId;
      void sendGameIntent(game.gameId as never, {
        type: 'stroke',
        stroke: batch,
      }).catch(() => {
        // A refused batch (over a cap) already told the player once; retrying would only spam.
      });
    },
    [game, sendGameIntent],
  );

  const submitGuess = useCallback(() => {
    if (!game) return;
    const text = guess.trim();
    if (text.length === 0) return;
    setBusy(true);
    void sendGameIntent(game.gameId as never, { type: 'guess', text }).finally(() => {
      setBusy(false);
      setGuess('');
    });
  }, [game, guess, sendGameIntent]);

  const chooseWord = useCallback(
    (wordId: string) => {
      if (!game) return;
      setBusy(true);
      void sendGameIntent(game.gameId as never, { type: 'chooseWord', wordId }).finally(() => {
        setBusy(false);
      });
    },
    [game, sendGameIntent],
  );

  const undo = useCallback(() => {
    if (!game) return;
    setUndoSignal((n) => n + 1);
    void sendGameIntent(game.gameId as never, { type: 'undo' }).catch(() => undefined);
  }, [game, sendGameIntent]);

  const clear = useCallback(() => {
    if (!game) return;
    setClearSignal((n) => n + 1);
    void sendGameIntent(game.gameId as never, { type: 'clear' }).catch(() => undefined);
  }, [game, sendGameIntent]);

  const statusLine = useMemo(() => {
    if (!payload) return '';
    if (payload.phase === 'choosing') {
      return payload.isDrawer
        ? 'Pick a word to draw.'
        : `${payload.drawerName ?? 'Someone'} is picking a word…`;
    }
    if (payload.phase === 'drawing') {
      if (payload.isDrawer) return 'Draw it!';
      if (payload.solved) return 'You got it — wait for the others.';
      return `${payload.solvedCount} of ${payload.guesserCount} have guessed it.`;
    }
    if (payload.phase === 'reveal') return `The word was “${payload.word ?? '—'}”.`;
    return 'Round over.';
  }, [payload]);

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
        <h1 className="text-heading font-bold">Draw &amp; Guess</h1>
        <div className="flex items-center gap-2">
          <Badge tone="neutral">
            Round {payload.roundIndex + 1} / {payload.roundCount}
          </Badge>
          <Badge tone="accent">{payload.score}</Badge>
        </div>
      </header>

      <p className="text-label text-text-muted" role="status" aria-live="polite">
        {statusLine}
      </p>

      {payload.phase === 'choosing' && payload.isDrawer && payload.choices ? (
        <Card className="flex flex-col gap-3 p-4">
          <p className="text-body font-semibold">Choose a word</p>
          {payload.choices.map((choice) => (
            <Button
              key={choice.wordId}
              onClick={() => chooseWord(choice.wordId)}
              disabled={busy}
              size="lg"
            >
              {choice.word}
            </Button>
          ))}
        </Card>
      ) : null}

      {payload.phase === 'choosing' && !payload.isDrawer ? (
        <Card className="p-4">
          <p className="text-body text-text-muted">Waiting for the word…</p>
        </Card>
      ) : null}

      {payload.isDrawer && payload.phase === 'drawing' ? (
        <>
          <Card className="p-3 text-center">
            <p className="text-label text-text-muted">Draw this</p>
            <p className="text-heading font-bold" data-testid="draw-my-word">
              {payload.word ?? '—'}
            </p>
          </Card>

          <DrawControllerCanvas
            color={ink}
            size={brush}
            paper="var(--draw-paper)"
            onBatch={sendBatch}
            clearSignal={clearSignal}
            undoSignal={undoSignal}
            // The canvas only renders in the drawing phase, so it is never disabled there.
          />

          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Drawing tools"
          >
            {PALETTE.map((color, index) => (
              <button
                key={color}
                type="button"
                onClick={() => setInk(color)}
                aria-label={`Colour ${String(index + 1)}`}
                aria-pressed={ink === color}
                className={[
                  'h-11 w-11 rounded-full border-2',
                  ink === color ? 'border-text' : 'border-border',
                ].join(' ')}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {SIZES.map((size) => (
              <Button
                key={size.label}
                variant={brush === size.value ? 'primary' : 'secondary'}
                onClick={() => setBrush(size.value)}
                aria-pressed={brush === size.value}
              >
                {size.label}
              </Button>
            ))}
            <Button variant="secondary" onClick={undo}>
              Undo
            </Button>
            <Button variant="secondary" onClick={clear}>
              Clear
            </Button>
          </div>
        </>
      ) : null}

      {!payload.isDrawer && payload.phase === 'drawing' ? (
        <Card className="flex flex-col gap-3 p-4">
          <p className="text-heading font-mono font-bold tracking-widest" data-testid="draw-hint">
            {payload.hint ?? '—'}
          </p>
          <label htmlFor="draw-guess" className="text-label font-semibold">
            Your guess
          </label>
          <input
            id="draw-guess"
            value={guess}
            onChange={(e) => {
              setGuess(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitGuess();
            }}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={payload.solved}
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-body"
            placeholder={payload.solved ? 'Solved!' : 'Type your guess…'}
          />
          <Button
            onClick={submitGuess}
            disabled={busy || payload.solved || guess.trim().length === 0}
          >
            Guess
          </Button>
          {payload.feedback === 'close' ? (
            <p role="status" aria-live="polite" className="text-body font-semibold text-warning">
              So close!
            </p>
          ) : null}
          {payload.feedback === 'wrong' ? (
            <p role="status" aria-live="polite" className="text-label text-text-muted">
              Not quite.
            </p>
          ) : null}
        </Card>
      ) : null}

      {payload.phase === 'reveal' && !payload.isDrawer ? (
        <Card className="p-4">
          <p className="text-body">
            The word was <strong>{payload.word ?? '—'}</strong>.
          </p>
        </Card>
      ) : null}

      {game?.deadline ? (
        <CountdownBar remaining={remainingMs} total={Math.max(remainingMs, 1)} label="Time left" />
      ) : null}
    </div>
  );
}
