/**
 * Canvas line rendering shared by the drawer's phone and the host's projector (P7).
 *
 * Two things matter here and both are about *not* looking wrong on a big screen:
 *  1. **Smoothing.** Joining raw 20 Hz pointer samples with straight lines produces visible corners.
 *     Quadratic curves through the midpoints give a continuous line without inventing detail.
 *  2. **One implementation.** The drawer and the host must produce the same picture from the same
 *     points, otherwise the pixel-compare acceptance test would be comparing two renderers rather
 *     than verifying that the recording is faithful. Sharing this module makes the comparison
 *     meaningful.
 */

/** A stroke in logical coordinates (0..1 on both axes). */
export type RenderStroke = {
  strokeId: string;
  color: string;
  size: number;
  points: [number, number][];
};

/** The logical canvas is 4:3, so a point (1,1) is the far corner, not a square. */
export const CANVAS_ASPECT = 4 / 3;

/** Brush sizes are in *host* pixels at a 1200-wide canvas, scaled to whatever is being drawn on. */
const REFERENCE_WIDTH = 1200;

export function sizeToPixels(size: number, width: number): number {
  return Math.max(0.5, (size / REFERENCE_WIDTH) * width);
}

/**
 * Maps a logical point to canvas pixels.
 *
 * `y` needs no correction: the logical space is 0..1 on both axes and the canvas is drawn at 4:3, so
 * the frustum is already the logical square.
 */
export function toPixels(
  point: readonly [number, number],
  width: number,
  height: number,
): [number, number] {
  return [point[0] * width, point[1] * height];
}

/**
 * Draws one stroke with quadratic smoothing.
 *
 * A single point is drawn as a dot (a tap should leave a mark — that is what a pen does), and two
 * points as a straight segment, because a curve through two points is just a line and the midpoint
 * construction would shorten it.
 */
export function drawStroke(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  stroke: RenderStroke,
  width: number,
  height: number,
): void {
  const { points } = stroke;
  if (points.length === 0) return;

  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = sizeToPixels(stroke.size, width);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const first = points[0];
  if (!first) return;
  const [fx, fy] = toPixels(first, width, height);

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(fx, fy, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(fx, fy);

  if (points.length === 2) {
    const second = points[1];
    if (!second) return;
    const [sx, sy] = toPixels(second, width, height);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    return;
  }

  // Quadratic through each midpoint, using the sample itself as the control point.
  for (let i = 1; i < points.length - 1; i++) {
    const current = points[i];
    const next = points[i + 1];
    if (!current || !next) continue;
    const [cx, cy] = toPixels(current, width, height);
    const [nx, ny] = toPixels(next, width, height);
    const mx = (cx + nx) / 2;
    const my = (cy + ny) / 2;
    ctx.quadraticCurveTo(cx, cy, mx, my);
  }
  // Finish on the final sample so the line reaches the finger rather than stopping half a step short.
  const last = points[points.length - 1];
  if (last) {
    const [lx, ly] = toPixels(last, width, height);
    ctx.lineTo(lx, ly);
  }
  ctx.stroke();
}

/** Paints the paper and every stroke. Used by the host board and by the offline renderer. */
export function renderStrokes(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  strokes: readonly RenderStroke[],
  width: number,
  height: number,
  paper: string,
): void {
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);
  for (const stroke of strokes) drawStroke(ctx, stroke, width, height);
}
