import { editDistance, foldText } from '../types.js';

/**
 * Survey answer matching (P6).
 *
 * Ordered cheapest-and-strictest first: exact text, alias, plural fold, then a narrow fuzzy pass.
 * The fuzzy pass is deliberately conservative — a false accept silently scores a wrong answer and
 * the only remedy is the facilitator's "accept as X", so a near-miss should reject.
 */

export type SurveyAnswer = {
  /** Stable id used by the wire and by "already revealed" tracking. */
  id: string;
  /** The board text shown to players. */
  text: string;
  /** Hidden survey points for this answer. */
  points: number;
  /** Accepted alternative spellings, including Hinglish romanisations. */
  aliases: string[];
};

export type MatchKind = 'exact' | 'alias' | 'plural' | 'fuzzy';

export type MatchResult = {
  /** Id of the matched answer, or `null` when nothing matched. */
  matched: string | null;
  kind: MatchKind | null;
  /** The matched answer itself, so the caller can score without a second lookup. */
  answer: SurveyAnswer | null;
};

const NO_MATCH: MatchResult = { matched: null, kind: null, answer: null };

/**
 * Normalises player input and answer text to a comparable key: folded case/diacritics/punctuation
 * via the shared `foldText`, which also collapses whitespace.
 */
export function normalizeAnswer(input: string): string {
  return foldText(input);
}

/**
 * Undoes one common plural form, or returns the input unchanged.
 *
 * Handles `-ies → -y`, `-es → ''` and `-s → ''`, but only where the result is still a plausible
 * word (at least 3 characters), so "bus" does not fold to "bu".
 */
export function singularize(word: string): string {
  if (word.length >= 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length >= 5 && word.endsWith('es')) return word.slice(0, -2);
  // `length >= 5` rather than 4: "bus" → "bu" is not a plural fold, it is a truncation.
  if (word.length >= 5 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Two strings are plural-equivalent when one singularizes to the other. */
function isPluralEquivalent(a: string, b: string): boolean {
  if (a === b) return false;
  return singularize(a) === singularize(b);
}

/**
 * Fuzzy threshold, from the spec: 1 edit for short strings, 2 for longer ones.
 *
 * "Short" is measured on the **answer** text, because that is the target the survey author chose;
 * a long guess against a short answer should not get the looser budget.
 */
export function fuzzyBudget(target: string): number {
  return target.length <= 5 ? 1 : 2;
}

/**
 * Whether a fuzzy match is allowed at all.
 *
 * Guards beyond raw distance, each aimed at a near-miss a survey actually sees:
 *  - a transposition ("chia" for "chai") is a genuine typo even though the first letter moves, so
 *    same-multiset input is accepted outright;
 *  - otherwise single-word strings must start with the same letter, so "Bat" never matches "Cat";
 *  - strings made only of digits are matched exactly, never fuzzily, because "43" and "42" are
 *    different survey answers rather than typos of each other.
 */
function fuzzyMatches(input: string, target: string): boolean {
  if (input.length === 0 || target.length === 0) return false;
  const budget = fuzzyBudget(target);
  if (Math.abs(input.length - target.length) > budget) return false;

  // Pure-numeric answers are never fuzzy: a digit change is a different answer.
  if (/^\d+$/u.test(target) || /^\d+$/u.test(input)) return false;

  // A transposition keeps every letter, just in a different order.
  if (sameLetters(input, target)) return true;

  const inputWords = input.split(' ');
  const targetWords = target.split(' ');
  // Only single-word-to-single-word comparisons get the first-letter rule; a two-word answer has
  // enough context that a differing first letter is still a plausible typo.
  if (inputWords.length === 1 && targetWords.length === 1) {
    if (!input.startsWith(target[0] ?? '')) return false;
  } else if (inputWords.length !== targetWords.length) {
    // Allow "NewDelhi" vs "New Delhi" by comparing the joined forms too.
    const joinedDistance = editDistance(inputWords.join(''), targetWords.join(''), budget);
    return joinedDistance <= budget;
  }

  return editDistance(input, target, budget) <= budget;
}

/** True when `a` and `b` contain exactly the same characters (a transposition or anagram). */
/** True when `a` and `b` contain exactly the same characters (a transposition or an anagram). */
function sameLetters(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  // `Array.from` iterates code points, so a surrogate pair or a Devanagari cluster is never split in
  // half — spreading would break Hinglish answers that contain them.
  const sortChars = (value: string): string =>
    Array.from(value)
      .sort((x, y) => x.localeCompare(y))
      .join('');
  return sortChars(a) === sortChars(b);
}

/**
 * Matches one input against a board of answers.
 *
 * `revealed` holds ids already taken; those answers are skipped so a repeated guess cannot be
 * scored twice. Selection order is exact → alias → plural → fuzzy, and within each tier the first
 * answer in board order wins, which keeps the result deterministic for the tests and for replays.
 */
export function matchAnswer(
  input: string,
  answers: readonly SurveyAnswer[],
  revealed: ReadonlySet<string> = new Set(),
): MatchResult {
  const normalized = normalizeAnswer(input);
  if (normalized.length === 0) return NO_MATCH;

  const available = answers.filter((a) => !revealed.has(a.id));

  // 1. Exact board text.
  for (const answer of available) {
    if (normalizeAnswer(answer.text) === normalized) {
      return { matched: answer.id, kind: 'exact', answer };
    }
  }

  // 2. A listed alias.
  for (const answer of available) {
    if (answer.aliases.some((alias) => normalizeAnswer(alias) === normalized)) {
      return { matched: answer.id, kind: 'alias', answer };
    }
  }

  // 3. Plural / singular equivalence of the text or any alias.
  for (const answer of available) {
    const forms = [answer.text, ...answer.aliases].map(normalizeAnswer);
    if (forms.some((form) => isPluralEquivalent(normalized, form))) {
      return { matched: answer.id, kind: 'plural', answer };
    }
  }

  // 4. Conservative fuzzy pass.
  for (const answer of available) {
    const forms = [answer.text, ...answer.aliases].map(normalizeAnswer);
    if (forms.some((form) => fuzzyMatches(normalized, form))) {
      return { matched: answer.id, kind: 'fuzzy', answer };
    }
  }

  return NO_MATCH;
}
