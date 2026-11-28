import type { Redis } from 'ioredis';

import { deserializeRoom, serializeRoom, type Room } from './room-manager.js';

/**
 * Room snapshot persistence (Section 3.6 / P1 task 5).
 *
 * Redis is the production store; when `REDIS_URL` is unset an in-memory store keeps the exact same
 * semantics so dev, tests and the chaos "Redis is down" path all work. Writes are best-effort:
 * a Redis outage must never stop a game.
 */

export interface SnapshotStore {
  readonly kind: 'redis' | 'memory';
  save(room: Room, ttlSeconds?: number): Promise<void>;
  loadAll(): Promise<Room[]>;
  remove(code: string): Promise<void>;
  healthy(): boolean;
  close(): Promise<void>;
}

const KEY_PREFIX = 'party:room:';

export class MemorySnapshotStore implements SnapshotStore {
  readonly kind = 'memory' as const;
  private readonly rooms = new Map<string, { raw: string; expiresAt: number }>();

  save(room: Room, ttlSeconds = 60 * 60 * 3): Promise<void> {
    this.rooms.set(room.code, {
      raw: serializeRoom(room),
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    return Promise.resolve();
  }

  loadAll(): Promise<Room[]> {
    const now = Date.now();
    const out: Room[] = [];
    for (const [code, entry] of this.rooms) {
      if (entry.expiresAt <= now) {
        this.rooms.delete(code);
        continue;
      }
      out.push(deserializeRoom(entry.raw));
    }
    return Promise.resolve(out);
  }

  remove(code: string): Promise<void> {
    this.rooms.delete(code);
    return Promise.resolve();
  }

  healthy(): boolean {
    return true;
  }

  close(): Promise<void> {
    this.rooms.clear();
    return Promise.resolve();
  }
}

export class RedisSnapshotStore implements SnapshotStore {
  readonly kind = 'redis' as const;
  private readonly redis: Redis;
  private ok = true;

  constructor(redis: Redis) {
    this.redis = redis;
    this.redis.on('error', () => {
      this.ok = false;
    });
    this.redis.on('ready', () => {
      this.ok = true;
    });
  }

  async save(room: Room, ttlSeconds = 60 * 60 * 3): Promise<void> {
    try {
      await this.redis.set(`${KEY_PREFIX}${room.code}`, serializeRoom(room), 'EX', ttlSeconds);
      this.ok = true;
    } catch {
      // Never throw into the game loop; the caller only logs.
      this.ok = false;
    }
  }

  async loadAll(): Promise<Room[]> {
    const out: Room[] = [];
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${KEY_PREFIX}*`, 'COUNT', 200);
        cursor = next;
        if (keys.length === 0) continue;
        const raws = await this.redis.mget(...keys);
        for (const raw of raws) {
          if (!raw) continue;
          try {
            out.push(deserializeRoom(raw));
          } catch {
            // Corrupt snapshot: skip it rather than failing boot.
          }
        }
      } while (cursor !== '0');
      this.ok = true;
    } catch {
      this.ok = false;
    }
    return out;
  }

  async remove(code: string): Promise<void> {
    try {
      await this.redis.del(`${KEY_PREFIX}${code}`);
    } catch {
      this.ok = false;
    }
  }

  healthy(): boolean {
    return this.ok;
  }

  async close(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}

/** Creates the store for the given URL; falls back to memory if Redis cannot be constructed. */
export function createSnapshotStore(opts: { redis?: Redis }): SnapshotStore {
  return opts.redis ? new RedisSnapshotStore(opts.redis) : new MemorySnapshotStore();
}
