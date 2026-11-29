import type { Rng } from '@party/protocol';

import { COLLEAGUE_LIMITS, GENERIC_NAMES, type ColleagueEntry } from './config.js';

/**
 * Distractor selection for Guess the Colleague (P8).
 *
 * The invariant that matters: the four options shown for a colleague contain that colleague's name
 * once, and three *other* names, none of them duplicated. A duplicate makes the board ambiguous and
 * a repeated option makes a 4-way question into a 2-way one, so both are rejected by tests rather
 * than hoped for.
 */

export type QuestionOptions = {
  /** Exactly `COLLEAGUE_LIMITS.optionsPerQuestion` names, the answer somewhere among them. */
  names: string[];
  /** Index of the correct name within `names`. */
  answerIndex: number;
  /** True when padding from the generic pool was needed (fewer colleagues than options). */
  padded: boolean;
};

/**
 * Builds the name options for one colleague.
 *
 * Distractors are drawn from the *other* colleagues in the same event, so a subject never appears as
 * their own distractor. When the event is too small to fill four slots, the shortfall comes from the
 * generic pool — which is filtered against the names already chosen so padding cannot reintroduce a
 * duplicate either.
 */
export function buildOptions(
  subject: ColleagueEntry,
  all: readonly ColleagueEntry[],
  rng: Rng,
): QuestionOptions {
  const taken = new Set([subject.name.toLowerCase()]);

  const pool: string[] = [];
  for (const entry of all) {
    const key = entry.name.toLowerCase();
    if (taken.has(key)) continue;
    taken.add(key);
    pool.push(entry.name);
  }

  const shuffledPool = shuffle(rng, pool);
  const wanted = COLLEAGUE_LIMITS.optionsPerQuestion - 1;
  const distractors = shuffledPool.slice(0, wanted);

  let padded = false;
  if (distractors.length < wanted) {
    padded = true;
    const generics = shuffle(rng, [...GENERIC_NAMES]).filter(
      (name) => !taken.has(name.toLowerCase()),
    );
    for (const generic of generics) {
      if (distractors.length >= wanted) break;
      distractors.push(generic);
    }
  }

  // Last resort if the generic pool were ever smaller than the shortfall. Unreachable with the
  // current pool, but a 4-option question must never silently become a 2-option one.
  let filler = 1;
  while (distractors.length < wanted) {
    distractors.push(`A Colleague #${String(filler)}`);
    filler++;
  }

  const answerIndex = Math.floor(rng.next() * (distractors.length + 1));
  const names = [...distractors];
  names.splice(answerIndex, 0, subject.name);
  return { names, answerIndex, padded };
}

/**
 * Picks the colleagues for this game's rounds.
 *
 * Excluded entries (facilitator opt-out) are dropped first, and without consent a photo is withheld
 * even if one was uploaded — the spec's consent checkbox is the gate, not the upload.
 */
export function selectSubjects(
  entries: readonly ColleagueEntry[],
  count: number,
  rng: Rng,
): ColleagueEntry[] {
  const eligible = entries
    .filter((entry) => !entry.excluded)
    .map((entry) => ({
      ...entry,
      photoKey: entry.photoConsent ? entry.photoKey : null,
    }));
  return shuffle(rng, eligible).slice(0, Math.max(0, count));
}

/** Deterministic Fisher-Yates, since the module must be pure and replay identically. */
export function shuffle<T>(rng: Rng, input: readonly T[]): T[] {
  const out = [...input];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const a = out[i];
    const b = out[j];
    if (a !== undefined && b !== undefined) {
      out[i] = b;
      out[j] = a;
    }
  }
  return out;
}
