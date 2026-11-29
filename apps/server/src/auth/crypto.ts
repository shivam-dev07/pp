import { randomBytes, timingSafeEqual } from 'node:crypto';

import { hash, verify } from '@node-rs/argon2';

/**
 * Password hashing and opaque-token helpers.
 *
 * Argon2id is the recommended password hash (OWASP's first choice, and what RFC 9106 specifies for
 * combined resistance to side channels and GPU cracking). The parameters below are @node-rs/argon2's
 * defaults and match OWASP's second recommended configuration (19 MiB, t=2, p=1); they are stated
 * here explicitly so that a future dependency bump cannot quietly weaken them.
 */

export const ARGON2_PARAMS = {
  /** 19 MiB, the OWASP minimum for `m`. */
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hashes a password. Never logs its input; the caller must not either. */
export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_PARAMS);
}

/**
 * Verifies a password against a stored hash.
 *
 * Returns false rather than throwing on a malformed hash: a corrupt row must read as "wrong password"
 * to the caller, because the alternative is a 500 that tells an attacker the row is interesting.
 */
export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

/**
 * A hash that is always wrong, used to spend the same time on an unknown email as on a known one.
 *
 * Login timing otherwise leaks whether an email exists: a missing user short-circuits before Argon2
 * runs, and the response comes back tens of milliseconds faster. Verifying against this dummy hash
 * keeps the work identical.
 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHR2YWx1ZQ$YXNkZmFzZGZhc2RmYXNkZmFzZGZhc2RmYXNkZg';

/** A 32-byte URL-safe random token. Returned once; only its hash is ever stored. */
export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Constant-time comparison of two strings, safe for unequal lengths. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) {
    // Still do a comparison so the timing does not depend on which side was longer.
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * How long an account stays locked after this many consecutive failures.
 *
 * The curve is deliberately gentle at first: a person who mistypes their password twice should not be
 * locked out of their own event. It becomes strict quickly enough that online guessing is hopeless:
 * five failures is 30 s, and each further failure doubles that up to 15 minutes.
 *
 * `null` means "not locked".
 */
export function lockoutMsFor(
  failedAttempts: number,
  base = 30_000,
  max = 15 * 60_000,
): number | null {
  if (failedAttempts < 5) return null;
  // 5 -> 30s, 6 -> 60s, 7 -> 120s, ... capped.
  const doublings = Math.min(failedAttempts - 5, 10);
  return Math.min(base * 2 ** doublings, max);
}

/** Result of evaluating whether a login may proceed right now. */
export type LockoutState = { locked: false } | { locked: true; retryAfterMs: number };

/**
 * Checks a row's lockout columns against the current time.
 *
 * `lockedUntil` is stored rather than recomputed on read so that a clock change or a restarted
 * process cannot silently clear a lockout, and so the value is auditable in the row itself.
 */
export function checkLockout(lockedUntil: Date | null, now: number): LockoutState {
  if (!lockedUntil) return { locked: false };
  const until = lockedUntil.getTime();
  if (until <= now) return { locked: false };
  return { locked: true, retryAfterMs: until - now };
}
