import { z } from 'zod';

/**
 * Guess the Colleague (P8) — config and entry validation.
 *
 * The distinct thing about this game is that its content is *people*: a colleague's name and their
 * three fun facts. That content arrives from an unauthenticated submission link, so it is treated as
 * untrusted input at every step rather than as a config blob the host wrote.
 */

/** Spec: three fun facts, each at most 100 characters. */
export const COLLEAGUE_LIMITS = {
  minFacts: 1,
  maxFacts: 3,
  factMaxLength: 100,
  nameMaxLength: 40,
  /** Distractors plus the correct answer. The spec fixes four name options. */
  optionsPerQuestion: 4,
  /**
   * A generic pool used when an event has fewer than four colleagues. Padding keeps the board
   * playable for a tiny team instead of showing a one-option answer, which is no question at all.
   */
  genericPoolSize: 8,
} as const;

/**
 * Names used to pad a short roster.
 *
 * Deliberately obviously fake ("a colleague called Nobody") so that padding never collides with a
 * real colleague's name and so a player can tell the board is short rather than the data being wrong.
 */
export const GENERIC_NAMES: readonly string[] = Object.freeze([
  'A Secret Colleague',
  'Someone From Accounts',
  'A Mystery Teammate',
  'The New Hire',
  'A Visitor',
  'Somebody From Sales',
  'A Retired Legend',
  'The Intern',
]);

/** One colleague entry as the game consumes it. */
export const colleagueEntrySchema = z.object({
  id: z.string().min(1),
  /** Display name shown on the board — first name only, per the spec. */
  name: z.string().trim().min(1).max(COLLEAGUE_LIMITS.nameMaxLength),
  facts: z
    .array(z.string().trim().min(1).max(COLLEAGUE_LIMITS.factMaxLength))
    .min(COLLEAGUE_LIMITS.minFacts)
    .max(COLLEAGUE_LIMITS.maxFacts),
  /** `true` only when the submitter ticked the consent box. Photos without consent never ship. */
  photoConsent: z.boolean().default(false),
  /** Opaque handle the server resolves to a signed URL; never a filesystem path. */
  photoKey: z.string().min(1).nullable().default(null),
  /** Facilitator opt-out: excluded entries are skipped without being deleted. */
  excluded: z.boolean().default(false),
});

export type ColleagueEntry = z.infer<typeof colleagueEntrySchema>;

const settingsFields = {
  /** How many colleagues to show this game. */
  roundCount: z.number().int().min(1).max(60).default(8),
  /** Time allowed per fact reveal. */
  revealMs: z.number().int().min(5_000).max(120_000).default(20_000),
  /** Time allowed to answer once a fact is on screen. */
  answerMs: z.number().int().min(5_000).max(60_000).default(15_000),
  /** Whether the photo is shown with the final reveal. */
  showPhotos: z.boolean().default(true),
  /** Points for a correct answer on the first fact, decreasing to `floorPoints` at the last. */
  basePoints: z.number().int().min(100).max(5_000).default(1_000),
  floorPoints: z.number().int().min(10).max(1_000).default(200),
} as const;

/**
 * The host-settable rules.
 *
 * There is one schema rather than a settings schema combined with an entries schema: spreading the
 * fields keeps `.strict()` working (a stray key is still rejected) without a second, untested copy of
 * the same `superRefine`.
 */
export const colleagueConfigSchema = z
  .object({ ...settingsFields, entries: z.array(colleagueEntrySchema).min(1) })
  .strict()
  .superRefine((value, ctx) => {
    if (value.floorPoints >= value.basePoints) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['floorPoints'],
        message:
          'floorPoints must be below basePoints, or revealing more facts would not cost anything.',
      });
    }
  });

export type ColleagueSettings = z.infer<z.ZodObject<typeof settingsFields>>;

export type ColleagueConfig = ColleagueSettings & { entries: ColleagueEntry[] };

export type ParseOk<T> = { ok: true; value: T };
export type ParseErr = { ok: false; error: string };
export type ParseResult<T> = ParseOk<T> | ParseErr;

/** Collapses whitespace so "Great  at   chess" and "great at chess" are not two different facts. */
export function normalizeFact(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

/**
 * Parses a host config.
 *
 * Duplicate names are rejected rather than silently de-duplicated: two colleagues called "Priya"
 * would make a four-option question unanswerable, and the board would show two identical options.
 */
export function parseColleagueConfig(raw: unknown): ColleagueConfig {
  const parsed = colleagueConfigSchema.parse(raw);
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  for (const entry of parsed.entries) {
    const key = entry.name.toLowerCase();
    if (seenNames.has(key)) {
      throw new Error(`Duplicate colleague name: ${entry.name}`);
    }
    seenNames.add(key);
    if (seenIds.has(entry.id)) {
      throw new Error(`Duplicate colleague id: ${entry.id}`);
    }
    seenIds.add(entry.id);
  }
  return parsed;
}

/** Validates a single submission from the public form. */
export function parseSubmission(raw: unknown): { name: string; facts: string[] } {
  const schema = z.object({
    // Checked before length so a missing name produces the friendly message rather than Zod's
    // `invalid_type`, which the submission form would otherwise show a colleague verbatim.
    name: z
      .string({ required_error: 'Please tell us your first name.' })
      .trim()
      .min(1, 'Please tell us your first name.')
      .max(COLLEAGUE_LIMITS.nameMaxLength),
    facts: z
      .array(z.string().max(COLLEAGUE_LIMITS.factMaxLength))
      .min(1, 'Please share at least one fun fact.')
      .max(COLLEAGUE_LIMITS.maxFacts, `At most ${String(COLLEAGUE_LIMITS.maxFacts)} facts.`),
  });
  const parsed = schema.parse(raw);
  // Normalize *before* deciding whether a fact counts: a fact of `"   "` is not a fact, and a
  // random fundraising game should not deal a blank board because someone pressed space three times.
  const facts = parsed.facts.map(normalizeFact).filter((f) => f.length > 0);
  if (facts.length === 0) throw new Error('Please share at least one fun fact.');
  return { name: parsed.name, facts };
}

/**
 * Points for answering on the `factsRevealed`-th fact (1-based).
 *
 * Linear from `basePoints` down to `floorPoints`: guessing on the first fact is worth the most, and
 * the last fact still pays something, so a player is never punished for being patient *and* never
 * sees a zero for a correct answer.
 */
export function pointsForFact(
  factsRevealed: number,
  settings: Pick<ColleagueSettings, 'basePoints' | 'floorPoints'>,
  maxFacts: number,
): number {
  const shown = Math.min(Math.max(factsRevealed, 1), Math.max(maxFacts, 1));
  if (maxFacts <= 1) return settings.basePoints;
  const t = (shown - 1) / (maxFacts - 1);
  return Math.round(settings.basePoints - (settings.basePoints - settings.floorPoints) * t);
}
