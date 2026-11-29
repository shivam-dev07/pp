import {
  checkLockout,
  DUMMY_PASSWORD_HASH,
  lockoutMsFor,
  verifyPassword,
  hashPassword,
} from '../auth/crypto.js';
import type { Db } from '../db/db.js';

import { asTenantId, type TenantId } from './tenants.js';

/**
 * Users, login and refresh-token rotation (P9).
 *
 * Two rules run through this file:
 *
 *  - Every query names its tenant. `users` has a per-tenant unique email, so a login must resolve
 *    the tenant first; there is no global "find user by email" that could authenticate the wrong
 *    tenant's account.
 *  - A login failure is indistinguishable from the outside. Unknown email, wrong password and locked
 *    account all cost roughly the same time and all report the same thing, because the alternative
 *    is an endpoint that enumerates who works at a company.
 */

export type Role = 'owner' | 'facilitator';

export type UserRow = {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: Role;
  createdAt: Date;
  lastLoginAt: Date | null;
};

type RawUser = {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  role: Role;
  created_at: Date;
  last_login_at: Date | null;
};

const USER_COLUMNS = 'id, tenant_id, email, display_name, role, created_at, last_login_at';

function toUser(row: RawUser): UserRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

/** Lowercases and trims for the case-insensitive unique index. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function findUserByEmail(
  db: Db,
  tenantId: TenantId,
  email: string,
): Promise<UserRow | null> {
  const rows = await db.query<RawUser>(
    `select ${USER_COLUMNS} from users where tenant_id = $1 and email_normalized = $2`,
    [tenantId, normalizeEmail(email)],
  );
  const row = rows[0];
  return row ? toUser(row) : null;
}

export async function findUserById(
  db: Db,
  tenantId: TenantId,
  userId: string,
): Promise<UserRow | null> {
  // Tenant and id together: an id from another tenant must not resolve, even if it is a valid uuid.
  const rows = await db.query<RawUser>(
    `select ${USER_COLUMNS} from users where tenant_id = $1 and id = $2`,
    [tenantId, userId],
  );
  const row = rows[0];
  return row ? toUser(row) : null;
}

export async function listUsers(db: Db, tenantId: TenantId): Promise<UserRow[]> {
  const rows = await db.query<RawUser>(
    `select ${USER_COLUMNS} from users where tenant_id = $1 order by display_name`,
    [tenantId],
  );
  return rows.map(toUser);
}

export async function countOwners(db: Db, tenantId: TenantId): Promise<number> {
  const rows = await db.query<{ n: number }>(
    "select count(*)::int as n from users where tenant_id = $1 and role = 'owner'",
    [tenantId],
  );
  return rows[0]?.n ?? 0;
}

export async function createUser(
  db: Db,
  tenantId: TenantId,
  input: { email: string; password: string; displayName: string; role: Role },
): Promise<UserRow> {
  const passwordHash = await hashPassword(input.password);
  const rows = await db.query<RawUser>(
    `insert into users (tenant_id, email, email_normalized, password_hash, display_name, role)
     values ($1, $2, $3, $4, $5, $6)
     returning ${USER_COLUMNS}`,
    [
      tenantId,
      input.email.trim(),
      normalizeEmail(input.email),
      passwordHash,
      input.displayName,
      input.role,
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('insert into users returned no row');
  return toUser(row);
}

export async function deleteUser(db: Db, tenantId: TenantId, userId: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    'delete from users where tenant_id = $1 and id = $2 returning id',
    [tenantId, userId],
  );
  return rows.length > 0;
}

export async function setPassword(
  db: Db,
  tenantId: TenantId,
  userId: string,
  password: string,
): Promise<boolean> {
  const passwordHash = await hashPassword(password);
  const rows = await db.query<{ id: string }>(
    `update users set password_hash = $3, failed_attempts = 0, locked_until = null, updated_at = now()
     where tenant_id = $1 and id = $2
     returning id`,
    [tenantId, userId, passwordHash],
  );
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------------------------

export type LoginOutcome =
  | { ok: true; user: UserRow }
  | { ok: false; reason: 'invalid' }
  | { ok: false; reason: 'locked'; retryAfterMs: number };

/**
 * Attempts a login, maintaining the failure counter and lockout.
 *
 * Every failure path does the same amount of hashing work so response time does not reveal which
 * failure it was (see the note at the top of the file).
 */
export async function attemptLogin(
  db: Db,
  tenantId: TenantId,
  email: string,
  password: string,
  now: number,
): Promise<LoginOutcome> {
  const rows = await db.query<
    RawUser & { password_hash: string; failed_attempts: number; locked_until: Date | null }
  >(
    `select ${USER_COLUMNS}, password_hash, failed_attempts, locked_until
     from users where tenant_id = $1 and email_normalized = $2`,
    [tenantId, normalizeEmail(email)],
  );
  const row = rows[0];

  if (!row) {
    // Spend the same time as a real verification, then fail identically.
    await verifyPassword(DUMMY_PASSWORD_HASH, password);
    return { ok: false, reason: 'invalid' };
  }

  const lock = checkLockout(row.locked_until, now);
  if (lock.locked) {
    // Still hash: returning early here is a timing oracle for "this account exists and is locked".
    await verifyPassword(DUMMY_PASSWORD_HASH, password);
    return { ok: false, reason: 'locked', retryAfterMs: lock.retryAfterMs };
  }

  const valid = await verifyPassword(row.password_hash, password);
  if (!valid) {
    const failed = row.failed_attempts + 1;
    const lockMs = lockoutMsFor(failed);
    await db.query(
      `update users
       set failed_attempts = $3,
           locked_until = case when $4::bigint is null then locked_until
                               else to_timestamp(($5::bigint + $4::bigint) / 1000.0) end,
           updated_at = now()
       where tenant_id = $1 and id = $2`,
      [tenantId, row.id, failed, lockMs, now],
    );
    return { ok: false, reason: 'invalid' };
  }

  await db.query(
    `update users
     set failed_attempts = 0, locked_until = null, last_login_at = now(), updated_at = now()
     where tenant_id = $1 and id = $2`,
    [tenantId, row.id],
  );
  return { ok: true, user: toUser(row) };
}

// ---------------------------------------------------------------------------------------------
// Refresh tokens
// ---------------------------------------------------------------------------------------------

export type RefreshTokenRow = {
  tokenHash: string;
  userId: string;
  tenantId: string;
  parentHash: string | null;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
};

/** Creates a refresh token row. `tokenHash` is a SHA-256 the caller computed; the token never lands here. */
export async function createRefreshToken(
  db: Db,
  tenantId: TenantId,
  input: { tokenHash: string; userId: string; parentHash?: string | null; expiresAt: Date },
): Promise<void> {
  await db.query(
    `insert into refresh_tokens (token_hash, user_id, tenant_id, parent_hash, expires_at)
     values ($1, $2, $3, $4, $5)`,
    [input.tokenHash, input.userId, tenantId, input.parentHash ?? null, input.expiresAt],
  );
}

export async function findRefreshToken(db: Db, tokenHash: string): Promise<RefreshTokenRow | null> {
  // A refresh token is a bearer secret and is itself the lookup key, so this query is not
  // tenant-scoped: the caller has no tenant until the token tells it one. The row's tenant_id is
  // then the tenant for every subsequent query, which is why it is returned rather than trusted from
  // the request.
  const rows = await db.query<{
    token_hash: string;
    user_id: string;
    tenant_id: string;
    parent_hash: string | null;
    expires_at: Date;
    used_at: Date | null;
    revoked_at: Date | null;
  }>(
    `select token_hash, user_id, tenant_id, parent_hash, expires_at, used_at, revoked_at
     from refresh_tokens where token_hash = $1`,
    [tokenHash],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    tenantId: row.tenant_id,
    parentHash: row.parent_hash,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    revokedAt: row.revoked_at,
  };
}

export async function markRefreshTokenUsed(db: Db, tokenHash: string): Promise<void> {
  await db.query('update refresh_tokens set used_at = now() where token_hash = $1', [tokenHash]);
}

/** Revokes one token. */
export async function revokeRefreshToken(db: Db, tokenHash: string): Promise<void> {
  await db.query(
    'update refresh_tokens set revoked_at = now() where token_hash = $1 and revoked_at is null',
    [tokenHash],
  );
}

/**
 * Revokes every live refresh token for a user.
 *
 * Used on logout-everywhere, on password change, and when a rotated token is presented again. The
 * last case is the important one: reuse of a rotated token means either a stolen token or a stolen
 * database, and in both cases the safe move is to end every session the user has.
 */
export async function revokeAllUserTokens(
  db: Db,
  tenantId: TenantId,
  userId: string,
): Promise<number> {
  const rows = await db.query<{ token_hash: string }>(
    `update refresh_tokens set revoked_at = now()
     where tenant_id = $1 and user_id = $2 and revoked_at is null
     returning token_hash`,
    [tenantId, userId],
  );
  return rows.length;
}

/**
 * Revokes a token, every token it was rotated from, and every token rotated from it.
 *
 * Walking only *backwards* is not enough, and that bug is worth recording: on reuse detection the
 * attacker is holding an old token while the legitimate client holds its successor. Revoking
 * ancestors ends the attacker's token but leaves the successor live, so a stolen token's stolen
 * descendant keeps working — exactly the session the rotation was supposed to protect.
 *
 * Both directions are walked with a recursive CTE rather than in a loop, so the whole chain is one
 * statement and cannot be left half-revoked by a failure partway through.
 */
export async function revokeChain(db: Db, fromHash: string): Promise<number> {
  const rows = await db.query<{ token_hash: string }>(
    // Two CTEs rather than one, because a single recursive term cannot express "walk up and down at
    // once" without joining the working table to itself, which never terminates. `ancestors` walks
    // parent links; `descendants` walks child links. `union` (not `union all`) also makes a corrupt
    // cycle harmless: once a hash has been produced it is never produced again, so the recursion ends.
    `with recursive
       ancestors (token_hash, parent_hash) as (
         select token_hash, parent_hash from refresh_tokens where token_hash = $1
         union
         select r.token_hash, r.parent_hash
         from refresh_tokens r join ancestors a on r.token_hash = a.parent_hash
       ),
       descendants (token_hash) as (
         select token_hash from refresh_tokens where token_hash = $1
         union
         select r.token_hash
         from refresh_tokens r join descendants d on r.parent_hash = d.token_hash
       )
     update refresh_tokens set revoked_at = now()
     where token_hash in (select token_hash from ancestors)
        or token_hash in (select token_hash from descendants)
     returning token_hash`,
    [fromHash],
  );
  return rows.length;
}

/** Deletes expired or long-revoked refresh tokens. Called by the cleanup job. */
export async function purgeRefreshTokens(db: Db, now: number): Promise<number> {
  const rows = await db.query<{ token_hash: string }>(
    `delete from refresh_tokens
     where expires_at < to_timestamp($1::bigint / 1000.0)
        or (revoked_at is not null and revoked_at < to_timestamp($1::bigint / 1000.0) - interval '7 days')
     returning token_hash`,
    [now],
  );
  return rows.length;
}

export { asTenantId };
