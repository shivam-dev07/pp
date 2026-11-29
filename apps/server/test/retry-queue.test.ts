import { describe, expect, it, vi } from 'vitest';

import { createRetryQueue } from '../src/admin/retry-queue.js';

/** A logger that records nothing; the queue only needs the interface. */
function silentLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(),
  } as unknown as Parameters<typeof createRetryQueue>[0]['logger'];
}

describe('retry queue', () => {
  it('runs a successful write immediately and queues nothing', async () => {
    const queue = createRetryQueue({ logger: silentLogger() });
    const run = vi.fn().mockResolvedValue(undefined);
    await queue.attempt({ label: 'finish:x', run });
    expect(run).toHaveBeenCalledTimes(1);
    expect(queue.size()).toBe(0);
    queue.close();
  });

  it('queues a failed write instead of rejecting', async () => {
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    const run = vi.fn().mockRejectedValue(new Error('db down'));
    // Must resolve, never reject: the game is mid-play and cannot be disturbed by a database.
    await expect(queue.attempt({ label: 'finish:x', run })).resolves.toBeUndefined();
    expect(queue.size()).toBe(1);
    queue.close();
  });

  it('writes queued entries once the database comes back', async () => {
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    let healthy = false;
    const run = vi.fn().mockImplementation(async () => {
      if (!healthy) throw new Error('db down');
      return undefined;
    });

    await queue.attempt({ label: 'finish:a', run });
    expect(queue.size()).toBe(1);

    healthy = true;
    await queue.drain();
    expect(queue.size()).toBe(0);
    expect(run).toHaveBeenCalledTimes(2);
    queue.close();
  });

  it('preserves order across multiple queued writes', async () => {
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    const order: string[] = [];
    let healthy = false;
    const make = (label: string) => ({
      label,
      run: async () => {
        if (!healthy) throw new Error('db down');
        order.push(label);
      },
    });

    await queue.attempt(make('first'));
    await queue.attempt(make('second'));
    await queue.attempt(make('third'));
    expect(queue.size()).toBe(3);

    healthy = true;
    await queue.drain();
    expect(order).toEqual(['first', 'second', 'third']);
    queue.close();
  });

  it('stops draining at the first failure and keeps the rest queued', async () => {
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    // The database stays down until the test says otherwise, so the first drain really is a failure.
    let healthy = false;
    const attempted: string[] = [];
    const make = (label: string) => ({
      label,
      run: async () => {
        attempted.push(label);
        if (!healthy) throw new Error('db down');
      },
    });

    await queue.attempt(make('a'));
    await queue.attempt(make('b'));
    attempted.length = 0;

    await queue.drain();
    // Only 'a' was attempted; the drain stopped rather than skipping past it to 'b'.
    expect(attempted).toEqual(['a']);
    expect(queue.size()).toBe(2);

    healthy = true;
    await queue.drain();
    expect(queue.size()).toBe(0);
    queue.close();
  });

  it('drops the oldest entry and reports it when the queue is full', async () => {
    const onDrop = vi.fn();
    const queue = createRetryQueue({
      logger: silentLogger(),
      maxEntries: 2,
      baseDelayMs: 10_000,
      onDrop,
    });
    const failing = () => ({ label: 'x', run: async () => Promise.reject(new Error('down')) });

    await queue.attempt(failing());
    await queue.attempt({ label: 'y', run: async () => Promise.reject(new Error('down')) });
    await queue.attempt({ label: 'z', run: async () => Promise.reject(new Error('down')) });

    expect(queue.size()).toBe(2);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop.mock.calls[0]?.[0]).toMatchObject({ label: 'x' });
    queue.close();
  });

  it('reports how many writes were abandoned on close', async () => {
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    const failing = () => ({ label: 'x', run: async () => Promise.reject(new Error('down')) });
    await queue.attempt(failing());
    await queue.attempt(failing());
    expect(queue.close()).toBe(2);
    expect(queue.size()).toBe(0);
  });

  it('stops retrying after close', async () => {
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 5 });
    const run = vi.fn().mockRejectedValue(new Error('down'));
    await queue.attempt({ label: 'x', run });
    queue.close();
    await new Promise((resolve) => {
      setTimeout(resolve, 40);
    });
    // Only the original attempt ran; the timer was cancelled.
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not run two drains concurrently', async () => {
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    let concurrent = 0;
    let peak = 0;
    let healthy = false;
    const run = async (): Promise<void> => {
      concurrent += 1;
      peak = Math.max(peak, concurrent);
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      concurrent -= 1;
      if (!healthy) throw new Error('down');
    };

    await queue.attempt({ label: 'a', run });
    healthy = true;
    // Two drains fired at once must not double-write.
    await Promise.all([queue.drain(), queue.drain()]);
    expect(peak).toBe(1);
    expect(queue.size()).toBe(0);
    queue.close();
  });
});
