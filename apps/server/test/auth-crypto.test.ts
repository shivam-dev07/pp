import { describe, expect, it } from 'vitest';

import {
  checkLockout,
  DUMMY_PASSWORD_HASH,
  hashPassword,
  lockoutMsFor,
  newOpaqueToken,
  timingSafeEqualString,
  verifyPassword,
} from '../src/auth/crypto.js';

/**
 * Password and token primitives (P9).
 *
 * These are the pieces an attacker probes first, so the tests check behaviour that would be silent
 * if wrong: that hashes are salted (two users with one password get different hashes), that a corrupt
 * row reads as "wrong password" rather than throwing, and that the backoff curve actually caps.
 */

describe('password hashing', () => {
  it('round-trips a correct password', async () => {
    const stored = await hashPassword('correct horse battery staple');
    expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const stored = await hashPassword('correct horse battery staple');
    expect(await verifyPassword(stored, 'correct horse battery stapl')).toBe(false);
  });

  it('salts every hash', async () => {
    // Two users choosing the same password must not produce the same row: identical hashes let a
    // database reader find everyone who shares a password.
    const a = await hashPassword('same password');
    const b = await hashPassword('same password');
    expect(a).not.toBe(b);
    expect(await verifyPassword(a, 'same password')).toBe(true);
    expect(await verifyPassword(b, 'same password')).toBe(true);
  });

  it('uses argon2id with the documented cost', async () => {
    const stored = await hashPassword('x');
    expect(stored.startsWith('$argon2id$v=19$')).toBe(true);
    expect(stored).toContain('m=19456,t=2,p=1');
  });

  it('treats a corrupt hash as a wrong password instead of throwing', async () => {
    // A malformed row must not turn into a 500, which would both look like an outage and tell an
    // attacker that this row is special.
    expect(await verifyPassword('not-a-hash', 'anything')).toBe(false);
    expect(await verifyPassword('', 'anything')).toBe(false);
  });

  it('ships a dummy hash that no password matches', async () => {
    // Used to spend the same time on unknown emails as on known ones.
    expect(DUMMY_PASSWORD_HASH.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(DUMMY_PASSWORD_HASH, '')).toBe(false);
    expect(await verifyPassword(DUMMY_PASSWORD_HASH, 'password')).toBe(false);
  });
});

describe('opaque tokens', () => {
  it('is url-safe and 43 characters (32 bytes base64url)', () => {
    const token = newOpaqueToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  });

  it('does not repeat', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) seen.add(newOpaqueToken());
    expect(seen.size).toBe(200);
  });
});

describe('timingSafeEqualString', () => {
  it('matches equal strings', () => {
    expect(timingSafeEqualString('abc', 'abc')).toBe(true);
  });

  it('rejects different strings of the same length', () => {
    expect(timingSafeEqualString('abc', 'abd')).toBe(false);
  });

  it('rejects different lengths without throwing', () => {
    // crypto.timingSafeEqual throws on a length mismatch, which is why the helper exists.
    expect(timingSafeEqualString('abc', 'abcdef')).toBe(false);
    expect(timingSafeEqualString('', 'a')).toBe(false);
  });
});

describe('lockout backoff', () => {
  it('does not lock below five failures', () => {
    expect(lockoutMsFor(0)).toBeNull();
    expect(lockoutMsFor(4)).toBeNull();
  });

  it('locks from five failures', () => {
    expect(lockoutMsFor(5)).toBe(30_000);
    expect(lockoutMsFor(6)).toBe(60_000);
    expect(lockoutMsFor(7)).toBe(120_000);
  });

  it('caps at fifteen minutes', () => {
    expect(lockoutMsFor(50)).toBe(15 * 60_000);
  });
});

describe('checkLockout', () => {
  const now = 1_700_000_000_000;

  it('passes when there is no lock', () => {
    expect(checkLockout(null, now)).toEqual({ locked: false });
  });

  it('reports the remaining time while locked', () => {
    const state = checkLockout(new Date(now + 5_000), now);
    expect(state).toEqual({ locked: true, retryAfterMs: 5_000 });
  });

  it('passes once the lock has expired', () => {
    expect(checkLockout(new Date(now - 1), now)).toEqual({ locked: false });
  });

  it('passes exactly at expiry', () => {
    expect(checkLockout(new Date(now), now)).toEqual({ locked: false });
  });
});
