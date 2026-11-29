import { createHash } from 'node:crypto';

import type { Logger } from '../config/logger.js';
import type { Db } from '../db/db.js';
import type { TenantId } from '../db/tenants.js';
import { findUserByEmail, setPassword, revokeAllUserTokens } from '../db/users.js';

import { newOpaqueToken } from './crypto.js';

/**
 * Password reset (P9).
 *
 * The flow: a user asks for a reset, the server mints a single-use token bound to their account,
 * and the user exchanges that token for a new password. The token is emailed by an adapter, so
 * development prints it to the console and production can plug in a provider without the rest of the
 * flow changing.
 *
 * Two properties matter and are easy to get wrong:
 *
 *  - **Requesting a reset must not reveal whether the account exists.** The endpoint answers
 *    identically either way. There is no "no such user" branch in the response.
 *  - **A reset token is single-use and short-lived.** Exchanging it must be atomic, because a
 *    double-submitted form would otherwise let two different passwords be set from one link. The
 *    transaction and the `used_at is null` guard in the UPDATE are what make that true.
 */

/** Resets expire fast: long enough to read an email, short enough to bound a leaked inbox. */
export const RESET_TTL_MS = 60 * 60 * 1000;

/**
 * The email adapter interface.
 *
 * Kept to one method deliberately. A richer interface (templates, attachments, batches) would be
 * guesswork about a provider that has not been chosen; this is the smallest thing that satisfies the
 * requirement and can be replaced without touching the flow.
 */
export interface EmailAdapter {
  sendPasswordReset(to: string, resetUrl: string, displayName: string): Promise<void>;
}

/**
 * Development adapter: prints the link to the log.
 *
 * This is the "dev console implementation" the phase asks for. It is loud on purpose — a reset link
 * in a log file is a credential, so the message says so.
 */
export class ConsoleEmailAdapter implements EmailAdapter {
  private readonly log: Logger;
  private readonly baseUrl: string;

  constructor(log: Logger, baseUrl: string) {
    this.log = log;
    this.baseUrl = baseUrl.replace(/\/$/u, '');
  }

  sendPasswordReset(to: string, resetUrl: string, displayName: string): Promise<void> {
    this.log.info(
      { to, resetUrl, displayName, baseUrl: this.baseUrl },
      'PASSWORD RESET (console adapter — dev only): the link below is a credential',
    );
    return Promise.resolve();
  }
}

/** SHA-256 of a reset token. Only the hash is stored, for the same reason as refresh tokens. */
export function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type RequestResetResult = {
  /**
   * Always true to the caller, whether or not the account exists. The field exists so the route can
   * log the real outcome server-side while answering identically.
   */
  accepted: true;
};

export type ResetServiceOptions = {
  db: Db;
  email: EmailAdapter;
  /** The admin UI's origin, used to build the link. */
  webUrl: string;
  now?: () => number;
  log: Logger;
};

export class ResetService {
  private readonly db: Db;
  private readonly email: EmailAdapter;
  private readonly webUrl: string;
  private readonly now: () => number;
  private readonly log: Logger;

  constructor(opts: ResetServiceOptions) {
    this.db = opts.db;
    this.email = opts.email;
    this.webUrl = opts.webUrl.replace(/\/$/u, '');
    this.now = opts.now ?? Date.now;
    this.log = opts.log;
  }

  /**
   * Starts a reset.
   *
   * Returns the same value for a known and an unknown email. The per-tenant lookup means an email
   * that exists in *another* tenant is treated as unknown here, which is correct: the reset link is
   * always scoped to the tenant the user typed into.
   */
  async requestReset(tenantId: TenantId, email: string): Promise<RequestResetResult> {
    const user = await findUserByEmail(this.db, tenantId, email);
    if (!user) {
      // Burn comparable time so the response does not leak existence by latency. The work here is
      // far cheaper than Argon2, so this is a coarse mitigation — the stronger protection is that
      // the response shape is identical and the route is rate-limited.
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { accepted: true };
    }

    const token = newOpaqueToken();
    const expiresAt = new Date(this.now() + RESET_TTL_MS);
    await this.db.query(
      `insert into password_resets (token_hash, user_id, tenant_id, expires_at)
       values ($1, $2, $3, $4)`,
      [hashResetToken(token), user.id, tenantId, expiresAt],
    );

    const resetUrl = `${this.webUrl}/admin/reset?token=${encodeURIComponent(token)}`;
    try {
      await this.email.sendPasswordReset(user.email, resetUrl, user.displayName);
    } catch (error) {
      // A mail failure must not turn into a 500 that tells the caller the account exists. The token
      // is already stored and will expire unused.
      this.log.error({ err: error, tenantId }, 'password reset email failed');
    }
    return { accepted: true };
  }

  /**
   * Exchanges a reset token for a new password.
   *
   * The token is consumed by a conditional UPDATE: only a row that is unused, unexpired and belongs
   * to this tenant can be marked used, and only the caller that won that update proceeds. Two
   * concurrent submissions of the same link therefore cannot both set a password.
   */
  async completeReset(
    tenantId: TenantId,
    token: string,
    newPassword: string,
  ): Promise<{ ok: true } | { ok: false; reason: 'invalid' }> {
    const tokenHash = hashResetToken(token);
    const consumed = await this.db.transaction(async (tx) => {
      const rows = await tx.query<{ user_id: string }>(
        `update password_resets set used_at = now()
         where token_hash = $1 and tenant_id = $2
           and used_at is null
           and expires_at > to_timestamp($3::bigint / 1000.0)
         returning user_id`,
        [tokenHash, tenantId, this.now()],
      );
      const row = rows[0];
      if (!row) return null;
      // Setting the password also clears any lockout (see setPassword), which is the behaviour a
      // locked-out user needs: the reset is how they get back in.
      const changed = await setPassword(tx, tenantId, row.user_id, newPassword);
      if (!changed) throw new Error('reset pointed at a user that no longer exists');
      return row.user_id;
    });

    if (!consumed) return { ok: false, reason: 'invalid' };

    // Every existing session dies when the password changes: if the reset was prompted by a
    // compromise, leaving the attacker's refresh token alive defeats the purpose.
    await revokeAllUserTokens(this.db, tenantId, consumed);
    return { ok: true };
  }
}

/** Deletes expired reset tokens. Called by the cleanup job. */
export async function purgeResetTokens(db: Db, now: number): Promise<number> {
  const rows = await db.query<{ token_hash: string }>(
    `delete from password_resets
     where expires_at < to_timestamp($1::bigint / 1000.0)
     returning token_hash`,
    [now],
  );
  return rows.length;
}
