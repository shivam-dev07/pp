/**
 * Token-bucket rate limiting for sockets and IPs (Section 3.7). Bounded maps prevent an attacker
 * from growing memory by opening many sockets or spoofing many IPs.
 */

export interface BucketOptions {
  /** Sustained rate per second. */
  ratePerSecond: number;
  /** Maximum burst (defaults to the sustained rate). */
  burst?: number;
  /** Max tracked keys before the oldest-idle bucket is evicted. */
  maxKeys?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

export class TokenBucket {
  private tokens: number;
  private last: number;
  private readonly rate: number;
  private readonly capacity: number;
  private readonly clock: () => number;

  constructor(opts: BucketOptions) {
    this.rate = opts.ratePerSecond;
    this.capacity = Math.max(1, opts.burst ?? Math.ceil(opts.ratePerSecond));
    this.tokens = this.capacity;
    this.clock = opts.now ?? Date.now;
    this.last = this.clock();
  }

  /** Consumes one token if available. `retryAfterMs` tells the client how long to wait. */
  tryTake(count = 1): { ok: true } | { ok: false; retryAfterMs: number } {
    const now = this.clock();
    const elapsed = Math.max(0, now - this.last) / 1000;
    this.last = now;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.rate);
    if (this.tokens >= count) {
      this.tokens -= count;
      return { ok: true };
    }
    return { ok: false, retryAfterMs: Math.ceil(((count - this.tokens) / this.rate) * 1000) };
  }
}

export class RateLimiter {
  private readonly buckets = new Map<string, TokenBucket>();
  private readonly opts: BucketOptions;
  private readonly maxKeys: number;

  constructor(opts: BucketOptions) {
    this.opts = opts;
    this.maxKeys = opts.maxKeys ?? 10_000;
  }

  /** Returns the bucket for `key`, creating it on first use and evicting the oldest when full. */
  bucket(key: string): TokenBucket {
    let bucket = this.buckets.get(key);
    if (bucket) {
      // Refresh insertion order so eviction is LRU-ish.
      this.buckets.delete(key);
      this.buckets.set(key, bucket);
      return bucket;
    }
    if (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next();
      if (!oldest.done) this.buckets.delete(oldest.value);
    }
    bucket = new TokenBucket(this.opts);
    this.buckets.set(key, bucket);
    return bucket;
  }

  take(key: string): { ok: true } | { ok: false; retryAfterMs: number } {
    return this.bucket(key).tryTake();
  }

  get size(): number {
    return this.buckets.size;
  }
}
