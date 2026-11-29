import type { Logger } from '../config/logger.js';

/**
 * A durable-enough retry queue for result writes (P10, graceful degradation).
 *
 * ## The requirement
 *
 * "If Postgres is down, games still run; results are queued and written when it returns." That is the
 * whole design: a write failure must never reach the player, and the data must not simply vanish.
 *
 * ## What this is, honestly
 *
 * The queue is **in memory**. If the process dies while Postgres is down, queued results are lost. A
 * disk-backed queue is the complete answer and is not what this is; what this buys is that a Transient
 * database outage — a failover, a restart, a network blip — costs nothing, which is the overwhelmingly
 * common case. The limit is documented here and in RUNBOOK rather than implied.
 *
 * ## Ordering and idempotence
 *
 * Entries drain oldest-first, and `finishSession` is already idempotent (D-083), so a retry after a
 * write that actually succeeded but reported failure cannot double a leaderboard. A session `start`
 * that fails is *not* queued: a result without its session row would violate a foreign key, and a
 * missing session is recoverable by the operator, whereas a half-written result is worse than none.
 *
 * ## Backpressure
 *
 * The queue is capped. If Postgres is down for long enough to overflow it, the oldest entries are
 * dropped and the loss is counted and logged — an outage that loses *some* results and says so is
 * better than one that exhausts memory and takes the game server down with it.
 */

export type QueuedWrite = {
  /** Human-readable description for logs, e.g. `finish:TRIVIA_BLITZ:room ABCD`. */
  label: string;
  run: () => Promise<void>;
};

export type RetryQueueOptions = {
  logger: Logger;
  /** How many writes to hold while the database is unavailable. */
  maxEntries?: number;
  /** Base delay before the first retry; doubles per attempt up to `maxDelayMs`. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Called when an entry is finally dropped rather than retried forever. */
  onDrop?: (entry: QueuedWrite) => void;
};

export type RetryQueue = {
  /** Runs `write.run()` now; on failure, queues it for retry and resolves. Never rejects. */
  attempt(write: QueuedWrite): Promise<void>;
  /** Drains the queue immediately (used by tests and by shutdown). */
  drain(): Promise<void>;
  /** Number of writes waiting. */
  size(): number;
  /** Stops the retry timer and reports how many writes were abandoned. */
  close(): number;
};

export function createRetryQueue(options: RetryQueueOptions): RetryQueue {
  const maxEntries = options.maxEntries ?? 1_000;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 30_000;

  const queue: QueuedWrite[] = [];
  let attemptCount = 0;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let draining = false;

  const scheduleRetry = (): void => {
    if (closed || timer || queue.length === 0) return;
    const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(attemptCount, 10));
    timer = setTimeout(() => {
      timer = undefined;
      attemptCount += 1;
      void drain();
    }, delay);
    timer.unref();
  };

  const enqueue = (write: QueuedWrite): void => {
    if (queue.length >= maxEntries) {
      const dropped = queue.shift();
      options.logger.error(
        { label: dropped?.label, queued: queue.length },
        'result retry queue full; dropping oldest write',
      );
      if (dropped) options.onDrop?.(dropped);
    }
    queue.push(write);
    options.logger.warn(
      { label: write.label, queued: queue.length },
      'queued result write for retry',
    );
    scheduleRetry();
  };

  const drain = async (): Promise<void> => {
    if (draining || closed) return;
    draining = true;
    try {
      while (queue.length > 0) {
        const write = queue[0];
        if (!write) break;
        try {
          await write.run();
          queue.shift();
          attemptCount = 0;
          options.logger.info(
            { label: write.label, remaining: queue.length },
            'retried result write',
          );
        } catch (error) {
          // Still down. Leave it at the head, keep its position, and try again later.
          options.logger.warn(
            { err: error, label: write.label },
            'result retry failed; will retry',
          );
          scheduleRetry();
          return;
        }
      }
    } finally {
      draining = false;
    }
  };

  return {
    size: () => queue.length,

    attempt: async (write) => {
      try {
        await write.run();
      } catch (error) {
        options.logger.warn({ err: error, label: write.label }, 'result write failed; queueing');
        enqueue(write);
      }
    },

    drain,

    close: () => {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      const abandoned = queue.length;
      queue.length = 0;
      return abandoned;
    },
  };
}
