import { describe, expect, it } from 'vitest';

import { DedupeStore } from '../src/realtime/dedupe.js';
import { RateLimiter, TokenBucket } from '../src/realtime/rate-limit.js';
import { createRttState, effectiveTs, foldRtt, rttHalfMs } from '../src/realtime/rtt.js';
import { ROOM_CODE_SPACE, allocateRoomCode, generateRoomCode } from '../src/rooms/codes.js';
import { createTokenService } from '../src/rooms/tokens.js';

describe('room codes', () => {
  it('generates 4 unambiguous characters', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateRoomCode()).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
    }
  });

  it('retries on collision and gives up cleanly', () => {
    let n = 0;
    const code = allocateRoomCode(() => n++ < 3, 10);
    expect(code).toHaveLength(4);
    let m = 0;
    expect(() => allocateRoomCode(() => m++ >= 0, 5)).toThrow(/after 5 attempts/);
  });

  it('has a large code space', () => {
    expect(ROOM_CODE_SPACE).toBe(32 ** 4);
  });
});

describe('token service', () => {
  const svc = createTokenService({
    secret: 'test-secret-at-least-16-chars',
    ttlSeconds: 60,
    now: () => 1000,
  });

  it('round-trips claims', () => {
    const token = svc.issue({ r: 'ABCD', p: 'player-1', s: 3, ro: 'player' });
    const res = svc.verify(token);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.claims).toMatchObject({
        r: 'ABCD',
        p: 'player-1',
        s: 3,
        ro: 'player',
        iat: 1000,
        exp: 1060,
      });
    }
  });

  it('rejects tampered payloads and bad signatures', () => {
    const token = svc.issue({ r: 'ABCD', p: 'p', s: 1, ro: 'player' });
    const [payload, mac] = token.split('.') as [string, string];
    const forgedPayload = Buffer.from(
      JSON.stringify({
        r: 'ABCD',
        p: 'evil',
        s: 1,
        ro: 'host',
        iat: 1,
        exp: 9999,
        j: 'x'.repeat(12),
      }),
    ).toString('base64url');
    expect(svc.verify(`${forgedPayload}.${mac}`)).toMatchObject({
      ok: false,
      reason: 'bad_signature',
    });
    expect(svc.verify(`${payload}.deadbeef`)).toMatchObject({ ok: false });
    expect(svc.verify('garbage')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(svc.verify(`${payload}.`)).toMatchObject({ ok: false, reason: 'malformed' });
  });

  it('rejects expired tokens', () => {
    let clock = 1000;
    const shortLived = createTokenService({
      secret: 'another-secret-16-chars-long',
      ttlSeconds: 5,
      now: () => clock,
    });
    const token = shortLived.issue({ r: 'ABCD', p: 'p', s: 1, ro: 'player' });
    clock = 1010;
    expect(shortLived.verify(token)).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('refuses short secrets', () => {
    expect(() => createTokenService({ secret: 'short', ttlSeconds: 60 })).toThrow();
  });
});

describe('RTT estimator', () => {
  it('starts empty and folds samples with EWMA', () => {
    let state = createRttState();
    expect(state.ewmaMs).toBeNull();
    expect(rttHalfMs(state)).toBe(0);
    state = foldRtt(state, 100);
    expect(state.ewmaMs).toBe(100);
    state = foldRtt(state, 200);
    expect(state.ewmaMs).toBeCloseTo(120, 5);
    expect(state.samples).toBe(2);
  });

  it('clamps outliers so one spike cannot dominate', () => {
    let state = foldRtt(createRttState(), 100);
    state = foldRtt(state, 100_000);
    expect(state.ewmaMs).toBeLessThan(100 + 0.2 * 400 + 1);
  });

  it('computes effective time with half-RTT compensation', () => {
    const state = foldRtt(createRttState(), 400);
    expect(effectiveTs(10_000, state)).toBe(9_800);
    expect(effectiveTs(100, state)).toBe(0);
    expect(effectiveTs(100, state, 50)).toBe(50);
  });
});

describe('DedupeStore', () => {
  it('remembers the last result per seat and evicts oldest', () => {
    const store = new DedupeStore<string>(2);
    store.record('op1', 'seat-a', 'first');
    store.record('op2', 'seat-a', 'second');
    store.record('op3', 'seat-a', 'third');
    expect(store.get('op1', 'seat-a')).toBeUndefined();
    expect(store.get('op2', 'seat-a')?.result).toBe('second');
    expect(store.get('op3', 'seat-a')?.result).toBe('third');
  });

  it('isolates seats and supports forgetting', () => {
    const store = new DedupeStore<string>();
    store.record('op1', 'a', 'x');
    store.record('op1', 'b', 'y');
    expect(store.get('op1', 'a')?.result).toBe('x');
    expect(store.get('op1', 'b')?.result).toBe('y');
    store.forget('a');
    expect(store.get('op1', 'a')).toBeUndefined();
    expect(store.size()).toBe(1);
  });
});

describe('rate limiting', () => {
  it('allows a burst then refuses until refilled', () => {
    let clock = 0;
    const bucket = new TokenBucket({ ratePerSecond: 10, burst: 5, now: () => clock });
    for (let i = 0; i < 5; i++) expect(bucket.tryTake().ok).toBe(true);
    const denied = bucket.tryTake();
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.retryAfterMs).toBeGreaterThan(0);
    clock += 200; // 2 tokens
    expect(bucket.tryTake().ok).toBe(true);
  });

  it('caps tracked keys to bound memory', () => {
    const limiter = new RateLimiter({ ratePerSecond: 1, maxKeys: 3 });
    for (let i = 0; i < 50; i++) limiter.take(`key-${i}`);
    expect(limiter.size).toBe(3);
  });
});
