import { describe, expect, it } from 'vitest';

import {
  PROTOCOL_VERSION,
  createRng,
  makeEnvelope,
  normalizeName,
  nameKey,
  parseClientMessage,
  parseServerMessage,
  pick,
  shuffle,
  uniqueName,
  validateDisplayName,
} from '../src/index.js';

describe('parseClientMessage', () => {
  it('accepts a well-formed join envelope', () => {
    const env = makeEnvelope('room.join', { code: 'ABCD', name: 'Ada' }, 'op-12345678');
    const res = parseClientMessage(env);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.message.t).toBe('room.join');
      expect(res.message.payload).toMatchObject({ code: 'ABCD', name: 'Ada' });
    }
  });

  it('rejects unsupported protocol versions with VERSION_UNSUPPORTED', () => {
    const res = parseClientMessage({ v: 99, t: 'ping', payload: { clientTs: 1 } });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('VERSION_UNSUPPORTED');
  });

  it('rejects unknown event types and malformed frames without throwing', () => {
    expect(parseClientMessage({ v: 1, t: 'room.explode', payload: {} })).toMatchObject({
      ok: false,
      code: 'INVALID_PAYLOAD',
    });
    expect(parseClientMessage('not an object')).toMatchObject({ ok: false });
    expect(parseClientMessage(null)).toMatchObject({ ok: false });
    expect(parseClientMessage([])).toMatchObject({ ok: false });
    expect(parseClientMessage({ v: 1, t: 'ping' })).toMatchObject({ ok: false });
  });

  it('rejects ambiguous room codes', () => {
    const res = parseClientMessage(makeEnvelope('room.join', { code: 'AB1O', name: 'Ada' }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('INVALID_PAYLOAD');
  });

  it('rejects oversized payloads', () => {
    const big = { code: 'ABCD', name: 'A'.repeat(20), sessionToken: 'x'.repeat(20_000) };
    const res = parseClientMessage({ v: 1, t: 'room.join', payload: big });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('never throws on 1000 random structures (fuzz)', () => {
    const rng = createRng(42);
    const values: unknown[] = [null, 0, '', true, undefined, [], {}];
    for (let i = 0; i < 1000; i++) {
      const shape = Math.floor(rng.next() * 5);
      const frame: unknown =
        shape === 0
          ? {
              v: rng.next() > 0.5 ? 1 : 2,
              t: pick(rng, ['ping', 'room.join', 'x', '']),
              payload: pick(rng, values),
            }
          : shape === 1
            ? {
                v: 1,
                t: 'game.intent',
                payload: {
                  gameId: pick(rng, ['trivia', 'nope']),
                  intent: values[Math.floor(rng.next() * values.length)],
                },
              }
            : shape === 2
              ? pick(rng, values)
              : shape === 3
                ? {
                    v: 1,
                    t: 'room.join',
                    payload: { code: 'XYZ', name: 'x'.repeat(Math.floor(rng.next() * 500)) },
                  }
                : {
                    v: rng.next(),
                    t: Math.random().toString(36),
                    payload: { nested: { deep: [1, 2, 3] } },
                  };
      expect(() => parseClientMessage(frame)).not.toThrow();
    }
  });
});

describe('parseServerMessage', () => {
  it('validates pong payloads', () => {
    const res = parseServerMessage(makeEnvelope('pong', { seq: 1, clientTs: 10, serverTs: 20 }));
    expect(res.ok).toBe(true);
  });

  it('rejects unknown server events', () => {
    expect(parseServerMessage({ v: PROTOCOL_VERSION, t: 'nope', payload: {} }).ok).toBe(false);
  });
});

describe('names', () => {
  it('normalizes whitespace, invisible chars and NFC', () => {
    expect(normalizeName('  Ada\u200B   Lovelace  ')).toBe('Ada Lovelace');
    expect(normalizeName('Jose\u0301')).toBe('José');
  });

  it('validates length and character set', () => {
    expect(validateDisplayName('A')).toMatchObject({ ok: false });
    expect(validateDisplayName('A'.repeat(21))).toMatchObject({ ok: false });
    expect(validateDisplayName('<script>x</script>')).toMatchObject({ ok: false });
    expect(validateDisplayName('Priya Patel')).toMatchObject({ ok: true, name: 'Priya Patel' });
    expect(validateDisplayName('राहुल')).toMatchObject({ ok: true });
  });

  it('folds case and diacritics for duplicate detection', () => {
    expect(nameKey('José')).toBe(nameKey('JOSE'));
    expect(nameKey('Priya')).toBe(nameKey('priya'));
  });

  it('generates unique variants', () => {
    const used = new Set([nameKey('Ada'), nameKey('Ada 2')]);
    expect(uniqueName('Ada', used).name).toBe('Ada 3');
  });
});

describe('rng', () => {
  it('is deterministic per seed', () => {
    const a = createRng(7);
    const b = createRng(7);
    const seqA = [a.next(), a.next(), a.next()];
    expect(seqA).toEqual([b.next(), b.next(), b.next()]);
  });

  it('shuffles deterministically without mutating the input', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const s1 = shuffle(createRng(3), input);
    const s2 = shuffle(createRng(3), input);
    expect(s1).toEqual(s2);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...s1].sort((x, y) => x - y)).toEqual(input);
  });
});
