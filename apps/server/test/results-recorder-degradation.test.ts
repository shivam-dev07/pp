import { describe, expect, it, vi } from 'vitest';

import { createResultsRecorder } from '../src/admin/results-recorder.js';
import { createRetryQueue } from '../src/admin/retry-queue.js';
import type { Db } from '../src/db/db.js';
import type { TenantId } from '../src/db/tenants.js';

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

/**
 * A database that can be switched between working and failing. Only `finishSession` matters here, and
 * it is reached through `query`/`exec`, so a fake at that level is closer to the real failure (a
 * connection refusing) than a stubbed module would be.
 */
function flakyDb(): Db & { setHealthy: (healthy: boolean) => void; finishCalls: () => number } {
  let healthy = true;
  let finishCalls = 0;
  const reject = (): never => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
  };
  const db = {
    setHealthy: (value: boolean) => {
      healthy = value;
    },
    finishCalls: () => finishCalls,
    // `Db.query` returns rows directly, not a `{ rows }` envelope. The locked session is what the
    // first statement asks for, so the fake answers with an unfinished row for any id.
    query: async () => {
      if (!healthy) reject();
      return [{ id: '11111111-1111-1111-1111-111111111111', finished_at: null }];
    },
    exec: async () => {
      if (!healthy) reject();
    },
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      // Health is checked before counting, so `finishCalls` counts transactions that actually began —
      // a call rejected at connect time never reaches the database at all.
      if (!healthy) reject();
      finishCalls += 1;
      return fn({ query: db.query, exec: db.exec });
    },
  };
  return db as unknown as Db & {
    setHealthy: (healthy: boolean) => void;
    finishCalls: () => number;
  };
}

const TENANT = 'tenant-1' as TenantId;

describe('results recorder under database failure', () => {
  it('does not reject a game just because the database is down', async () => {
    const db = flakyDb();
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    db.setHealthy(false);

    const recorder = createResultsRecorder(db, {
      room: { tenantId: TENANT, eventId: null, roomCode: 'ABCD' },
      retryQueue: queue,
    });

    await expect(
      recorder.finished({
        sessionId: '11111111-1111-1111-1111-111111111111',
        finishedAt: Date.now(),
        standings: [
          { playerId: 'p1', name: 'Ada', score: 100, team: null, rank: 1 },
          { playerId: 'p2', name: 'Grace', score: 50, team: null, rank: 2 },
        ],
      }),
    ).resolves.toBeUndefined();

    expect(queue.size()).toBe(1);
    queue.close();
  });

  it('writes the result once the database recovers', async () => {
    const db = flakyDb();
    const queue = createRetryQueue({ logger: silentLogger(), baseDelayMs: 10_000 });
    db.setHealthy(false);

    const recorder = createResultsRecorder(db, {
      room: { tenantId: TENANT, eventId: null, roomCode: 'ABCD' },
      retryQueue: queue,
    });

    await recorder.finished({
      sessionId: '11111111-1111-1111-1111-111111111111',
      finishedAt: Date.now(),
      standings: [{ playerId: 'p1', name: 'Ada', score: 100, team: null, rank: 1 }],
    });
    expect(db.finishCalls()).toBe(0);

    db.setHealthy(true);
    await queue.drain();

    expect(db.finishCalls()).toBe(1);
    expect(queue.size()).toBe(0);
    queue.close();
  });

  it('still rejects when there is no retry queue, so the caller sees the failure', async () => {
    const db = flakyDb();
    db.setHealthy(false);
    const recorder = createResultsRecorder(db, {
      room: { tenantId: TENANT, eventId: null, roomCode: 'ABCD' },
    });

    await expect(
      recorder.finished({
        sessionId: '11111111-1111-1111-1111-111111111111',
        finishedAt: Date.now(),
        standings: [],
      }),
    ).rejects.toThrow(/ECONNREFUSED/u);
  });
});
