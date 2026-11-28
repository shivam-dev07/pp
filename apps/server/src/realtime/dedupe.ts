/**
 * Bounded idempotency store (Section 0 rule 4). Each room holds the last N `opId`s per seat; a
 * repeated intent is answered with the original ack instead of being applied twice.
 */

export interface DedupeEntry<T = unknown> {
  opId: string;
  /** Ack returned to the client for the first application of this opId. */
  result: T;
  at: number;
}

export class DedupeStore<T = unknown> {
  private readonly capacity: number;
  /** seat id -> insertion-ordered map of opId -> entry (Map preserves insertion order). */
  private readonly bySeat = new Map<string, Map<string, DedupeEntry<T>>>();

  constructor(capacity = 256) {
    this.capacity = Math.max(1, capacity);
  }

  get(opId: string, seat: string): DedupeEntry<T> | undefined {
    return this.bySeat.get(seat)?.get(opId);
  }

  /** Records the result of applying `opId`; evicts the oldest entry once capacity is exceeded. */
  record(opId: string, seat: string, result: T, now = Date.now()): void {
    let seatMap = this.bySeat.get(seat);
    if (!seatMap) {
      seatMap = new Map();
      this.bySeat.set(seat, seatMap);
    }
    seatMap.set(opId, { opId, result, at: now });
    while (seatMap.size > this.capacity) {
      const oldest = seatMap.keys().next();
      if (oldest.done) break;
      seatMap.delete(oldest.value);
    }
  }

  /** Drops all history for a seat (on leave/kick). */
  forget(seat: string): void {
    this.bySeat.delete(seat);
  }

  size(): number {
    let total = 0;
    for (const seatMap of this.bySeat.values()) total += seatMap.size;
    return total;
  }
}
