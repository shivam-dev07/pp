import { describe, expect, it } from 'vitest';

import {
  DRAWER_POINTS_PER_GUESSER,
  distanceWithin1,
  guesserPoints,
  hintSlotsAt,
  isNearEmptyCanvas,
  judgeGuess,
  maskedHint,
  normalizeWord,
} from '../src/draw/text.js';

describe('normalizeWord', () => {
  it('folds case', () => {
    expect(normalizeWord('StArFiSh')).toBe('starfish');
  });

  it('strips diacritics', () => {
    expect(normalizeWord('Café')).toBe('cafe');
    expect(normalizeWord('naïve')).toBe('naive');
    expect(normalizeWord('München')).toBe('munchen');
  });

  it('removes hyphens and apostrophes rather than replacing them with spaces', () => {
    // "ice-cream", "ice cream" and "icecream" all describe the same thing; only treating the hyphen
    // as nothing (instead of as a space) makes the third one match too.
    expect(normalizeWord('ice-cream')).toBe('icecream');
    expect(normalizeWord("chef's hat")).toBe('chefs hat');
    expect(normalizeWord('ice cream')).toBe('ice cream');
  });

  it('treats typographic apostrophes like plain ones', () => {
    expect(normalizeWord('chef\u2019s hat')).toBe(normalizeWord("chef's hat"));
  });

  it('collapses whitespace and trims', () => {
    expect(normalizeWord('  hot   air   balloon  ')).toBe('hot air balloon');
  });

  it('drops surrounding punctuation people type', () => {
    expect(normalizeWord('starfish!')).toBe('starfish');
    expect(normalizeWord('"lighthouse"')).toBe('lighthouse');
    expect(normalizeWord('(anchor)')).toBe('anchor');
  });

  it('returns an empty string for input with no letters or digits', () => {
    expect(normalizeWord('!!!')).toBe('');
    expect(normalizeWord('   ')).toBe('');
  });
});

describe('distanceWithin1', () => {
  it('accepts one substitution', () => {
    expect(distanceWithin1('starfish', 'starfisj')).toBe(true);
  });

  it('accepts one deletion', () => {
    expect(distanceWithin1('starfish', 'starfsh')).toBe(true);
  });

  it('accepts one insertion', () => {
    expect(distanceWithin1('starfsh', 'starfish')).toBe(true);
  });

  it('accepts an adjacent transposition', () => {
    expect(distanceWithin1('lighthouse', 'lighhtouse')).toBe(true);
  });

  it('rejects two substitutions', () => {
    // `stxrfjsh` vs `starfish`: positions 2 and 5 both differ.
    expect(distanceWithin1('starfish', 'stxrfjsh')).toBe(false);
    expect(distanceWithin1('starfish', 'xtxrfisx')).toBe(false);
  });

  it('rejects a length difference over one', () => {
    expect(distanceWithin1('cat', 'cats')).toBe(true);
    expect(distanceWithin1('cat', 'catsy')).toBe(false);
  });

  it('rejects identical strings (zero edits is not one edit)', () => {
    expect(distanceWithin1('starfish', 'starfish')).toBe(false);
  });

  it('rejects an unrelated word of the same length', () => {
    expect(distanceWithin1('starfish', 'farmhand')).toBe(false);
  });
});

describe('judgeGuess', () => {
  it('accepts the exact word regardless of case and accents', () => {
    expect(judgeGuess('STARFISH', 'starfish')).toBe('correct');
    expect(judgeGuess('cafe', 'Café')).toBe('correct');
  });

  it('accepts a multi-word answer typed with different spacing', () => {
    expect(judgeGuess('  hot  air balloon ', 'hot air balloon')).toBe('correct');
  });

  it('calls a one-letter typo close', () => {
    expect(judgeGuess('starfisj', 'starfish')).toBe('close');
  });

  it('calls a plural variant close, not correct', () => {
    // It is not the answer, but it is unambiguous what was meant, so the feedback must say so.
    expect(judgeGuess('cats', 'cat')).toBe('wrong');
    expect(judgeGuess('lighthouses', 'lighthouse')).toBe('close');
  });

  it('never says close for a three-letter or shorter answer', () => {
    // At this length a single edit is most of the word, so "car" for "cat" is a different answer.
    expect(judgeGuess('car', 'cat')).toBe('wrong');
    expect(judgeGuess('dot', 'dog')).toBe('wrong');
    expect(judgeGuess('be', 'bee')).toBe('wrong');
  });

  it('never says close for an unrelated word', () => {
    expect(judgeGuess('anchor', 'starfish')).toBe('wrong');
  });

  it('treats empty and punctuation-only guesses as wrong', () => {
    expect(judgeGuess('', 'starfish')).toBe('wrong');
    expect(judgeGuess('   ', 'starfish')).toBe('wrong');
    expect(judgeGuess('!!!', 'starfish')).toBe('wrong');
  });

  it('does not reveal anything by distinguishing close from correct for a secret guesser cannot see', () => {
    // A guesser hammering random single-letter edits should not accidentally land on "correct".
    const secret = 'lighthouse';
    expect(judgeGuess('beacon', secret)).not.toBe('correct');
    expect(judgeGuess('lighthouse2', secret)).toBe('close');
  });
});

describe('hintSlotsAt', () => {
  it('reveals nothing early in the round', () => {
    expect(hintSlotsAt(0)).toBe(0);
    expect(hintSlotsAt(0.39)).toBe(0);
  });

  it('reveals one letter from 40%', () => {
    expect(hintSlotsAt(0.4)).toBe(1);
    expect(hintSlotsAt(0.69)).toBe(1);
  });

  it('reveals two letters from 70%', () => {
    expect(hintSlotsAt(0.7)).toBe(2);
    expect(hintSlotsAt(1)).toBe(2);
  });
});

describe('maskedHint', () => {
  it('hides every letter when no slots are due', () => {
    expect(maskedHint('cat', 0)).toBe('_ _ _');
  });

  it('exposes the first letter of a word', () => {
    expect(maskedHint('cat', 1)).toBe('c _ _');
  });

  it('exposes the first two letters', () => {
    expect(maskedHint('cat', 2)).toBe('c a _');
  });

  it('never exposes more letters than the word has', () => {
    expect(maskedHint('ox', 2)).toBe('o x');
    expect(maskedHint('ox', 5)).toBe('o x');
  });

  it('keeps the word count visible for multi-word answers', () => {
    const hint = maskedHint('hot air balloon', 1);
    expect(hint).toBe('h _ _   a _ _   b _ _ _ _ _ _');
  });

  it('normalizes the secret before masking, so accents do not leak the answer', () => {
    expect(maskedHint('Café', 0)).toBe('_ _ _ _');
    expect(maskedHint('Café', 1)).toBe('c _ _ _');
  });

  it('handles a negative slot count as zero', () => {
    expect(maskedHint('cat', -1)).toBe('_ _ _');
  });
});

describe('guesserPoints', () => {
  it('gives the maximum for an instant correct guess', () => {
    expect(guesserPoints(1)).toBe(1000);
  });

  it('gives the base 500 at the buzzer', () => {
    expect(guesserPoints(0)).toBe(500);
  });

  it('interpolates linearly', () => {
    expect(guesserPoints(0.5)).toBe(750);
  });

  it('clamps out-of-range fractions instead of inventing points', () => {
    expect(guesserPoints(1.5)).toBe(1000);
    expect(guesserPoints(-2)).toBe(500);
  });

  it('never awards less than the base for a correct guess', () => {
    for (const f of [0, 0.01, 0.1, 0.99, 1]) {
      expect(guesserPoints(f)).toBeGreaterThanOrEqual(500);
    }
  });
});

describe('DRAWER_POINTS_PER_GUESSER', () => {
  it('is the spec value of 100', () => {
    expect(DRAWER_POINTS_PER_GUESSER).toBe(100);
  });
});

describe('isNearEmptyCanvas', () => {
  it('calls a canvas with no strokes empty', () => {
    expect(isNearEmptyCanvas([])).toBe(true);
  });

  it('calls a single painted dot empty', () => {
    // One click is not an attempt to communicate a word.
    expect(isNearEmptyCanvas([{ points: [[0.5, 0.5]] }])).toBe(true);
  });

  it('accepts a canvas with a real stroke', () => {
    expect(
      isNearEmptyCanvas([
        {
          points: [
            [0.1, 0.1],
            [0.9, 0.9],
          ],
        },
      ]),
    ).toBe(false);
  });

  it('accepts several single-point strokes only once they add up', () => {
    expect(isNearEmptyCanvas([{ points: [[0.1, 0.1]] }, { points: [[0.5, 0.5]] }])).toBe(false);
  });
});
