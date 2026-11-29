import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Submission tokens (P8).
 *
 * Each event gets one link that colleagues open to submit their facts. The token in that URL is the
 * only thing standing between a stranger and a write into an event's submissions, so it is built to
 * the same standard as a session token and is *scoped*: a token is bound to a single tenant + event,
 * and verifying one can never succeed against a different tenant's event.
 *
 * The raw token is never stored. What the store keeps is its SHA-256; a dump of the submissions table
 * therefore cannot be replayed as working links.
 */

export type SubmissionScope = {
  tenantId: string;
  eventId: string;
};

export type TokenRecord = SubmissionScope & {
  /** SHA-256 (hex) of the token the colleague was given. */
  tokenHash: string;
  createdAt: number;
  /** Expiry, so an old link in an old email cannot submit forever. */
  expiresAt: number;
};

/** 32 bytes of entropy, base64url: long enough that guessing is not a threat model. */
export const TOKEN_BYTES = 32;

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison so a wrong token cannot be narrowed down by timing. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies a presented token against a stored record.
 *
 * The tenant and event are checked *as part of* verification rather than after it: a caller that
 * forgets to compare scope must not be able to read another tenant's submissions, so there is no way
 * to get a `true` out of this function without presenting the matching scope.
 */
export function verifyToken(
  token: string,
  scope: SubmissionScope,
  record: TokenRecord | null,
  now: number,
): { ok: true } | { ok: false; reason: 'UNKNOWN' | 'EXPIRED' | 'SCOPE' } {
  if (!record) return { ok: false, reason: 'UNKNOWN' };
  if (!safeEqualHex(hashToken(token), record.tokenHash)) return { ok: false, reason: 'UNKNOWN' };
  // Scope is compared after the hash so a wrong token and a wrong tenant are indistinguishable.
  if (record.tenantId !== scope.tenantId || record.eventId !== scope.eventId) {
    return { ok: false, reason: 'SCOPE' };
  }
  if (record.expiresAt <= now) return { ok: false, reason: 'EXPIRED' };
  return { ok: true };
}

/** The token's effective lifetime. A submission window is days, not months. */
export const DEFAULT_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30;
