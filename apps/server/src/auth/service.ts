import { createHash } from 'node:crypto';

import type { Db } from '../db/db.js';
import { asTenantId, type TenantId } from '../db/tenants.js';
import {
  attemptLogin,
  createRefreshToken,
  findRefreshToken,
  findUserById,
  markRefreshTokenUsed,
  revokeAllUserTokens,
  revokeChain,
  type Role,
  type UserRow,
} from '../db/users.js';

import { newOpaqueToken } from './crypto.js';

/**
 * The authentication service (P9): one place that decides what a credential means.
 *
 * Access tokens are short-lived JWTs carrying the tenant and role. The refresh token is an opaque
 * random string in an httpOnly cookie, stored only as a SHA-256 and rotated on every use. Splitting
 * them this way is what lets an access token be stateless (no database read per request) while still
 * being revocable within the refresh window: revoking the refresh token ends the ability to mint new
 * access tokens, and the access token dies on its own shortly after.
 *
 * Rotation with chain revocation is the part worth reading (D-078). Presenting an already-used refresh
 * token means one of two things — a stolen token, or a replay from a network attacker — and in both
 * cases the safe response is to end every session on that chain rather than to guess which party is
 * legitimate.
 */

export const REFRESH_COOKIE = 'pp_refresh';

/** Cookie options, kept in one place so the login, refresh and logout routes cannot disagree. */
export function refreshCookieOptions(secure: boolean): {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    // `lax` rather than `strict`: the admin UI is a separate origin in development and a strict
    // cookie would not be sent on the top-level navigation back from an email link, which would make
    // the reset flow appear broken. `lax` still blocks cross-site POSTs, which is the attack that
    // matters for a state-changing request.
    sameSite: 'lax',
    secure,
    // Scoped to the auth routes: the cookie is not sent with every API call, which limits both its
    // exposure and the damage from a stolen it.
    path: '/api/auth',
    maxAge: 30 * 24 * 60 * 60,
  };
}

export type AccessClaims = {
  /** User id. */
  sub: string;
  /** Tenant id. */
  tid: TenantId;
  role: Role;
  email: string;
  name: string;
};

export type AuthPrincipal = {
  userId: string;
  tenantId: TenantId;
  role: Role;
  email: string;
  displayName: string;
};

export type IssuedSession = {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  principal: AuthPrincipal;
};

export type AuthServiceOptions = {
  db: Db;
  /** Signs and verifies access tokens. Injected so tests need no server. */
  signAccess: (claims: AccessClaims) => string;
  /**
   * Verifies an access token and returns its claims, or `null` if it is not valid.
   *
   * Separate from `signAccess` rather than a single `jwt` object so that a caller (and a test) can
   * provide verification without being able to mint tokens, which is the more common shape in a
   * service that only serves requests.
   */
  verifyAccess: (token: string) => Promise<AccessClaims | null>;
  accessTtlSeconds?: number;
  refreshTtlSeconds?: number;
  now?: () => number;
};

export type LoginResult =
  | { ok: true; session: IssuedSession }
  | { ok: false; reason: 'invalid' }
  | { ok: false; reason: 'locked'; retryAfterMs: number };

export type RefreshResult =
  | { ok: true; session: IssuedSession }
  | { ok: false; reason: 'missing' | 'expired' | 'revoked' | 'reused' | 'unknown_user' };

/** SHA-256 of a refresh token. Only this value is ever stored or compared. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class AuthService {
  private readonly db: Db;
  private readonly signAccess: (claims: AccessClaims) => string;
  private readonly verifyAccess: (token: string) => Promise<AccessClaims | null>;
  private readonly refreshTtlMs: number;
  private readonly now: () => number;

  constructor(opts: AuthServiceOptions) {
    this.db = opts.db;
    this.signAccess = opts.signAccess;
    this.verifyAccess = opts.verifyAccess;
    this.refreshTtlMs = (opts.refreshTtlSeconds ?? 30 * 24 * 60 * 60) * 1000;
    this.now = opts.now ?? Date.now;
  }

  /**
   * Verifies an access token's signature and shape.
   *
   * A verification failure is `null`, not an exception: every failure means "sign in again", and
   * letting a malformed token surface as a 500 would both leak the difference and create noise.
   */
  async verifyAccessToken(token: string): Promise<AccessClaims | null> {
    try {
      // The await has to stay inside the try. Returning the promise instead would let a rejection
      // escape past this catch and surface as a 500 rather than a 401.
      return await this.verifyAccess(token);
    } catch {
      return null;
    }
  }

  /**
   * Authenticates an email and password within a tenant.
   *
   * The tenant is part of the credential, not derived afterwards: the same email can exist in two
   * tenants, so a login that resolved the user first and the tenant second would authenticate the
   * wrong person's account.
   */
  async login(tenantId: TenantId, email: string, password: string): Promise<LoginResult> {
    const outcome = await attemptLogin(this.db, tenantId, email, password, this.now());
    if (!outcome.ok) return outcome;
    const session = await this.issueSession(outcome.user, null);
    return { ok: true, session };
  }

  /**
   * Rotates a refresh token.
   *
   * A token that was already used is a reuse: the whole chain is revoked and the caller is told so.
   */
  async refresh(rawToken: string | undefined): Promise<RefreshResult> {
    if (!rawToken) return { ok: false, reason: 'missing' };
    const tokenHash = hashRefreshToken(rawToken);
    const row = await findRefreshToken(this.db, tokenHash);
    if (!row) return { ok: false, reason: 'missing' };
    // `usedAt` is checked *before* `revokedAt`. A token that was rotated and then had its chain
    // revoked (because its successor was replayed) is a reuse, and reporting it as merely "revoked"
    // would hide the attack; it must also re-revoke so the chain stays closed. Order matters here and
    // the test asserts it.
    if (row.usedAt) {
      await revokeChain(this.db, tokenHash);
      return { ok: false, reason: 'reused' };
    }
    if (row.revokedAt) return { ok: false, reason: 'revoked' };
    if (row.expiresAt.getTime() <= this.now()) return { ok: false, reason: 'expired' };

    const tenantId = asTenantId(row.tenantId);
    const user = await findUserById(this.db, tenantId, row.userId);
    if (!user) {
      // The user was deleted between issue and rotation; nothing to refresh.
      await revokeChain(this.db, tokenHash);
      return { ok: false, reason: 'unknown_user' };
    }

    await markRefreshTokenUsed(this.db, tokenHash);
    const session = await this.issueSession(user, tokenHash);
    return { ok: true, session };
  }

  /** Ends every session for a user. Used on logout and after a password change. */
  async logoutEverywhere(tenantId: TenantId, userId: string): Promise<number> {
    return revokeAllUserTokens(this.db, tenantId, userId);
  }

  /**
   * Ends the session behind a specific refresh token, if it is live.
   *
   * Logout from one device revokes only that device's chain, so a second device is not signed out by
   * someone closing a laptop.
   */
  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await revokeChain(this.db, hashRefreshToken(rawToken));
  }

  /** Re-reads the principal for an access token, so a deleted user stops being authorised at once. */
  async principalFor(claims: AccessClaims): Promise<AuthPrincipal | null> {
    const user = await findUserById(this.db, claims.tid, claims.sub);
    if (!user) return null;
    return {
      userId: user.id,
      tenantId: asTenantId(user.tenantId),
      role: user.role,
      email: user.email,
      displayName: user.displayName,
    };
  }

  private async issueSession(user: UserRow, parentHash: string | null): Promise<IssuedSession> {
    const tenantId = asTenantId(user.tenantId);
    const accessToken = this.signAccess({
      sub: user.id,
      tid: tenantId,
      role: user.role,
      email: user.email,
      name: user.displayName,
    });
    const refreshToken = newOpaqueToken();
    const refreshExpiresAt = new Date(this.now() + this.refreshTtlMs);
    await createRefreshToken(this.db, tenantId, {
      tokenHash: hashRefreshToken(refreshToken),
      userId: user.id,
      parentHash,
      expiresAt: refreshExpiresAt,
    });
    return {
      accessToken,
      refreshToken,
      refreshExpiresAt,
      principal: {
        userId: user.id,
        tenantId,
        role: user.role,
        email: user.email,
        displayName: user.displayName,
      },
    };
  }
}
