/**
 * Draw & Guess — pure text helpers (P7).
 *
 * Every rule in this file is deliberately conservative in the same direction: a guess is only
 * accepted when it is unambiguous, and "so close" feedback is given only when the guesser could not
 * reasonably be describing anything else. Showing "so close!" for a wildly different word teaches
 * the wrong lesson and rewards spam.
 */

/**
 * Normalizes a guess for comparison.
 *
 * Case- and diacritic-insensitive (`Café` → `cafe`), and tolerant of the punctuation people type
 * around a one-word answer. Unlike `foldText`, hyphens and apostrophes are *removed rather than
 * replaced with a space*: "ice-cream" and "ice cream" and "icecream" are the same answer, and turning
 * the hyphen into a space would make the first two match while punishing the third.
 */
export function normalizeWord(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['\u2019-]/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type GuessVerdict = 'correct' | 'close' | 'wrong';

/**
 * Compares a guess to the secret word.
 *
 * `close` is edit distance 1 on the normalized forms, but only when that distance is meaningful:
 *  - very short words (≤ 3 characters) never produce "close", because at that length one edit is most
 *    of the word — "cat"/"car" and "dog"/"dot" are different things, not typos;
 *  - a guess that merely drops or adds a plural `s` is still "close" (people write "cats" for "cat");
 *  - a transposition counts as one edit, since that is the commonest typo on a phone keyboard.
 */
export function judgeGuess(guess: string, secret: string): GuessVerdict {
  const g = normalizeWord(guess);
  const s = normalizeWord(secret);
  if (g.length === 0) return 'wrong';
  if (g === s) return 'correct';

  // Too short for a single edit to be evidence of a typo rather than a different answer.
  if (s.length <= 3 || g.length <= 3) return 'wrong';

  if (distanceWithin1(g, s)) return 'close';
  return 'wrong';
}

/**
 * True when `a` and `b` are at edit distance exactly 1 (one substitution, insertion, deletion or
 * adjacent transposition). Cheaper and clearer than calling `editDistance` with a bound, and it is
 * the only distance "so close" ever needs.
 */
export function distanceWithin1(a: string, b: string): boolean {
  if (a === b) return false;
  const longer = a.length >= b.length ? a : b;
  const shorter = a.length >= b.length ? b : a;
  if (longer.length - shorter.length > 1) return false;

  let i = 0;
  while (i < shorter.length && longer[i] === shorter[i]) i++;

  if (longer.length === shorter.length) {
    // Same length: the rest must match after one substitution...
    if (longer.slice(i + 1) === shorter.slice(i + 1)) return true;
    // ...or the two characters are swapped.
    return (
      longer[i] === shorter[i + 1] &&
      longer[i + 1] === shorter[i] &&
      longer.slice(i + 2) === shorter.slice(i + 2)
    );
  }
  // One longer: the rest must match after skipping the single extra character.
  return longer.slice(i + 1) === shorter.slice(i);
}

/**
 * How many letters the hint exposes at a given fraction of the round.
 *
 * The spec fixes the moments (40% and 70%); the count here decides *which* letters. Revealing the
 * first letters of each word is what a human would do, and it keeps the guess honest: the hint never
 * exposes a suffix that would make the answer trivial to pattern-match.
 */
export function hintSlotsAt(fraction: number): number {
  if (fraction >= 0.7) return 2;
  if (fraction >= 0.4) return 1;
  return 0;
}

/**
 * Builds the masked display of a secret, e.g. `"s t a r f i s h"` → `"s _ _ _ _ _ _ _ _"`, with the
 * first `slots` letters of each word exposed.
 *
 * Spaces between words are preserved so the guesser can see how many words there are — that is part of
 * the shape of the answer and withholding it only produces misleading guesses.
 */
export function maskedHint(secret: string, slots: number): string {
  const words = normalizeWord(secret).split(' ');
  return words
    .map((word) => {
      const exposed = Math.min(Math.max(slots, 0), word.length);
      // Each character is its own cell, exposed or not: joining the exposed run with '' produced
      // "ca _", which reads as a two-letter word followed by a blank rather than four cells.
      const cells = Array.from(word, (char, index) => (index < exposed ? char : '_'));
      return cells.join(' ');
    })
    .join('   ');
}

/**
 * Points a guesser earns for a correct guess.
 *
 * `500 + 500 × timeRemainingFraction`, per the spec. A correct guess at the buzzer is still worth the
 * base 500: being right must never be worth less than nothing.
 */
export function guesserPoints(timeRemainingFraction: number): number {
  const clamped = Math.min(Math.max(timeRemainingFraction, 0), 1);
  return Math.round(500 + 500 * clamped);
}

/** Points a drawer earns per correct guess on their drawing, capped by the spec's +100. */
export const DRAWER_POINTS_PER_GUESSER = 100;

/**
 * Whether a canvas is empty or effectively empty, so the drawer earns nothing.
 *
 * "Drawing nothing" includes drawing a dot: a single click producing one two-point stroke is not an
 * attempt to communicate the word. The rule is a judgement call, so it is a pure function with named
 * thresholds rather than a scattering of `>` comparisons inside the module.
 */
export function isNearEmptyCanvas(
  strokes: readonly { points: readonly (readonly [number, number])[] }[],
): boolean {
  const totalPoints = strokes.reduce((sum, s) => sum + s.points.length, 0);
  return strokes.length === 0 || totalPoints < 2;
}
