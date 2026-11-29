import { CANVAS_ASPECT, drawStroke, renderStrokes, type RenderStroke } from '@party/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Draw & Guess — the drawer's canvas (P7).
 *
 * The rules that matter here, and why:
 *
 *  - **`touch-action: none`** on the surface. Without it the browser scrolls the page or zooms while
 *    the finger is down, and the first line anyone draws is a page drag.
 *  - **Pointer Events, not touch events.** One code path for finger, mouse and stylus, which is what
 *    lets the same component be tested with a mouse on a laptop and a finger on a phone.
 *  - **Palm rejection.** A pointer that arrives while another is already drawing is ignored unless it
 *    is a pen: resting a palm on the glass mid-stroke must not teleport the line. A deliberate second
 *    *pen* would need real pressure data, which this does not attempt.
 *  - **Batching at ~50 ms.** The spec fixes the streaming interval. Sending every pointermove would
 *    be ~120 messages a second per drawer and would blow the bandwidth target on its own.
 *  - **Normalized coordinates.** Every point is divided by the box, so the host draws the same shape
 *    whatever size the phone screen is.
 */

export type StrokeBatch = {
  strokeId: string;
  color: string;
  size: number;
  points: [number, number][];
  done: boolean;
};

const BATCH_MS = 50;

/** A new stroke id per stroke; the server groups batches by it. */
function nextStrokeId(): string {
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function DrawControllerCanvas({
  color,
  size,
  paper,
  onBatch,
  onStrokeComplete,
  disabled,
  clearSignal,
  undoSignal,
}: {
  color: string;
  size: number;
  paper: string;
  /** Sends a batch. Called at most every `BATCH_MS` while drawing, plus once on pointer-up. */
  onBatch: (batch: StrokeBatch) => void;
  /** Called with a stroke id once the stroke finishes, so undo knows what to remove. */
  onStrokeComplete?: (strokeId: string) => void;
  disabled?: boolean;
  /** Increments when the drawer taps Clear. */
  clearSignal?: number;
  /** Increments when the drawer taps Undo. */
  undoSignal?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** Committed strokes, kept so undo and the local preview agree with the server. */
  const [strokes, setStrokes] = useState<RenderStroke[]>([]);
  const [livePoints, setLivePoints] = useState<[number, number][]>([]);

  const activeRef = useRef<{
    pointerId: number;
    strokeId: string;
    /** Points not yet sent. */
    pending: [number, number][];
    /** Every point of this stroke so far, so the finished stroke can be kept locally in full. */
    all: [number, number][];
  } | null>(null);
  const flushTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const boxSize = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return {
      width: rect?.width ?? 1,
      height: rect?.height ?? 1,
      left: rect?.left ?? 0,
      top: rect?.top ?? 0,
    };
  }, []);

  /** Sends whatever points are queued, closing the stroke when `done`. */
  const flush = useCallback(
    (done: boolean) => {
      const active = activeRef.current;
      if (!active) return;
      if (active.pending.length === 0 && !done) return;
      const points = active.pending;
      active.pending = [];
      onBatch({ strokeId: active.strokeId, color, size, points, done });
      if (done) {
        // Keep the whole stroke, not just the last batch: the local canvas repaints from this list,
        // and undo needs something with real points to remove.
        setStrokes((prev) => [
          ...prev,
          { strokeId: active.strokeId, color, size, points: active.all },
        ]);
        onStrokeComplete?.(active.strokeId);
      }
    },
    [color, size, onBatch, onStrokeComplete],
  );

  // A steady timer rather than a debounce: a debounce would keep postponing while the drawer's
  // finger keeps moving, which is exactly when the host most needs to see the line.
  useEffect(() => {
    flushTimer.current = setInterval(() => {
      flush(false);
    }, BATCH_MS);
    return () => {
      if (flushTimer.current) clearInterval(flushTimer.current);
      flushTimer.current = null;
    };
  }, [flush]);

  const pointFrom = useCallback(
    (event: PointerEvent): [number, number] => {
      const box = boxSize();
      const x = (event.clientX - box.left) / Math.max(box.width, 1);
      const y = (event.clientY - box.top) / Math.max(box.height, 1);
      return [Math.min(Math.max(x, 0), 1), Math.min(Math.max(y, 0), 1)];
    },
    [boxSize],
  );

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (disabled) return;
      // Palm rejection: a second finger while drawing is a palm, not a decision.
      if (activeRef.current && event.pointerType !== 'pen') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.setPointerCapture(event.pointerId);
      const point = pointFrom(event.nativeEvent);
      activeRef.current = {
        pointerId: event.pointerId,
        strokeId: nextStrokeId(),
        pending: [point],
        all: [point],
      };
      setLivePoints([point]);
    },
    [disabled, pointFrom],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const active = activeRef.current;
      if (active?.pointerId !== event.pointerId) return;
      const point = pointFrom(event.nativeEvent);
      active.pending.push(point);
      active.all.push(point);
      setLivePoints((prev) => [...prev, point]);
    },
    [pointFrom],
  );

  const endStroke = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const active = activeRef.current;
      if (active?.pointerId !== event.pointerId) return;
      flush(true);
      activeRef.current = null;
      setLivePoints([]);
      canvasRef.current?.releasePointerCapture(event.pointerId);
    },
    [flush],
  );

  // Undo removes the last stroke locally as well, so the drawer sees it disappear on their own screen
  // rather than a frame later when the host acknowledges.
  useEffect(() => {
    if (!undoSignal) return;
    setStrokes((prev) => prev.slice(0, -1));
  }, [undoSignal]);

  useEffect(() => {
    if (!clearSignal) return;
    setStrokes([]);
    setLivePoints([]);
  }, [clearSignal]);

  // Repaint whenever the committed strokes or the live one change.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderStrokes(ctx, strokes, width, height, paper);
    if (livePoints.length > 0 && activeRef.current) {
      drawStroke(
        ctx,
        { strokeId: activeRef.current.strokeId, color, size, points: livePoints },
        width,
        height,
      );
    }
  }, [strokes, livePoints, paper, color, size]);

  return (
    <canvas
      ref={canvasRef}
      width={960}
      height={Math.round(960 / CANVAS_ASPECT)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endStroke}
      onPointerCancel={endStroke}
      onPointerLeave={endStroke}
      // `touch-action: none` is what stops the page scrolling under the finger (P7 spec).
      style={{ touchAction: 'none', width: '100%', aspectRatio: String(CANVAS_ASPECT) }}
      className="rounded-lg border border-border bg-[var(--draw-paper)]"
      role="img"
      aria-label="Your drawing canvas"
      aria-disabled={disabled === true}
    />
  );
}
