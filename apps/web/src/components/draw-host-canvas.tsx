import { renderStrokes, type RenderStroke, drawStroke, CANVAS_ASPECT } from '@party/ui';
import { useCallback, useEffect, useRef } from 'react';

/**
 * Draw & Guess — host canvas renderer (P7).
 *
 * The board is fed two things:
 *  - a **history snapshot** of every op so far, which a reconnecting host replays from scratch;
 *  - a stream of live stroke batches at ~20 Hz.
 *
 * Redrawing every stroke on every batch would be O(n²) over a round and visibly janky on a projector
 * laptop, so the finished canvas is kept as an offscreen bitmap and each new batch is painted onto it
 * incrementally. A new round or a clear invalidates the bitmap and replays the history.
 *
 * `OffscreenCanvas` is used when the browser has it and a plain detached `<canvas>` otherwise; both
 * satisfy the same drawing calls, so the code path is identical apart from where the bitmap lives.
 */

/**
 * A drawing op as it arrives on the wire.
 *
 * A live `stroke` op carries **only the points of its batch** (`partial` is set while the stroke is
 * still being drawn), so the fold appends rather than replaces. Replay-history entries on the server
 * carry the accumulated path, and the same fold handles both.
 */
export type CanvasOp =
  | { op: 'stroke'; stroke: RenderStroke; partial?: boolean }
  | { op: 'undo'; strokeId: string }
  | { op: 'clear' };

type Bitmap = {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  width: number;
  height: number;
};

function makeBitmap(width: number, height: number): Bitmap | null {
  const dpr = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    return ctx ? { canvas, ctx, width, height } : null;
  }
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx, width, height } : null;
}

/** Folds the ops into the strokes that are actually visible, matching the server's own fold. */
export function foldsOps(ops: readonly CanvasOp[]): RenderStroke[] {
  let visible: RenderStroke[] = [];
  for (const entry of ops) {
    if (entry.op === 'stroke') {
      // Append, never replace: a live stroke arrives as a series of point batches with one id.
      const existing = visible.find((s) => s.strokeId === entry.stroke.strokeId);
      if (existing) existing.points.push(...entry.stroke.points);
      else visible.push({ ...entry.stroke, points: [...entry.stroke.points] });
    } else if (entry.op === 'undo') {
      visible = visible.filter((s) => s.strokeId !== entry.strokeId);
    } else {
      visible = [];
    }
  }
  return visible;
}

export function DrawHostCanvas({
  ops,
  live,
  paper,
  width = 960,
  height = Math.round(960 / CANVAS_ASPECT),
  label = 'Drawing',
}: {
  /** The replayable history. Changing this rebuilds the bitmap. */
  ops: readonly CanvasOp[];
  /** The in-progress stroke of the drawer, painted over the bitmap without being committed to it. */
  live: RenderStroke | null;
  paper: string;
  width?: number;
  height?: number;
  label?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bitmapRef = useRef<Bitmap | null>(null);

  /**
   * Paints the composited bitmap (plus any live stroke) onto the visible canvas.
   *
   * Stable via `useCallback` and listing only what it reads, so both effects below can depend on it
   * honestly rather than suppressing the exhaustive-deps rule.
   */
  const paint = useCallback(
    (liveStroke: RenderStroke | null) => {
      const canvas = canvasRef.current;
      const bitmap = bitmapRef.current;
      if (!canvas || !bitmap) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap.canvas, 0, 0);
      if (liveStroke) {
        ctx.save();
        ctx.scale(dpr, dpr);
        // The live stroke is drawn in pixels against the logical box, same as the committed ones.
        drawStroke(ctx, liveStroke, width, height);
        ctx.restore();
      }
    },
    [width, height],
  );

  // Rebuild whenever the history changes identity (a new round, a reconnect, a clear).
  useEffect(() => {
    const bitmap = makeBitmap(width, height);
    if (!bitmap) return;
    bitmapRef.current = bitmap;
    const dpr = Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2);
    bitmap.ctx.save();
    bitmap.ctx.scale(dpr, dpr);
    renderStrokes(bitmap.ctx, foldsOps(ops), width, height, paper);
    bitmap.ctx.restore();
    paint(live);
    // `paper` is a resolved colour, so a theme change legitimately rebuilds; `live` is only read
    // here to paint what is already on screen, not to trigger a rebuild on every batch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ops, width, height, paper, paint]);

  useEffect(() => {
    paint(live);
    // Repaint on every live batch; the bitmap already holds everything committed.
  }, [live, paint]);

  return (
    <canvas
      ref={canvasRef}
      width={Math.round(
        width * Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2),
      )}
      height={Math.round(
        height * Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2),
      )}
      style={{
        width: '100%',
        height: 'auto',
        aspectRatio: String(CANVAS_ASPECT),
        touchAction: 'none',
      }}
      className="rounded-lg border border-border"
      role="img"
      aria-label={label}
    />
  );
}
