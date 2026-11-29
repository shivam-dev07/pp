import { afterAll, describe, expect, it } from 'vitest';

import { PgliteDb } from '../src/db/db.js';
import { startSession } from '../src/db/results.js';
import { asTenantId } from '../src/db/tenants.js';

/** Pins the foreign-key behaviour the recorder's error path depends on. */

const log = {
  level: 'silent',
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  fatal: () => undefined,
  trace: () => undefined,
  child: () => log,
} as never;

let db: PgliteDb | null = null;

afterAll(async () => {
  await db?.close();
});

describe('starting a session for a tenant that does not exist', () => {
  it('is rejected by the foreign key rather than stored', async () => {
    db ??= await (async () => {
      const created = new PgliteDb({ log });
      await created.migrate();
      return created;
    })();
    await expect(
      startSession(db, asTenantId('00000000-0000-0000-0000-000000000000'), {
        eventId: null,
        roomCode: 'GHOST',
        gameId: 'trivia',
        playerCount: 1,
        startedAt: new Date(),
      }),
    ).rejects.toThrow();
  });
});
