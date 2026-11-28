/**
 * RTT estimation (Section 3.5). Per socket we keep an EWMA of round-trip time; the effective
 * answer time for speed games is `serverReceiveTs - rtt/2`, clamped by the game module.
 */

const ALPHA = 0.2;
/** A single outlier sample cannot move the estimate by more than this factor. */
const OUTLIER_FACTOR = 4;

export interface RttState {
  /** Smoothed RTT in milliseconds; `null` until the first sample. */
  ewmaMs: number | null;
  samples: number;
  lastSampleMs: number | null;
}

export function createRttState(): RttState {
  return { ewmaMs: null, samples: 0, lastSampleMs: null };
}

/**
 * Folds a new RTT sample into the estimate. Returns the new state (pure).
 * Samples below zero (clock skew) are clamped to 0; absurd spikes are clamped so one bad sample
 * cannot unfairly penalise a player's speed score.
 */
export function foldRtt(state: RttState, sampleMs: number): RttState {
  const sample = Math.max(0, sampleMs);
  if (state.ewmaMs === null) {
    return { ewmaMs: sample, samples: 1, lastSampleMs: sample };
  }
  const cap = Math.max(state.ewmaMs * OUTLIER_FACTOR, 50);
  const bounded = Math.min(sample, cap);
  return {
    ewmaMs: state.ewmaMs + ALPHA * (bounded - state.ewmaMs),
    samples: state.samples + 1,
    lastSampleMs: sample,
  };
}

/** Half-RTT compensation used when scoring speed answers. */
export function rttHalfMs(state: RttState): number {
  return (state.ewmaMs ?? 0) / 2;
}

/** Effective receive time = server receive time minus one-way latency, never before `floor`. */
export function effectiveTs(serverTs: number, state: RttState, floor = 0): number {
  return Math.max(floor, Math.round(serverTs - rttHalfMs(state)));
}
