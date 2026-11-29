import { afterAll, describe, expect, it } from 'vitest';

import { pgCode, isUniqueViolation, PgliteDb } from '../src/db/db.js';
import { SCHEMA_VERSION } from '../src/db/schema.js';

/**
 * Schema and migration tests (P9).
 *
 * These run against a real PostgreSQL (PGlite), so a passing test means the SQL actually works:
 * the constraints, cascades and defaults are Postgres's, not an imitation's.
 */

const log = {
  ...console,
  ...({} as Record<string, never>),
  level: 'silent',
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  fatal: () => undefined,
  trace: () => undefined,
  child: () => log,
} as never;

let shared: PgliteDb | null = null;

/**
 * One migrated database per test *file*.
 *
 * PGlite's boot is ~3 s of WebAssembly initialisation, so booting per test would dominate the suite.
 * Sharing is safe because every test below works on rows it created itself and filters by a tenant it
 * inserted; the tests that need a pristine schema (`migrations`, `closed database`) build their own.
 */
async function fresh(): Promise<PgliteDb> {
  shared ??= await (async () => {
    const db = new PgliteDb({ log });
    await db.migrate();
    return db;
  })();
  return shared;
}

describe('migrations', () => {
  it('applies every migration on a fresh database', async () => {
    const db = new PgliteDb({ log });
    const result = await db.migrate();
    expect(result.applied.length).toBeGreaterThanOrEqual(3);
    expect(result.version).toBe(SCHEMA_VERSION);
    await db.close();
  });

  it('is idempotent across runs', async () => {
    const db = new PgliteDb({ log });
    const first = await db.migrate();
    const second = await db.migrate();
    // Same instance: the second run must find everything applied and do nothing.
    expect(second.applied).toHaveLength(0);
    expect(await db.currentVersion()).toBe(first.version);
    await db.close();
  });

  it('reports version 0 before any migration', async () => {
    const db = new PgliteDb({ log });
    expect(await db.currentVersion()).toBe(0);
    await db.close();
  });
});

describe('constraints the data layer relies on', () => {
  it('generates uuids in Postgres', async () => {
    const db = await fresh();
    const rows = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('acme', 'Acme') returning id",
    );
    expect(rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it('rejects a duplicate tenant slug globally', async () => {
    const db = await fresh();
    await db.query("insert into tenants (slug, name) values ('dupe', 'Dupe')");
    await expect(
      db.query("insert into tenants (slug, name) values ('dupe', 'Other Dupe')"),
    ).rejects.toSatisfy(isUniqueViolation);
  });

  it('allows the same event slug in different tenants but not within one', async () => {
    const db = await fresh();
    const [a] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('a1', 'A1') returning id",
    );
    const [b] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('b', 'B') returning id",
    );
    const insert = (tenantId: string) =>
      db.query(
        `insert into events (tenant_id, slug, title, scheduled_at)
         values ($1, 'q3', 'Q3', now())`,
        [tenantId],
      );
    await insert(a!.id);
    await insert(b!.id);
    await expect(insert(a!.id)).rejects.toSatisfy(isUniqueViolation);
  });

  it('rejects an unknown role', async () => {
    const db = await fresh();
    const [t] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('a2', 'A2') returning id",
    );
    await expect(
      db.query(
        `insert into users (tenant_id, email, email_normalized, password_hash, display_name, role)
         values ($1, 'a@b.c', 'a@b.c', 'hash', 'A', 'superuser')`,
        [t!.id],
      ),
    ).rejects.toSatisfy((e: unknown) => pgCode(e) === '23514');
  });

  it('treats one email as one user within a tenant', async () => {
    const db = await fresh();
    const [t] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('a3', 'A3') returning id",
    );
    const insert = (normalized: string) =>
      db.query(
        `insert into users (tenant_id, email, email_normalized, password_hash, display_name, role)
         values ($1, $2, $2, 'hash', 'A', 'owner')`,
        [t!.id, normalized],
      );
    await insert('alice@acme.com');
    await expect(insert('alice@acme.com')).rejects.toSatisfy(isUniqueViolation);
  });

  it('cascades a tenant delete through users, events and results', async () => {
    const db = await fresh();
    const [t] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('a4', 'A4') returning id",
    );
    const [e] = await db.query<{ id: string }>(
      `insert into events (tenant_id, slug, title, scheduled_at) values ($1, 'q3', 'Q3', now())
       returning id`,
      [t!.id],
    );
    const [s] = await db.query<{ id: string }>(
      `insert into game_sessions (tenant_id, event_id, room_code, game_id, started_at)
       values ($1, $2, 'ABCD', 'trivia', now()) returning id`,
      [t!.id, e!.id],
    );
    await db.query(
      `insert into game_results (tenant_id, session_id, player_id, display_name, score, rank)
       values ($1, $2, 'p1', 'Ada', 10, 1)`,
      [t!.id, s!.id],
    );
    await db.query('delete from tenants where id = $1', [t!.id]);
    const results = await db.query<{ n: number }>('select count(*)::int as n from game_results');
    expect(results[0]?.n).toBe(0);
  });

  it('keeps audit rows when the tenant they describe is deleted', async () => {
    const db = await fresh();
    const [t] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('a5', 'A5') returning id",
    );
    await db.query("insert into audit_log (tenant_id, action) values ($1, 'tenant.deleted')", [
      t!.id,
    ]);
    // No foreign key on purpose: an audit trail that cascades away is not a trail.
    await db.query('delete from tenants where id = $1', [t!.id]);
    const rows = await db.query<{ n: number }>('select count(*)::int as n from audit_log');
    expect(rows[0]?.n).toBe(1);
  });

  it('refuses a second result for the same player in one session', async () => {
    const db = await fresh();
    const [t] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('a6', 'A6') returning id",
    );
    const [s] = await db.query<{ id: string }>(
      `insert into game_sessions (tenant_id, room_code, game_id, started_at)
       values ($1, 'ABCD', 'trivia', now()) returning id`,
      [t!.id],
    );
    const insert = () =>
      db.query(
        `insert into game_results (tenant_id, session_id, player_id, display_name, score, rank)
         values ($1, $2, 'p1', 'Ada', 10, 1)`,
        [t!.id, s!.id],
      );
    await insert();
    // This is what makes persisting a finished game idempotent.
    await expect(insert()).rejects.toSatisfy(isUniqueViolation);
  });

  it('keeps pack item positions unique within a pack', async () => {
    const db = await fresh();
    const [t] = await db.query<{ id: string }>(
      "insert into tenants (slug, name) values ('a7', 'A7') returning id",
    );
    const [p] = await db.query<{ id: string }>(
      `insert into content_packs (tenant_id, game_id, slug, name) values ($1, 'trivia', 'p', 'P')
       returning id`,
      [t!.id],
    );
    const insert = () =>
      db.query(
        `insert into content_pack_items (tenant_id, pack_id, position, item)
         values ($1, $2, 0, '{}'::jsonb)`,
        [t!.id, p!.id],
      );
    await insert();
    await expect(insert()).rejects.toSatisfy(isUniqueViolation);
  });
});

describe('transactions', () => {
  it('rolls back when the callback throws', async () => {
    const db = await fresh();
    await expect(
      db.transaction(async (tx) => {
        await tx.query("insert into tenants (slug, name) values ('gone', 'Gone')");
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const rows = await db.query<{ n: number }>(
      "select count(*)::int as n from tenants where slug = 'gone'",
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('commits when the callback returns', async () => {
    const db = await fresh();
    await db.transaction(async (tx) => {
      await tx.query("insert into tenants (slug, name) values ('kept', 'Kept')");
    });
    // Scoped to the slug this test inserted: the database is shared with the other tests in the file.
    const rows = await db.query<{ n: number }>(
      "select count(*)::int as n from tenants where slug = 'kept'",
    );
    expect(rows[0]?.n).toBe(1);
  });

  it('refuses to nest', async () => {
    const db = await fresh();
    await expect(
      db.transaction(async (tx) => {
        await tx.transaction(() => Promise.resolve(undefined));
      }),
    ).rejects.toThrow(/nested/u);
  });

  it('leaves no transaction open after a failure', async () => {
    // A transaction flag left set after a rollback would make every later transaction report "nested";
    // it is cleared in `finally`, and this is the test that says so.
    const db = await fresh();
    await db.transaction(() => Promise.reject(new Error('boom'))).catch(() => undefined);
    const rows = await db.transaction(async (tx) => tx.query<{ n: number }>('select 1 as n'));
    expect(rows[0]?.n).toBe(1);
  });
});

describe('closed database', () => {
  it('refuses queries after close', async () => {
    const db = new PgliteDb({ log });
    await db.migrate();
    await db.close();
    await expect(db.query('select 1')).rejects.toThrow(/closed/u);
  });

  it('close is idempotent', async () => {
    const db = new PgliteDb({ log });
    await db.close();
    await db.close();
  });
});

afterAll(async () => {
  await shared?.close();
});
