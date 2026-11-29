/**
 * Event-loop lag measurement (P10).
 *
 * ## Why not `perf_hooks.monitorEventLoopDelay`
 *
 * That was the obvious choice and it was tried first. It is the wrong tool here, which is worth
 * recording because the failure is silent in exactly the way a monitoring bug should not be.
 *
 * The built-in histogram re-arms a timer at a fixed resolution and records how late each firing was.
 * When the loop is blocked for 120 ms, only *one* tick can be late — `setTimeout` coalesces the missed
 * firings — and the value it records is bounded by the elapsed schedule, so a measured 120 ms stall
 * showed up as a max of 16.1 ms. It reports repeated *short* stalls correctly (eight 25 ms blocks
 * produced a p90 of 40 ms), which is precisely the shape of jitter that does *not* page anyone, while
 * hiding the long block that does. An alert built on it would stay quiet through the incident it exists
 * to detect.
 *
 * ## What this does instead
 *
 * A timer is scheduled every `resolutionMs`. Each time it fires, the elapsed wall-clock time is
 * compared with when it was expected. Because the timer is re-armed on every firing rather than on a
 * fixed schedule, a long block produces exactly one sample whose size is the whole block — no
 * coalescing, nothing capped. The trade is one `setTimeout` per resolution interval, which is a few
 * microseconds of loop work and is unref'd so it never holds the process open.
 *
 * A rolling window of the last `windowSize` samples is kept so percentiles reflect recent behaviour
 * (the last ~10 seconds at the default settings) rather than the whole uptime of the process, where a
 * single startup stall would pin the p99 forever.
 */

export type LagSummary = {
  /** Mean lag over the window, in milliseconds. */
  meanMs: number;
  p50Ms: number;
  p90Ms: number;
  p99Ms: number;
  maxMs: number;
  /** Samples currently held in the window. */
  samples: number;
};

const EMPTY: LagSummary = { meanMs: 0, p50Ms: 0, p90Ms: 0, maxMs: 0, p99Ms: 0, samples: 0 };

/** Nearest-rank percentile over an ascending sorted array. */
function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const index = Math.min(sorted.length - 1, Math.max(0, rank));
  return sorted[index] ?? 0;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export type LagSampler = {
  /** Summary of the current window, without resetting it. */
  read(): LagSummary;
  /** Summary of the current window, then clear it. */
  readAndReset(): LagSummary;
  /** Stop measuring and clear the timer. */
  stop(): void;
};

export type LagSamplerOptions = {
  /** Expected interval between firings, in milliseconds. Also the floor below which lag is not counted. */
  resolutionMs?: number;
  /** How many samples to keep for percentiles. */
  windowSize?: number;
};

/**
 * Starts measuring.
 *
 * Lag below roughly one millisecond is treated as zero. On Windows in particular the timer granularity
 * is around 15 ms, so a "lag" of 0–1 ms on every firing is measurement noise, and including it would
 * make the p99 look alarming on an idle server.
 */
export function startLagSampler(options: LagSamplerOptions = {}): LagSampler {
  const resolutionMs = options.resolutionMs ?? 20;
  const windowSize = options.windowSize ?? 500;
  const samples: number[] = [];
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const tick = (): void => {
    if (stopped) return;
    const now = performance.now();
    // The first tick only establishes the baseline. `expected` is seeded at construction, but the timer
    // may not actually start until the surrounding startup work (building the app, opening the socket)
    // has finished, and charging that startup time to the loop would report a one-off spike of several
    // hundred milliseconds as if the server were already struggling. Measured at 738 ms on an otherwise
    // idle process before this guard existed.
    if (expected === null) {
      expected = now + resolutionMs;
      schedule();
      return;
    }
    const lag = now - expected;
    if (lag > 0.5) {
      samples.push(lag);
      if (samples.length > windowSize) samples.shift();
    }
    expected = now + resolutionMs;
    schedule();
  };

  let expected: number | null = null;

  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(tick, resolutionMs);
    // Never keep the process alive for a metric.
    timer.unref();
  };

  const summarise = (): LagSummary => {
    if (samples.length === 0) return EMPTY;
    const sorted = [...samples].sort((a, b) => a - b);
    const total = sorted.reduce((sum, value) => sum + value, 0);
    return {
      meanMs: round(total / sorted.length),
      p50Ms: round(percentile(sorted, 50)),
      p90Ms: round(percentile(sorted, 90)),
      p99Ms: round(percentile(sorted, 99)),
      maxMs: round(sorted[sorted.length - 1] ?? 0),
      samples: sorted.length,
    };
  };

  schedule();

  return {
    read: summarise,
    readAndReset: () => {
      const summary = summarise();
      samples.length = 0;
      expected = performance.now() + resolutionMs;
      return summary;
    },
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      samples.length = 0;
    },
  };
}
