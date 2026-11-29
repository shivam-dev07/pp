import { PGlite } from '@electric-sql/pglite';

import type { Logger } from '../config/logger.js';

import { MIGRATIONS, SCHEMA_VERSION } from './schema.js';

/**
 * The narrow database surface the data layer is written against.
 *
 * Deliberately small: `query` returning rows and a `transaction` that gives the callback a session
 * of the same shape. Anything wider (a query builder, an ORM) would put a second place to decide
 * tenancy in the codebase, and this project's whole safety argument (D-075) is that there is exactly
 * one such place.
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /**
   * Runs one or more statements with no result. Separate from `query` because the extended-protocol
   * path used by `query` accepts a single statement, and a migration is by nature many.
   */
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

export interface DbOptions {
  /** A directory to persist into, or `undefined` for an in-memory database (tests, dev). */
  dataDir?: string | undefined;
  log: Logger;
}

/**
 * PGlite-backed database.
 *
 * PGlite is a real PostgreSQL compiled to WebAssembly, so the SQL below — constraints, cascades,
 * `gen_random_uuid()`, `timestamptz` semantics, SQLSTATE error codes — behaves exactly as it will
 * against a server. That is why the migration and isolation tests are meaningful without Docker,
 * which this machine does not have (D-006): a hand-written fake would have agreed with whatever I
 * wrote, including the bugs.
 *
 * The same `Db` interface is what a `pg`-backed implementation would satisfy for a multi-connection
 * deployment. That is not hypothetical debt being ignored — it is recorded in D-075 as the boundary
 * where P13's deployment work has to add a real connection pool, since PGlite is single-process.
 */
export class PgliteDb implements Db {
  private readonly client: PGlite;
  private closed = false;
  /** Tail of the transaction queue; see the note on 	ransaction for why it exists. */
  private txQueue: Promise<void> = Promise.resolve();
  private readonly log: Logger;

  constructor(opts: DbOptions) {
    this.client = new PGlite(opts.dataDir);
    this.log = opts.log;
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    this.assertOpen();
    const result = await this.client.query<T>(sql, params);
    return result.rows;
  }

  async exec(sql: string): Promise<void> {
    this.assertOpen();
    await this.client.exec(sql);
  }

  /**
   * Runs `fn` inside a transaction, rolling back if it throws.
   *
   * The callback receives a `Db` bound to the transaction handle. That binding is load-bearing, not
   * cosmetic: querying through `this` inside `client.transaction` deadlocks, because the outer
   * connection is held by the open transaction and the inner query waits on it forever. PGlite hands
   * the transaction its own handle, and every statement must go through that.
   *
   * PGlite has a single connection, so transactions cannot truly overlap. Rather than reject the
   * second call (which made concurrent `finishSession` calls — the exact race this code exists to
   * handle — throw instead of queueing), calls are serialised through a promise chain. The observable
   * behaviour matches a pool: each transaction sees a consistent snapshot, and two callers racing to
   * write the same row are ordered rather than interleaved.
   *
   * Nesting is still refused, via the handle's own `transaction`, because a nested call that appears
   * to commit but does not is worse than a loud error.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    this.assertOpen();
    const run = async (): Promise<T> =>
      this.client.transaction(async (tx) => {
        const handle: Db = {
          query: async <R>(sql: string, params: unknown[] = []) => {
            const result = await tx.query<R>(sql, params);
            return result.rows;
          },
          exec: async (sql: string) => {
            // exec resolves to a result array the interface does not expose.
            await tx.exec(sql);
          },
          transaction: () =>
            // Not an `async` throw: a programming error should be a rejected promise the caller can
            // catch, not a synchronous exception escaping the callback's control flow.
            Promise.reject(new Error('nested transactions are not supported; use one level')),
        };
        return fn(handle);
      });

    // Chain onto the tail, keeping the chain alive even when a transaction rejects.
    const result = this.txQueue.then(run, run);
    this.txQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Applies any migrations this database has not seen, in order, and reports what it did. */
  async migrate(): Promise<{ applied: number[]; version: number }> {
    await this.exec(`
      create table if not exists schema_migrations (
        version     integer primary key,
        name        text not null,
        applied_at  timestamptz not null default now()
      )
    `);
    const rows = await this.query<{ version: number }>('select version from schema_migrations');
    const done = new Set(rows.map((r) => r.version));
    const applied: number[] = [];
    for (const migration of MIGRATIONS) {
      if (done.has(migration.version)) continue;
      // Each migration is one transaction: a migration that fails halfway leaves the schema at the
      // previous version rather than in a state neither the code nor the next migration expects.
      await this.transaction(async (tx) => {
        await tx.exec(migration.sql);
        await tx.query('insert into schema_migrations (version, name) values ($1, $2)', [
          migration.version,
          migration.name,
        ]);
      });
      applied.push(migration.version);
      this.log.info({ version: migration.version, name: migration.name }, 'migration applied');
    }
    return { applied, version: SCHEMA_VERSION };
  }

  /** The highest applied migration version, or 0 when the schema is empty. */
  async currentVersion(): Promise<number> {
    try {
      const rows = await this.query<{ version: number | null }>(
        'select max(version) as version from schema_migrations',
      );
      // max() over an empty table is null, which the coalesce turns into 0 (no schema yet).
      return rows[0]?.version ?? 0;
    } catch {
      return 0;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.client.close();
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('database is closed');
  }
}

/**
 * Postgres error codes this layer reacts to.
 *
 * Matching on the code rather than the message matters: messages are localised and their wording is
 * not part of Postgres's contract, but SQLSTATE is.
 */
export const PG = {
  UNIQUE_VIOLATION: '23505',
  FOREIGN_KEY_VIOLATION: '23503',
  CHECK_VIOLATION: '23514',
  /** `SELECT ... FOR UPDATE` timed out waiting for a lock. */
  LOCK_NOT_AVAILABLE: '55P03',
  SERIALIZATION_FAILURE: '40001',
} as const;

/** Reads a SQLSTATE from anything thrown by the driver, or null. */
export function pgCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** True when the error is a unique-constraint violation. */
export function isUniqueViolation(error: unknown): boolean {
  return pgCode(error) === PG.UNIQUE_VIOLATION;
}
