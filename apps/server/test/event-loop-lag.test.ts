import { describe, expect, it } from 'vitest';

import { startLagSampler } from '../src/lib/event-loop-lag.js';

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Blocks the event loop for `ms` at a time, `times` times, `gapMs` apart. */
async function blockLoop(ms: number, times = 1, gapMs = 0): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      // spin: this is the stall being measured
    }
    if (gapMs > 0 && i < times - 1) await sleep(gapMs);
  }
}

describe('event loop lag sampler', () => {
  it('reports low lag on an idle loop', async () => {
    const sampler = startLagSampler({ resolutionMs: 10 });
    try {
      await sleep(200);
      const summary = sampler.read();
      /*
       * A perfectly idle loop can legitimately produce zero samples: lag below the 0.5 ms noise floor
       * is dropped on purpose (see the sampler's docblock). On a fast CI runner every timer firing
       * lands within that floor, so requiring samples here made this test fail on an idle machine.
       * The invariant that matters is that an idle loop never reports a high lag.
       */
      expect(summary.p99Ms).toBeLessThan(50);
      expect(summary.maxMs).toBeLessThan(50);
    } finally {
      sampler.stop();
    }
  });

  /**
   * The reason this module exists. `perf_hooks.monitorEventLoopDelay` reported 16.1 ms for exactly this
   * block and was replaced because of it; a sampler that cannot see a 120 ms stall would leave the
   * acceptance criterion ("p99 < 100 ms") meaningless.
   */
  it('detects a single long stall, not just repeated short ones', async () => {
    const sampler = startLagSampler({ resolutionMs: 10 });
    try {
      await sleep(80);
      sampler.readAndReset();

      await blockLoop(120);
      await sleep(80);

      const summary = sampler.read();
      expect(summary.maxMs).toBeGreaterThan(100);
      expect(summary.p99Ms).toBeGreaterThan(50);
    } finally {
      sampler.stop();
    }
  });

  it('detects repeated short stalls', async () => {
    const sampler = startLagSampler({ resolutionMs: 10 });
    try {
      await sleep(80);
      sampler.readAndReset();

      await blockLoop(30, 6, 30);
      await sleep(60);

      const summary = sampler.read();
      expect(summary.maxMs).toBeGreaterThan(20);
      expect(summary.samples).toBeGreaterThan(3);
    } finally {
      sampler.stop();
    }
  });

  it('keeps the window bounded', async () => {
    const sampler = startLagSampler({ resolutionMs: 5, windowSize: 8 });
    try {
      await sleep(300);
      const summary = sampler.read();
      expect(summary.samples).toBeLessThanOrEqual(8);
    } finally {
      sampler.stop();
    }
  });

  it('returns a quiet window after a reset', async () => {
    const sampler = startLagSampler({ resolutionMs: 10 });
    try {
      await sleep(60);
      await blockLoop(120);
      await sleep(60);
      const during = sampler.readAndReset();
      expect(during.maxMs).toBeGreaterThan(100);

      await sleep(150);
      const after = sampler.read();
      expect(after.p99Ms).toBeLessThan(during.p99Ms);
    } finally {
      sampler.stop();
    }
  });

  it('returns an empty summary before any sample lands', () => {
    const sampler = startLagSampler({ resolutionMs: 500 });
    try {
      expect(sampler.read()).toEqual({
        meanMs: 0,
        p50Ms: 0,
        p90Ms: 0,
        p99Ms: 0,
        maxMs: 0,
        samples: 0,
      });
    } finally {
      sampler.stop();
    }
  });

  it('stops cleanly and stays stopped', async () => {
    const sampler = startLagSampler({ resolutionMs: 5 });
    await sleep(50);
    sampler.stop();
    const frozen = sampler.read();
    await sleep(80);
    // No timer should still be feeding samples after stop.
    expect(sampler.read()).toEqual(frozen);
    // Stopping twice is harmless.
    expect(() => {
      sampler.stop();
    }).not.toThrow();
  });

  it('does not keep the process alive once stopped', async () => {
    const before = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const sampler = startLagSampler({ resolutionMs: 1000 });
    sampler.stop();
    const after = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    expect(after).toBeLessThanOrEqual(before);
  });
});
