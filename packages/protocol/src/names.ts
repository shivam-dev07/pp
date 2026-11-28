import { z } from 'zod';

import { LIMITS } from './constants.js';

/**
 * Display-name rules (Section P1 task 3). Names are user-visible on a big screen, so they are
 * restricted to a safe, readable character set and normalized for duplicate detection.
 */

/**
 * C0/C1 control chars, zero-width chars, bidi overrides/isolates and BOM. Stripping these is the
 * whole point of the rule, hence the justified disable (homoglyph / impersonation defence).
 */
export const CONTROL_AND_DIRECTIONAL = new RegExp(
  // eslint-disable-next-line no-control-regex -- deliberately matches control characters
  '[\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF]',
  'g',
);

/**
 * Letters, digits and combining marks. Marks are required for Indic scripts (Devanagari vowel
 * signs etc.) and for decomposed accents; without \p{M} every Hindi name would be rejected.
 */
const ALLOWED_NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '._-]*$/u;

export const displayNameSchema = z
  .string()
  .transform((raw) => normalizeName(raw))
  .pipe(
    z
      .string()
      .min(LIMITS.MIN_DISPLAY_NAME_LENGTH, 'Name is too short')
      .max(LIMITS.MAX_DISPLAY_NAME_LENGTH, 'Name is too long')
      .regex(ALLOWED_NAME, 'Name contains unsupported characters'),
  );

/** Trim, collapse whitespace, strip invisible/directional characters, NFC normalize. */
export function normalizeName(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(CONTROL_AND_DIRECTIONAL, '')
    .replace(/[\s\u00A0]+/g, ' ')
    .trim();
}

/** Case/diacritic-folded key used to detect duplicate names in a room. */
export function nameKey(name: string): string {
  return normalizeName(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

export type NameValidation =
  { ok: true; name: string; key: string } | { ok: false; code: 'NAME_INVALID'; message: string };

export function validateDisplayName(raw: unknown): NameValidation {
  const parsed = displayNameSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'NAME_INVALID',
      message: parsed.error.issues[0]?.message ?? 'Invalid name',
    };
  }
  return { ok: true, name: parsed.data, key: nameKey(parsed.data) };
}

/** Picks a unique variant ("Ada 2", "Ada 3"...) given already-used keys, staying within the limit. */
export function uniqueName(
  base: string,
  usedKeys: ReadonlySet<string>,
): { name: string; key: string } {
  const safeBase = (normalizeName(base) || 'Player').slice(0, LIMITS.MAX_DISPLAY_NAME_LENGTH);
  let attempt = safeBase;
  let n = 2;
  while (usedKeys.has(nameKey(attempt))) {
    const suffix = ` ${n}`;
    attempt = `${safeBase.slice(0, LIMITS.MAX_DISPLAY_NAME_LENGTH - suffix.length)}${suffix}`;
    n += 1;
    if (n > 999) {
      const rand = ` ${Math.floor(Math.random() * 9999)}`;
      attempt = `${safeBase.slice(0, LIMITS.MAX_DISPLAY_NAME_LENGTH - rand.length)}${rand}`;
      break;
    }
  }
  return { name: attempt, key: nameKey(attempt) };
}
