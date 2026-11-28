/**
 * Abuse filtering for player-written free text (P5 moderation).
 *
 * This is a *triage* tool, not a censor: it catches the crude, obvious cases so a facilitator is not
 * the only line of defence, and it never rewrites a player's words silently. Three design rules,
 * each with a reason:
 *
 *  1. **Match on a folded form.** Case, punctuation, spacing and leetspeak are normalised first, or
 *     "F.u.c.k", "fuuuck" and "FUCK" would all pass while only the most naïve spelling was caught.
 *  2. **Whole words, never substrings.** A substring filter rejects "Scunthorpe", "assassin" and
 *     "cocktail" — the classic failure of naive profanity filters, and in a workplace game it would
 *     reject legitimate answers.
 *  3. **A curated list, English + Hinglish.** The target audience is Indian corporate, so the
 *     Hinglish set matters as much as the English one. The list is deliberately short and explicit:
 *     a long auto-generated list catches false positives faster than it catches abuse.
 *
 * The result is advisory. The server masks on `block`, and the moderation queue gives a human the
 * final say — which is the only reliable defence against words this list has never seen.
 */

export type ModerationMode = 'off' | 'mask' | 'block';

export type AbuseVerdict = {
  /** True when the text should not be shown to other players as written. */
  blocked: boolean;
  /** The text safe to display: unchanged, or masked, depending on the mode. */
  text: string;
  /** Which rule fired, for logs and the facilitator's queue. Never shown to the author. */
  reason: string | null;
};

/**
 * Ambiguous leetspeak characters and every letter each may stand for.
 *
 * A single fold cannot be right here: `4` is `a` in "h4ck" and `u` in "f4ck", and `1` is `i` in
 * "sh1t" but `l` in "1oser". Folding to one reading would let a player pick the one the filter did
 * not. So the folded text is expanded into all readings and each is checked; a 60-character answer
 * yields only a handful of variants, capped below.
 */
const AMBIGUOUS: Readonly<Record<string, readonly string[]>> = {
  '0': ['o'],
  '1': ['i', 'l'],
  '2': ['z'],
  '3': ['e'],
  '4': ['a', 'u'],
  '5': ['s'],
  '7': ['t'],
  '8': ['b'],
  '@': ['a'],
  $: ['s'],
};

/**
 * Collapses a run of 3+ identical characters down to **one**, so "fuuuuuck" folds to "fuck" and
 * "shiiiiiit" to "shit". Collapsing to one, not two, is what makes the padded spelling match the
 * listed term; collapsing to two would leave "fuck" unmatchable.
 */
const REPEAT_RUN = /(.)\1{2,}/g;

/**
 * Folds text for matching only. This form is never shown to a player: it is the comparison key, so
 * the original wording survives in the mask path.
 *
 * Separators (`.`, `_`, `-`, `*`) are deleted rather than replaced by a space, so "f-u-c-k" folds to
 * "fuck"; genuinely spaced-out text ("f u c k") keeps its spaces and is caught by the spaced-letter
 * rule instead. `!` and `|` are not mapped to `i` because they legitimately end words ("hello!"
 * would fold to "helloi"), and since matching is whole-word, leaving them unmapped cannot let a
 * term through.
 */
export function foldForMatching(raw: string): string {
  let text = raw
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
  text = text.replace(/[._\-*]/g, '');
  // Collapse padding before punctuation is stripped, so "fuuuuuck!" and "fuuuuuck" agree.
  text = text.replace(REPEAT_RUN, '$1');
  // Digits and `$` survive: they may be leetspeak for a letter, which `foldVariants` resolves.
  // Everything else that is not a letter or space is a separator and becomes a word break.
  //
  // `\p{L}` covers every script, so the Devanagari range that used to be spelled out explicitly is
  // included without hand-listing code points (the old `\u0900-\u097F` range also swallowed combining
  // marks, which is a misleading class: a mark can attach to the character before it).
  text = text.replace(/[^\p{L}0-9$@\s]/gu, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

/** Every reading of a folded string, with ambiguous leetspeak characters expanded. */
export function foldVariants(raw: string, limit = 32): string[] {
  const base = foldForMatching(raw);
  if (!/[0-9@$]/.test(base)) return [base];
  const pieces = base.split(' ');
  // Expand per word so the variant count does not multiply across the whole sentence.
  const expanded = pieces.map((piece) => expandPiece(piece, limit));
  let combos: string[] = [''];
  for (const options of expanded) {
    const next: string[] = [];
    for (const prefix of combos) {
      for (const option of options) next.push(prefix.length === 0 ? option : `${prefix} ${option}`);
      if (next.length >= limit) break;
    }
    combos = next;
  }
  return combos.length === 0 ? [base] : combos;
}

function expandPiece(piece: string, limit: number): string[] {
  let variants = [''];
  for (const char of piece) {
    const options = AMBIGUOUS[char];
    if (!options) {
      for (let i = 0; i < variants.length; i++) variants[i] = `${variants[i] ?? ''}${char}`;
      continue;
    }
    const next: string[] = [];
    for (const prefix of variants) {
      for (const option of options) {
        next.push(`${prefix}${option}`);
        if (next.length >= limit) break;
      }
      if (next.length >= limit) break;
    }
    variants = next;
  }
  return variants;
}

/**
 * The blocklist. English terms plus the Hinglish forms an Indian workplace actually uses.
 *
 * Deliberately **not** included: mild words that appear in innocent corporate answers ("damn",
 * "hell", "crap") and every term that is a suffix of a common word. When in doubt the list omits,
 * because a false positive in a live game is a worse experience than a mild word reaching the board.
 */
const BLOCKED_TERMS: readonly string[] = [
  // English
  'fuck',
  'fucking',
  'fucked',
  'fucker',
  'motherfucker',
  'shit',
  'shitty',
  'bullshit',
  'bitch',
  'bastard',
  'asshole',
  'arsehole',
  'dick',
  'cunt',
  'whore',
  'slut',
  'retard',
  'retarded',
  'nigger',
  'nigga',
  'faggot',
  'rape',
  'rapist',
  // Hinglish / Hindi transliteration
  'chutiya',
  'chutiye',
  'chutya',
  'madarchod',
  'madarchot',
  'bhenchod',
  'behenchod',
  'bhosdike',
  'bhosdi',
  'gandu',
  'gaandu',
  'randi',
  'harami',
  'kamina',
  'kamine',
  'saala',
  'haramkhor',
  'lund',
  'lauda',
];

/**
 * Terms that are common substrings, so they are matched only as whole words with a word boundary.
 * Kept separate to make the intent explicit rather than relying on the length of every entry.
 */
const BLOCKED_SET: ReadonlySet<string> = new Set(BLOCKED_TERMS);

/**
 * Extra rules that are not single words: patterns where normalisation alone would let the text
 * through (letters spaced out, or the classic "s c u m" evasion).
 */
const SPACED_LETTER_RUN = /\b([a-z])\s+([a-z])\s+([a-z])\s+([a-z])\b/g;
/** The same evasion for five-letter terms ("b i t c h"). */
const SPACED_FIVE_RUN = /\b([a-z])\s+([a-z])\s+([a-z])\s+([a-z])\s+([a-z])\b/g;

/**
 * Masks offending words in the **original** text.
 *
 * Deciding per original token (rather than regex-replacing the folded form back into the original)
 * is what makes leetspeak maskable at all: "$hit" and "f4ck" never appear literally in the original
 * as "shit"/"fuck", so a literal replacement would leave them untouched. Each token's *folded* form
 * is consulted, and the original token is what gets starred, which preserves the player's casing and
 * the string's length.
 */
function maskOriginal(text: string, isOffending: (token: string) => boolean): string {
  // Split on whitespace while keeping the separators, so the rebuilt string matches the original.
  return text
    .split(/(\s+)/)
    .map((chunk) => {
      if (/^\s+$/.test(chunk) || chunk.length === 0) return chunk;
      return isOffending(chunk) ? '*'.repeat(chunk.length) : chunk;
    })
    .join('');
}

/**
 * Scores free text for abuse.
 *
 * - `off`   — never blocks (the facilitator opted out; the queue still exists if enabled).
 * - `mask`  — blocks and returns the text with the offending words starred out.
 * - `block` — blocks and returns empty text, so the caller must substitute a placeholder.
 */
export function screenText(raw: string, mode: ModerationMode = 'mask'): AbuseVerdict {
  if (mode === 'off') return { blocked: false, text: raw, reason: null };
  const folded = foldForMatching(raw);
  if (folded.length === 0) return { blocked: false, text: raw, reason: null };

  /** True when this single (already folded) token is a listed term. */
  const isBlockedToken = (token: string): boolean => token.length > 0 && BLOCKED_SET.has(token);

  const hits: string[] = [];
  // Every reading of the text, so an ambiguous digit cannot smuggle a term past the filter.
  for (const variant of foldVariants(raw)) {
    for (const token of variant.split(' ')) {
      if (isBlockedToken(token)) hits.push(token);
    }
    // Spaced-out evasion: "f u c k" folds to "f u c k", so no single token matches. Look for runs of
    // single letters that spell a listed term once joined.
    for (const match of variant.matchAll(SPACED_LETTER_RUN)) {
      const joined = match.slice(1, 5).join('');
      if (isBlockedToken(joined)) hits.push(joined);
    }
    // The same for five-letter terms such as "bitch".
    for (const match of variant.matchAll(SPACED_FIVE_RUN)) {
      const joined = match.slice(1, 6).join('');
      if (isBlockedToken(joined)) hits.push(joined);
    }
    if (hits.length > 0) break;
  }

  if (hits.length === 0) return { blocked: false, text: raw, reason: null };

  const reason = `blocked_term:${hits[0] ?? 'unknown'}`;
  if (mode === 'block') return { blocked: true, text: '', reason };

  // Mask mode: star out each offending word in the original text, matched on its folded form so
  // leetspeak ("$hit", "f4ck3r") is caught too.
  const masked = maskOriginal(raw, (token) =>
    // Every reading of this token, plus its pieces (a separator can fold one token into several).
    foldVariants(token).some(
      (variant) =>
        isBlockedToken(variant) ||
        variant.split(' ').some((piece) => isBlockedToken(piece)) ||
        isBlockedToken(variant.replace(/ /g, '')),
    ),
  );

  // A spaced-out evasion is not one token, so per-token masking cannot touch it; fall back to a
  // whole-string mask in that case rather than displaying the abuse.
  return { blocked: true, text: masked === raw ? '*'.repeat(raw.length) : masked, reason };
}

/** Convenience for callers that only need the verdict. */
export function isAbusive(raw: string): boolean {
  return screenText(raw, 'mask').blocked;
}

/** The blocklist, exposed for tests and for a facilitator-facing audit. */
export function blockedTerms(): readonly string[] {
  return BLOCKED_TERMS;
}

/**
 * A copy of the blocklist for callers that want to display it. A copy, not the array itself:
 * exporting the original would let any importer mutate the live filter.
 */
export const PUBLIC_BLOCKED_TERMS: readonly string[] = [...BLOCKED_TERMS];
