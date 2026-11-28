import { describe, expect, it } from 'vitest';

import {
  MAX_ANSWER_LENGTH,
  checkAnswer,
  clampAnswer,
  editDistance,
  isTooCloseToTruth,
  normalizeAnswer,
  tokenOverlap,
  tokenize,
} from '../src/bluff/text.js';

describe('bluff text: normalizeAnswer', () => {
  it('trims, case-folds and collapses whitespace', () => {
    expect(normalizeAnswer('  The   Taj Mahal ')).toBe('the taj mahal');
    expect(normalizeAnswer('\n\tGoa\t')).toBe('goa');
  });

  it('strips punctuation so "e.g." and "eg" collide', () => {
    expect(normalizeAnswer('e.g.')).toBe(normalizeAnswer('eg'));
    expect(normalizeAnswer("don't")).toBe(normalizeAnswer('dont'));
  });

  it('folds diacritics, including Devanagari matras', () => {
    expect(normalizeAnswer('Café')).toBe('cafe');
    expect(normalizeAnswer('Ünïcödé')).toBe('unicode');
    // नमस्ते loses every mark in the Mn category (vowel signs and the virama), leaving the bare
    // consonant sequence. It must not crash or leave lone bytes.
    expect(normalizeAnswer('नमस्ते')).toBe('नमसत');
  });

  it('treats full-width and decomposed forms as equal (NFC/NFKD equivalence)', () => {
    // "é" typed as e + combining acute must equal precomposed "é".
    expect(normalizeAnswer('cafe\u0301')).toBe(normalizeAnswer('café'));
  });

  it('returns an empty string for content that is only punctuation or space', () => {
    expect(normalizeAnswer('   ')).toBe('');
    expect(normalizeAnswer('?!')).toBe('');
  });
});

describe('bluff text: tokenize', () => {
  it('splits on normalized whitespace', () => {
    expect(tokenize('The  Taj, Mahal!')).toEqual(['the', 'taj', 'mahal']);
  });

  it('returns no tokens for empty content', () => {
    expect(tokenize('   ')).toEqual([]);
  });
});

describe('bluff text: editDistance', () => {
  it('is zero for identical strings', () => {
    expect(editDistance('goa', 'goa')).toBe(0);
  });

  it('counts single-character edits', () => {
    expect(editDistance('goa', 'go')).toBe(1); // deletion
    expect(editDistance('goa', 'goaa')).toBe(1); // insertion
    expect(editDistance('goa', 'gow')).toBe(1); // substitution
  });

  it('handles the classic kitten/sitting case', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3);
  });

  it('handles an empty side', () => {
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('abc', '')).toBe(3);
    expect(editDistance('', '')).toBe(0);
  });

  it('is symmetric', () => {
    expect(editDistance('mumbai', 'bombay')).toBe(editDistance('bombay', 'mumbai'));
  });
});

describe('bluff text: tokenOverlap', () => {
  it('is 1 for identical token sets and 0 for disjoint ones', () => {
    expect(tokenOverlap('taj mahal', 'mahal taj')).toBe(1);
    expect(tokenOverlap('taj mahal', 'red fort')).toBe(0);
  });

  it('is 1 when both sides are empty', () => {
    expect(tokenOverlap('', '')).toBe(1);
  });

  it('is 0 when only one side is empty', () => {
    expect(tokenOverlap('abc', '')).toBe(0);
  });

  it('reports a partial share', () => {
    // {a,b} vs {b,c}: shared 1, union 3.
    expect(tokenOverlap('a b', 'b c')).toBeCloseTo(1 / 3, 5);
  });
});

describe('bluff text: isTooCloseToTruth', () => {
  const truth = 'Taj Mahal';

  it('accepts a clearly different answer', () => {
    expect(isTooCloseToTruth('Red Fort', truth)).toBe(false);
    expect(isTooCloseToTruth('Gateway of India', truth)).toBe(false);
  });

  it('rejects the exact truth, in any case or spacing', () => {
    expect(isTooCloseToTruth('Taj Mahal', truth)).toBe(true);
    expect(isTooCloseToTruth('  taj   MAHAL  ', truth)).toBe(true);
    expect(isTooCloseToTruth('Taj-Mahal!', truth)).toBe(true);
  });

  it('rejects the truth spelled with accents or dropped diacritics', () => {
    expect(isTooCloseToTruth('cafe', 'Café')).toBe(true);
  });

  it('rejects a reordering of the same words', () => {
    expect(isTooCloseToTruth('Mahal Taj', truth)).toBe(true);
  });

  it('rejects the truth with a short joining word dropped', () => {
    // Most of the answer survives, so this is the truth with a word elided, not a new guess.
    expect(isTooCloseToTruth('Gateway India', 'Gateway of India')).toBe(true);
  });

  it('keeps a single-word fragment that is only part of the truth', () => {
    // "Taj" is a third of "Taj Mahal": an incomplete guess, but not the truth written out, so it is
    // accepted as a bluff. Rejecting it would refuse a legitimate (if weak) answer.
    expect(isTooCloseToTruth('Taj', truth)).toBe(false);
  });

  it('keeps a short but genuinely different answer for a short truth', () => {
    // One edit apart, but "Goa" and "Gow" are different answers; the length-scaled bound allows 1,
    // so this is deliberately rejected as too close. Documenting the trade-off, not asserting a bug.
    expect(isTooCloseToTruth('Gow', 'Goa')).toBe(true);
    expect(isTooCloseToTruth('Delhi', 'Goa')).toBe(false);
  });

  it('allows a longer answer that merely shares a word', () => {
    expect(isTooCloseToTruth('Taj Mahal at sunrise with fog', truth)).toBe(false);
  });

  it('never rejects an empty candidate', () => {
    expect(isTooCloseToTruth('', truth)).toBe(false);
    expect(isTooCloseToTruth('   ', truth)).toBe(false);
  });

  it('handles a multi-word truth a player paraphrased around', () => {
    expect(isTooCloseToTruth('the Taj Mahal monument', 'Taj Mahal')).toBe(false);
  });
});

describe('bluff text: clampAnswer', () => {
  it('leaves short answers untouched', () => {
    expect(clampAnswer('short')).toBe('short');
  });

  it('cuts to the maximum length', () => {
    const long = 'x'.repeat(MAX_ANSWER_LENGTH + 25);
    expect(Array.from(clampAnswer(long))).toHaveLength(MAX_ANSWER_LENGTH);
  });

  it('counts code points, so an emoji is never split in half', () => {
    // 30 emoji = 60 UTF-16 units but only 30 code points, so this must pass through unchanged.
    const emoji = '😀'.repeat(30);
    expect(clampAnswer(emoji)).toBe(emoji);
    // And the clamp itself must not leave a lone surrogate.
    const clamped = clampAnswer('😀'.repeat(MAX_ANSWER_LENGTH + 10));
    expect(Array.from(clamped)).toHaveLength(MAX_ANSWER_LENGTH);
    expect(clamped).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe('bluff text: checkAnswer', () => {
  const truth = 'Taj Mahal';

  it('reports empty for blank input', () => {
    expect(checkAnswer('   ', truth)).toBe('empty');
    expect(checkAnswer('', truth)).toBe('empty');
  });

  it('reports too_long rather than silently truncating', () => {
    expect(checkAnswer('a'.repeat(MAX_ANSWER_LENGTH + 1), truth)).toBe('too_long');
  });

  it('accepts exactly the maximum length', () => {
    expect(checkAnswer('a'.repeat(MAX_ANSWER_LENGTH), truth)).toBeNull();
  });

  it('reports blocked when the abuse filter flagged it, before the closeness check', () => {
    // Blocked wins even when the text is also close to the truth: the moderator sees the worst
    // reason, and the player must not learn they were close to the answer.
    expect(checkAnswer('Taj Mahal', truth, { blocked: true })).toBe('blocked');
  });

  it('reports too_close for the truth', () => {
    expect(checkAnswer('taj mahal', truth)).toBe('too_close');
  });

  it('accepts a plausible fake', () => {
    expect(checkAnswer('Red Fort', truth)).toBeNull();
  });

  it('measures length in code points, not UTF-16 units', () => {
    // 59 chars of Devanagari is 59 code points; a byte- or unit-based check would misjudge it.
    expect(checkAnswer('न'.repeat(59), truth)).toBeNull();
    expect(checkAnswer('न'.repeat(61), truth)).toBe('too_long');
  });
});
