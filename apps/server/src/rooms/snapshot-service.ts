import type { Logger } from '../config/logger.js';
import type { Metrics } from '../lib/metrics.js';
import type { RoomManager } from '../rooms/room-manager.js';
import type { SnapshotStore } from '../rooms/snapshot-store.js';

/**
 * Snapshot persistence policy (Section 3.6): flush at phase boundaries and periodically during
 * long phases. Deltas are batched — one write per room per flush, not per mutation.
 */
export class SnapshotService {
  private readonly manager: RoomManager;
  private readonly store: SnapshotStore;
  private readonly log: Logger;
  private readonly metrics: Metrics;
  private readonly ttlSeconds: number;
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(opts: {
    manager: RoomManager;
    store: SnapshotStore;
    log: Logger;
    metrics: Metrics;
    ttlSeconds: number;
  }) {
    this.manager = opts.manager;
    this.store = opts.store;
    this.log = opts.log;
    this.metrics = opts.metrics;
    this.ttlSeconds = opts.ttlSeconds;
  }

  /** Persists every dirty room. Safe to call concurrently: extra calls no-op. */
  async flushNow(): Promise<number> {
    if (this.flushing) return 0;
    this.flushing = true;
    const started = process.hrtime.bigint();
    let count = 0;
    try {
      const codes = [...this.manager.dirtyCodes(), ...this.manager.pendingDeletes()];
      // Clear only the codes we are about to write. A mutation that lands while the writes are
      // in flight must stay dirty for the next flush, otherwise its change is lost.
      this.manager.clearDirty(codes);
      this.manager.clearPendingDeletes();
      await Promise.all(
        codes.map(async (code) => {
          const room = this.manager.get(code);
          if (!room) {
            await this.store.remove(code);
            return;
          }
          await this.store.save(room, this.ttlSeconds);
          count += 1;
        }),
      );
      this.metrics.snapshotDuration.observe(
        { target: this.store.kind },
        Number(process.hrtime.bigint() - started) / 1e9,
      );
      this.metrics.redisHealthy.set(this.store.healthy() ? 1 : 0);
    } finally {
      this.flushing = false;
    }
    return count;
  }

  /** Stores a single room immediately (phase transitions call this). */
  async persist(roomCode: string): Promise<void> {
    const room = this.manager.get(roomCode);
    if (!room) return;
    const started = process.hrtime.bigint();
    await this.store.save(room, this.ttlSeconds);
    this.manager.clearDirty([room.code]);
    this.metrics.snapshotDuration.observe(
      { target: this.store.kind },
      Number(process.hrtime.bigint() - started) / 1e9,
    );
  }

  /** Restores rooms after a restart. Returns how many were revived. */
  async restore(): Promise<number> {
    const rooms = await this.store.loadAll();
    let restored = 0;
    for (const room of rooms) {
      if (room.status === 'ended') {
        await this.store.remove(room.code);
        continue;
      }
      this.manager.restore(room);
      restored += 1;
    }
    this.manager.clearDirty();
    this.log.info({ restored }, 'restored rooms from snapshot store');
    return restored;
  }

  start(intervalMs = 5000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.flushNow().catch((error: unknown) =>
        this.log.error({ err: error }, 'snapshot flush failed'),
      );
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
