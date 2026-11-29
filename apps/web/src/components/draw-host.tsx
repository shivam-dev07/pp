import type { FacilitatorCommand } from '@party/protocol';
import { Badge, Button, Card, CountdownBar, EmptyState, type RenderStroke } from '@party/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';
import { useRemaining } from '../state/use-remaining';

import { DrawHostCanvas, foldsOps, type CanvasOp } from './draw-host-canvas';

/**
 * Draw & Guess — host board (P7).
 *
 * The projector sees the drawing, the masked hint, who is drawing and how many people have solved it.
 * Whoever solved it is shown *after* the round ends, never during it: on a big screen, a name appearing
 * mid-round is the spoiler the spec forbids.
 *
 * Strokes are given to this component twice: a replayable history (rebuilt on reconnect from the
 * server's own log) and the live batches that arrive on the `stroke` channel.
 */

type DrawPhase = 'choosing' | 'drawing' | 'reveal' | 'score' | 'finished';

type HostPayload = {
  phase: DrawPhase;
  roundIndex: number;
  roundCount: number;
  drawerName: string | null;
  word: string | null;
  hint: string | null;
  solvedCount: number;
  guesserCount: number;
  solvedNames: string[];
  leaderboardVisible: boolean;
  mirrorStrokesToControllers: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asHostPayload(value: unknown): HostPayload | null {
  // The runner flattens the module's `data` into the payload and merges `phase`/`paused` into it
  // (`GameRunner.viewFor`), so the view is already flat here.
  const envelope = asRecord(value);
  if (!envelope || typeof envelope.phase !== 'string') return null;
  const p = envelope;
  return {
    phase: envelope.phase as DrawPhase,
    roundIndex: typeof p.roundIndex === 'number' ? p.roundIndex : 0,
    roundCount: typeof p.roundCount === 'number' ? p.roundCount : 1,
    drawerName: typeof p.drawerName === 'string' ? p.drawerName : null,
    word: typeof p.word === 'string' ? p.word : null,
    hint: typeof p.hint === 'string' ? p.hint : null,
    solvedCount: typeof p.solvedCount === 'number' ? p.solvedCount : 0,
    guesserCount: typeof p.guesserCount === 'number' ? p.guesserCount : 0,
    solvedNames: Array.isArray(p.solvedNames)
      ? p.solvedNames.filter((n): n is string => typeof n === 'string')
      : [],
    leaderboardVisible: p.leaderboardVisible === true,
    mirrorStrokesToControllers: p.mirrorStrokesToControllers === true,
  };
}

/** Narrows an inbound stroke op; anything malformed is dropped rather than thrown at the renderer. */
function asCanvasOp(value: unknown): CanvasOp | null {
  const op = asRecord(value);
  if (!op) return null;
  if (op.op === 'clear') return { op: 'clear' };
  if (op.op === 'undo' && typeof op.strokeId === 'string') {
    return { op: 'undo', strokeId: op.strokeId };
  }
  if (op.op === 'stroke') {
    const stroke = asRecord(op.stroke);
    if (!stroke || typeof stroke.strokeId !== 'string') return null;
    const points = Array.isArray(stroke.points)
      ? stroke.points.flatMap((pair) =>
          Array.isArray(pair) && typeof pair[0] === 'number' && typeof pair[1] === 'number'
            ? [[pair[0], pair[1]] as [number, number]]
            : [],
        )
      : [];
    return {
      op: 'stroke',
      stroke: {
        strokeId: stroke.strokeId,
        // A stroke with no colour is drawn in the first ink rather than dropped: the shape matters more
        // than the shade, and a missing colour is a client bug, not a reason to lose a line.
        color: typeof stroke.color === 'string' ? stroke.color : 'var(--draw-ink-1)',
        size: typeof stroke.size === 'number' ? stroke.size : 6,
        points,
      },
    };
  }
  return null;
}

const PHASE_LABEL: Record<DrawPhase, string> = {
  choosing: 'Picking a word',
  drawing: 'Drawing',
  reveal: 'The word was',
  score: 'Round score',
  finished: 'Final score',
};

export function DrawHost() {
  const { sendFacilitator, onStroke } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asHostPayload(game?.payload);

  const [ops, setOps] = useState<CanvasOp[]>([]);
  const [busy, setBusy] = useState(false);
  const remainingMs = useRemaining(game?.deadline ?? null);

  const roundIndex = payload?.roundIndex ?? 0;

  // A new round starts a new canvas. The history is re-requested implicitly: the server's log is
  // cleared on round start and every op after it arrives on the stroke channel.
  useEffect(() => {
    setOps([]);
  }, [roundIndex]);

  useEffect(() => {
    return onStroke((raw) => {
      const op = asCanvasOp(raw);
      if (op) setOps((prev) => [...prev, op]);
    });
  }, [onStroke]);

  const strokes: RenderStroke[] = useMemo(() => foldsOps(ops), [ops]);

  const command = useCallback(
    (cmd: FacilitatorCommand) => {
      setBusy(true);
      void sendFacilitator(cmd).finally(() => {
        setBusy(false);
      });
    },
    [sendFacilitator],
  );

  const controls = useMemo(() => {
    switch (payload?.phase) {
      case 'drawing':
        return [{ label: 'End the round', onClick: () => command({ cmd: 'skip' }) }];
      case 'reveal':
        return [{ label: 'Show the score', onClick: () => command({ cmd: 'skip' }) }];
      case 'score':
        return [
          {
            label: roundIndex + 1 < payload.roundCount ? 'Next round' : 'Finish',
            onClick: () => command({ cmd: 'skip' }),
          },
        ];
      default:
        return [];
    }
  }, [payload?.phase, payload?.roundCount, roundIndex, command]);

  if (!payload) {
    return (
      <EmptyState
        title="Waiting for the board"
        description="The drawing will appear as soon as the server sends the first snapshot."
      />
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-5 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-title font-bold">Draw &amp; Guess</h1>
          <Badge tone="neutral">
            Round {roundIndex + 1} / {payload.roundCount}
          </Badge>
          {payload.drawerName ? <Badge tone="accent">{payload.drawerName} is drawing</Badge> : null}
        </div>
        <p className="text-label text-text-muted" role="status" aria-live="polite">
          {PHASE_LABEL[payload.phase]}
        </p>
      </header>

      {payload.phase === 'reveal' || payload.phase === 'score' || payload.phase === 'finished' ? (
        <Card className="p-4 text-center">
          <p className="text-label text-text-muted">The word was</p>
          <p className="text-title font-bold" data-testid="draw-word">
            {payload.word ?? '—'}
          </p>
        </Card>
      ) : (
        <Card className="p-4 text-center">
          <p className="text-title font-mono font-bold tracking-widest" data-testid="draw-hint">
            {payload.hint ?? '—'}
          </p>
        </Card>
      )}

      <DrawHostCanvas
        ops={ops}
        live={null}
        paper="var(--draw-paper)"
        label={strokes.length > 0 ? 'The drawing' : 'The canvas is empty'}
      />

      <div className="flex items-center justify-between gap-4">
        <p className="text-label text-text-muted" role="status" aria-live="polite">
          {payload.solvedCount} of {payload.guesserCount} have guessed it
        </p>
        {payload.solvedNames.length > 0 && payload.phase !== 'drawing' ? (
          <p className="text-label text-text-muted">Solved by {payload.solvedNames.join(', ')}</p>
        ) : null}
      </div>

      {game?.deadline ? (
        <CountdownBar remaining={remainingMs} total={Math.max(remainingMs, 1)} label="Time left" />
      ) : null}

      {controls.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          {controls.map((control) => (
            <Button key={control.label} onClick={control.onClick} disabled={busy} size="lg">
              {control.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
