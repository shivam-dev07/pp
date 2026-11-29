import { describe, expect, it } from 'vitest';

import { StrokeLog } from '../src/games/draw/stroke-log.js';

/**
 * Stroke history tests (P7, D-058).
 *
 * The log is what makes a reconnecting host reconstruct the drawing exactly, so these tests care
 * about the *fold* — the difference between the ops recorded and the strokes actually visible.
 */

const batch = (
  strokeId: string,
  points: [number, number][],
  done = true,
): {
  strokeId: string;
  color: string;
  size: number;
  points: [number, number][];
  done: boolean;
} => ({ strokeId, color: '#111827', size: 6, points, done });

describe('append', () => {
  it('records a completed stroke', () => {
    const log = new StrokeLog();
    const result = log.append(
      batch('s1', [
        [0.1, 0.1],
        [0.2, 0.2],
      ]),
    );
    expect(result.accepted).toBe(true);
    expect(log.visibleStrokes().length).toBe(1);
    expect(log.pointCount).toBe(2);
  });

  it('accumulates batches of one stroke into a single path', () => {
    const log = new StrokeLog();
    log.append(batch('s1', [[0, 0]], false));
    log.append(batch('s1', [[0.1, 0.1]], false));
    log.append(batch('s1', [[0.2, 0.2]], true));
    // One stroke in the log, but all three points — the host renders one path, not three.
    expect(log.visibleStrokes().length).toBe(1);
    expect(log.visibleStrokes()[0]?.points).toEqual([
      [0, 0],
      [0.1, 0.1],
      [0.2, 0.2],
    ]);
  });

  it('emits a delta for a partial batch so the host can draw live', () => {
    const log = new StrokeLog();
    const first = log.append(
      batch(
        's1',
        [
          [0, 0],
          [0.05, 0.05],
        ],
        false,
      ),
    );
    expect(first.op).not.toBeNull();
    // A partial batch must not be replayed in full each time, only its own points.
    expect((first.op as { stroke: { points: unknown[] } }).stroke.points.length).toBe(2);
    // Nothing is in the replay log until the stroke finishes.
    expect(log.history().length).toBe(0);
  });

  it('clamps coordinates outside the canvas instead of dropping the batch', () => {
    const log = new StrokeLog();
    log.append(batch('s1', [[-0.5, 1.5]]));
    expect(log.visibleStrokes()[0]?.points).toEqual([[0, 1]]);
  });

  it('treats non-finite coordinates as the origin rather than poisoning the canvas', () => {
    const log = new StrokeLog();
    log.append(batch('s1', [[Number.NaN, Number.POSITIVE_INFINITY]]));
    expect(log.visibleStrokes()[0]?.points).toEqual([[0, 0]]);
  });

  it('refuses points beyond the round budget', () => {
    const log = new StrokeLog();
    // 40_000 is the budget; one 200-point batch at a time up to it.
    let accepted = 0;
    for (let i = 0; i < 300; i++) {
      const points = Array.from({ length: 200 }, () => [0.5, 0.5] as [number, number]);
      const r = log.append(batch(`s${String(i)}`, points));
      if (!r.accepted) break;
      accepted++;
    }
    expect(accepted).toBe(200);
    const last = log.append(batch('overflow', [[0, 0]]));
    expect(last.accepted).toBe(false);
    expect(last.reason).toBe('POINT_LIMIT');
  });
});

describe('undo', () => {
  it('removes the last visible stroke', () => {
    const log = new StrokeLog();
    log.append(
      batch('s1', [
        [0, 0],
        [1, 1],
      ]),
    );
    log.append(
      batch('s2', [
        [0, 1],
        [1, 0],
      ]),
    );
    log.undo(log.lastStrokeId());
    expect(log.visibleStrokes().map((s) => s.strokeId)).toEqual(['s1']);
  });

  it('undoes in order across several undos', () => {
    const log = new StrokeLog();
    for (const id of ['s1', 's2', 's3'])
      log.append(
        batch(id, [
          [0, 0],
          [1, 1],
        ]),
      );
    log.undo(log.lastStrokeId());
    log.undo(log.lastStrokeId());
    expect(log.visibleStrokes().map((s) => s.strokeId)).toEqual(['s1']);
  });

  it('does nothing when there is nothing to undo', () => {
    const log = new StrokeLog();
    expect(log.undo(null)).toBeNull();
    expect(log.visibleStrokes()).toEqual([]);
  });

  it('keeps a tombstone in the history, so a replay reproduces the same canvas', () => {
    const log = new StrokeLog();
    log.append(
      batch('s1', [
        [0, 0],
        [1, 1],
      ]),
    );
    log.undo('s1');
    // The replay needs to know the stroke existed and was undone, not just that it is absent.
    expect(log.history().map((op) => op.op)).toEqual(['stroke', 'undo']);
  });
});

describe('clear', () => {
  it('empties the canvas but keeps the history', () => {
    const log = new StrokeLog();
    log.append(
      batch('s1', [
        [0, 0],
        [1, 1],
      ]),
    );
    log.clear();
    expect(log.visibleStrokes()).toEqual([]);
    expect(log.history().length).toBe(2);
  });

  it('starts a fresh canvas after a clear', () => {
    const log = new StrokeLog();
    log.append(
      batch('s1', [
        [0, 0],
        [1, 1],
      ]),
    );
    log.clear();
    log.append(
      batch('s2', [
        [0.5, 0.5],
        [0.6, 0.6],
      ]),
    );
    expect(log.visibleStrokes().map((s) => s.strokeId)).toEqual(['s2']);
  });
});

describe('reconstruction', () => {
  it('replays to the same canvas as the live fold', () => {
    const log = new StrokeLog();
    log.append(
      batch('a', [
        [0, 0],
        [0.1, 0.1],
      ]),
    );
    log.append(
      batch('b', [
        [0.2, 0.2],
        [0.3, 0.3],
      ]),
    );
    log.undo('b');
    log.append(
      batch('c', [
        [0.4, 0.4],
        [0.5, 0.5],
      ]),
    );
    log.clear();
    log.append(
      batch('d', [
        [0.6, 0.6],
        [0.7, 0.7],
      ]),
    );

    // A host that connected at the start and one that replays the history must agree exactly.
    const fromHistory = new StrokeLog();
    for (const op of log.history()) {
      if (op.op === 'stroke') {
        fromHistory.append({
          strokeId: op.stroke.strokeId,
          color: op.stroke.color,
          size: op.stroke.size,
          points: op.stroke.points,
          done: true,
        });
      } else if (op.op === 'clear') {
        fromHistory.clear();
      } else {
        fromHistory.undo(op.strokeId);
      }
    }
    expect(fromHistory.visibleStrokes()).toEqual(log.visibleStrokes());
  });

  it('is empty until something is drawn', () => {
    expect(new StrokeLog().isEmpty()).toBe(true);
  });

  it('is not empty once a real stroke exists', () => {
    const log = new StrokeLog();
    log.append(
      batch('s1', [
        [0, 0],
        [1, 1],
      ]),
    );
    expect(log.isEmpty()).toBe(false);
  });

  it('is empty again after a clear', () => {
    const log = new StrokeLog();
    log.append(
      batch('s1', [
        [0, 0],
        [1, 1],
      ]),
    );
    log.clear();
    expect(log.isEmpty()).toBe(true);
  });
});
