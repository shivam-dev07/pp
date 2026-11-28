/**
 * Bluff — text handling: normalization and near-duplicate detection (P5 task 1).
 *
 * These are pure functions so they can be unit-tested exhaustively before the phase machine exists,
 * and so the same code decides "is this too close to the truth?" for every path (a player's own
 * submission, an auto-filled placeholder, and the optional moderation queue).
 *
 * The comparison is deliberately forgiving in one direction only: two spellings of the same answer
 * must collide, but two genuinely different answers must not. A filter that is too eager rejects
 * creative play ("too close to the truth"); one that is too lax lets a player submit the truth
 * verbatim and farm the +1000 for free.
 */

/** Longest allowed fake answer, in code points (the spec says 60 characters). */
export const MAX_ANSWER_LENGTH = 60;

/**
 * Folds a string to its comparison form: Unicode NFKD, case-folded, accents and combining marks
 * removed, punctuation and symbols dropped, whitespace collapsed.
 *
 * Two details matter and were both wrong on the first attempt:
 *  - Removing a mark must not leave a gap. `\p{Diacritic}` misses marks that are not classified as
 *    diacritics (the Devanagari virama U+094D is one), so the whole `\p{M}` *category* is stripped.
 *  - Dropping punctuation must not create a word break. "e.g." must fold to "eg", not "e g", or the
 *    same answer written two ways compares as different. Punctuation is therefore deleted, while
 *    the whitespace it may have been standing in for is handled by the collapse step.
 */
export function normalizeAnswer(raw: string): string {
  return (
    raw
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      // Apostrophes join ("don't" -> "dont"); everything else punctuation-like is removed too, and
      // any resulting run of whitespace is collapsed at the end.
      .replace(/[\p{P}\p{S}]+/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** Tokens of the normalized form, for the overlap measure. */
export function tokenize(raw: string): string[] {
  const normalized = normalizeAnswer(raw);
  return normalized.length === 0 ? [] : normalized.split(' ');
}

/** Levenshtein distance, iterative with a single row (O(min(n,m)) memory). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  // Iterate so the row is as short as possible.
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let previous = Array.from({ length: short.length + 1 }, (_, i) => i);
  for (let j = 1; j <= long.length; j++) {
    const current = [j];
    for (let i = 1; i <= short.length; i++) {
      const substitution = (previous[i - 1] ?? 0) + (short[i - 1] === long[j - 1] ? 0 : 1);
      const insertion = (previous[i] ?? 0) + 1;
      const deletion = (current[i - 1] ?? 0) + 1;
      current[i] = Math.min(substitution, insertion, deletion);
    }
    previous = current;
  }
  return previous[short.length] ?? 0;
}

/** Share of tokens the two strings have in common, 0..1 (Jaccard over token sets). */
export function tokenOverlap(a: string, b: string): number {
  const left = new Set(tokenize(a));
  const right = new Set(tokenize(b));
  if (left.size === 0 && right.size === 0) return 1;
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared++;
  return shared / (left.size + right.size - shared);
}

/**
 * Thresholds for "too close to the truth".
 *
 * Short answers only need a small edit distance to be wrong: "Goa" vs "Goa " is identical after
 * normalization, while "Goa" vs "Gow" is one edit but a different place. Long answers can differ by
 * a couple of characters and still be the same answer. The distance bound therefore scales with
 * length, and token overlap catches reorderings ("Bandra, Mumbai" vs "Mumbai, Bandra") that an edit
 * distance rates as very different.
 */
export function isTooCloseToTruth(candidate: string, truth: string): boolean {
  const left = normalizeAnswer(candidate);
  const right = normalizeAnswer(truth);
  if (left.length === 0) return false;
  if (left === right) return true;
  // A substring of the truth that is most of the truth is the truth with words dropped. The 3-code-
  // point floor keeps "Taj" (a real, if trivial, guess) from being rejected as "too close" while
  // still catching a truth that was merely trimmed.
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  if (shorter.length >= 3 && longer.includes(shorter) && shorter.length / longer.length >= 0.6) {
    return true;
  }
  // Dropping a whole word: "mahal" alone is the truth with half of it removed, and the substring
  // rule above cannot see that because the fragment is not a prefix or a suffix.
  const shortTokens = new Set(tokenize(shorter));
  const longTokens = tokenize(longer);
  if (longTokens.length >= 2 && shortTokens.size >= 1) {
    const covered = longTokens.filter((token) => shortTokens.has(token)).length;
    if (covered === longTokens.length) return true;
  }
  const longest = Math.max(left.length, right.length);
  const allowed = longest <= 5 ? 1 : longest <= 12 ? 2 : 3;
  if (editDistance(left, right) <= allowed) return true;
  // Reordered multi-word answers: same tokens in another order.
  return tokenOverlap(left, right) >= 0.8 && tokenize(left).length >= 2;
}

/**
 * Truncates to `MAX_ANSWER_LENGTH` **code points**, not UTF-16 units, so an emoji or a Devanagari
 * cluster is never cut in half into an invalid sequence.
 */
export function clampAnswer(raw: string, max = MAX_ANSWER_LENGTH): string {
  const points = Array.from(raw);
  return points.length <= max ? raw : points.slice(0, max).join('');
}

/** Why a submitted answer was refused, or `null` when it is acceptable. */
export type AnswerProblem = 'empty' | 'too_long' | 'too_close' | 'blocked';

/**
 * Validates one fake answer against the round's truth.
 *
 * The character limit is *not* enforced by truncation here: silently shortening a player's answer
 * would post something they did not write. The client counter prevents the case; the server refuses
 * it (the caller clamps only for auto-generated placeholders, which are ours to shorten).
 */
export function checkAnswer(
  raw: string,
  truth: string,
  opts: { blocked?: boolean } = {},
): AnswerProblem | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return 'empty';
  if (Array.from(trimmed).length > MAX_ANSWER_LENGTH) return 'too_long';
  if (opts.blocked === true) return 'blocked';
  if (isTooCloseToTruth(trimmed, truth)) return 'too_close';
  return null;
}
