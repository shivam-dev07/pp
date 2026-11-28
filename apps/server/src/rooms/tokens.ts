import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

/**
 * Per-room player session tokens (Section 2 "Player identity"). A compact HMAC-SHA256 signed
 * payload: `base64url(json).base64url(mac)`. Stateless and verifiable without Redis, which keeps
 * reconnect working even if Redis is down (Section 3.6 recovery ordering).
 */

export const sessionClaimsSchema = z.object({
  /** Room code the seat belongs to. */
  r: z.string().length(4),
  /** Player id (server-generated, stable across reconnects). */
  p: z.string().min(1).max(64),
  /** Seat number, stable ordering in the lobby. */
  s: z.number().int().nonnegative(),
  /** Role at issue time. */
  ro: z.enum(['host', 'facilitator', 'player']),
  /** Issued-at (epoch seconds). */
  iat: z.number().int(),
  /** Expires-at (epoch seconds). */
  exp: z.number().int(),
  /** Token id, lets a future revocation list identify the token without storing it. */
  j: z.string().min(8),
});

export type SessionClaims = z.infer<typeof sessionClaimsSchema>;

export interface TokenService {
  issue(claims: Omit<SessionClaims, 'iat' | 'exp' | 'j'>): string;
  verify(token: string): { ok: true; claims: SessionClaims } | { ok: false; reason: TokenFailure };
}

export type TokenFailure = 'malformed' | 'bad_signature' | 'expired' | 'invalid_claims';

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function sign(secret: string, payload: string): string {
  return b64url(createHmac('sha256', secret).update(payload).digest());
}

export function createTokenService(opts: {
  secret: string;
  ttlSeconds: number;
  now?: () => number;
}): TokenService {
  if (opts.secret.length < 16) throw new Error('Token secret must be at least 16 characters');
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));

  return {
    issue(base) {
      const iat = now();
      const claims: SessionClaims = {
        ...base,
        iat,
        exp: iat + opts.ttlSeconds,
        j: randomBytes(9).toString('base64url'),
      };
      const payload = b64url(Buffer.from(JSON.stringify(claims), 'utf8'));
      return `${payload}.${sign(opts.secret, payload)}`;
    },

    verify(token) {
      const parts = token.split('.');
      if (parts.length !== 2) return { ok: false, reason: 'malformed' };
      const [payload, mac] = parts as [string, string];
      if (!payload || !mac) return { ok: false, reason: 'malformed' };

      const expected = Buffer.from(sign(opts.secret, payload), 'utf8');
      const given = Buffer.from(mac, 'utf8');
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
        return { ok: false, reason: 'bad_signature' };
      }

      let raw: unknown;
      try {
        raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      } catch {
        return { ok: false, reason: 'malformed' };
      }
      const parsed = sessionClaimsSchema.safeParse(raw);
      if (!parsed.success) return { ok: false, reason: 'invalid_claims' };
      if (parsed.data.exp <= now()) return { ok: false, reason: 'expired' };
      return { ok: true, claims: parsed.data };
    },
  };
}
