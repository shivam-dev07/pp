import { DRAW_LIMITS, isNearEmptyCanvas, type DrawStrokeIntent } from '@party/game-engine/draw';

/**
 * Stroke history for Draw & Guess (P7, D-058).
 *
 * Strokes are high-volume: at 20 Hz a busy drawer sends ~1200 points a minute per guesser-facing
 * socket. Putting that in the game state would make every snapshot, every delta patch and every
 * reconnect carry the entire drawing. So the module owns *rules* (points, phases, caps) while this
 * store owns *pixels* — an append-only log that the host and late joiners replay.
 *
 * Trade-off, made explicit: drawing latency beats perfect history. The log is capped by the same
 * limits the module enforces, so it cannot grow without bound, and `clear`/`undo` are applied as
 * tombstones rather than by rewriting the array. A capped log can therefore lose the oldest strokes
 * on a pathological round; the module refuses strokes beyond the cap for that reason.
 */

/** One recorded stroke after completion. Partial strokes are held separately until they finish. */
export type StoredStroke = {
  strokeId: string;
  color: string;
  size: number;
  points: [number, number][];
};

/**
 * An operation in the replay log.
 *
 * `undo` and `clear` are tombstones rather than array surgery: they arrive from the drawer's client,
 * and the host must be able to replay the same sequence even if it connected halfway through. The
 * log is the truth; the reconstructed canvas is a fold over it.
 *
 * Live `stroke` ops carry **only the points of that batch** and are meant to be appended to the
 * stroke with the same id; the entries stored in the log carry the full accumulated path, so a
 * replay from scratch needs no tuning. `appendStrokePoints()` is the single fold for both.
 */
export type StrokeOp =
  | { op: 'stroke'; stroke: StoredStroke; partial?: boolean }
  | { op: 'undo'; strokeId: string }
  | { op: 'clear' };

const MAX_OPS = DRAW_LIMITS.maxStrokes * 2;

/**
 * The stroke log for one round.
 *
 * `append` accumulates a stroke's batches into a single entry so the host renders one path per stroke
 * instead of one per 50 ms batch.
 */
export class StrokeLog {
  private ops: StrokeOp[] = [];
  private partial = new Map<string, StoredStroke>();
  private pointTotal = 0;

  /** Applies a streamed batch from the drawer and returns the op to broadcast, if any. */
  append(batch: DrawStrokeIntent): { op: StrokeOp | null; accepted: boolean; reason?: string } {
    const existing = this.partial.get(batch.strokeId);
    if (!existing && this.ops.length >= MAX_OPS) {
      return { op: null, accepted: false, reason: 'STROKE_LIMIT' };
    }
    if (this.pointTotal + batch.points.length > DRAW_LIMITS.maxPoints) {
      return { op: null, accepted: false, reason: 'POINT_LIMIT' };
    }

    const target: StoredStroke = existing ?? {
      strokeId: batch.strokeId,
      color: batch.color,
      size: batch.size,
      points: [],
    };
    // Coordinates are clamped, not rejected: a stray pixel outside the canvas is a client bug, and
    // dropping the whole batch would visibly break a line the drawer can see on their own screen.
    for (const [x, y] of batch.points) {
      target.points.push([clamp01(x), clamp01(y)]);
    }
    this.pointTotal += batch.points.length;

    if (batch.done === false) {
      this.partial.set(batch.strokeId, target);
      // Broadcast the in-progress stroke too, so the host can draw while the drawer draws rather than
      // showing the shape only when the finger lifts.
      //
      // What travels is **only this batch's points**, and the host appends them to the stroke it is
      // already holding (the same fold `visibleStrokes` performs). Sending the whole path each time
      // would repeat every earlier point and make the host's fold grow quadratically over a stroke —
      // which is exactly what the bandwidth budget forbids.
      return {
        op: {
          op: 'stroke',
          stroke: { ...target, points: batch.points.map(([x, y]) => [clamp01(x), clamp01(y)]) },
          partial: true,
        },
        accepted: true,
      };
    }

    this.partial.delete(batch.strokeId);
    // The op carries only this batch's points, like the partial ones. The replay log keeps the
    // accumulated stroke, because a *new* host replaying from scratch must rebuild the whole path.
    const op: StrokeOp = {
      op: 'stroke',
      stroke: { ...target, points: batch.points.map(([x, y]) => [clamp01(x), clamp01(y)]) },
    };
    this.ops.push({
      op: 'stroke',
      stroke: { ...target, points: target.points.map(([x, y]): [number, number] => [x, y]) },
    });
    return { op, accepted: true };
  }

  /** Records that the drawer undid their last stroke. */
  undo(lastStrokeId: string | null): StrokeOp | null {
    if (!lastStrokeId) return null;
    this.partial.delete(lastStrokeId);
    const op: StrokeOp = { op: 'undo', strokeId: lastStrokeId };
    this.ops.push(op);
    return op;
  }

  /** Records a canvas clear. */
  clear(): StrokeOp {
    this.partial.clear();
    const op: StrokeOp = { op: 'clear' };
    this.ops.push(op);
    return op;
  }

  /** Every op in order, for a reconnecting host or a late joiner. */
  history(): StrokeOp[] {
    return this.ops.slice();
  }

  /** The strokes currently visible, i.e. the history with its tombstones folded in. */
  visibleStrokes(): StoredStroke[] {
    return appendStrokePoints(this.ops);
  }

  get pointCount(): number {
    return this.pointTotal;
  }

  /** The id of the most recent visible stroke, or null when the canvas is empty. Used by `undo`. */
  lastStrokeId(): string | null {
    return this.visibleStrokes().at(-1)?.strokeId ?? null;
  }

  get opCount(): number {
    return this.ops.length;
  }

  /** True when nothing meaningful was drawn, matching the module's empty-canvas rule. */
  isEmpty(): boolean {
    return isNearEmptyCanvas(this.visibleStrokes());
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}

/**
 * Folds ops into the strokes that are currently visible.
 *
 * A `stroke` op appends its points to the stroke with the same id (or starts it), so live batch
 * deltas and full-path log entries both replay correctly through the same function. `Client and host
 * must agree on this fold exactly` — it is what makes the pixel-compare test meaningful rather than
 * a comparison of two renderers.
 */
export function appendStrokePoints(ops: readonly StrokeOp[]): StoredStroke[] {
  let visible: StoredStroke[] = [];
  for (const op of ops) {
    if (op.op === 'stroke') {
      const existing = visible.find((s) => s.strokeId === op.stroke.strokeId);
      if (existing) existing.points.push(...op.stroke.points);
      else visible.push({ ...op.stroke, points: [...op.stroke.points] });
    } else if (op.op === 'undo') {
      visible = visible.filter((s) => s.strokeId !== op.strokeId);
    } else {
      visible = [];
    }
  }
  return visible;
}
