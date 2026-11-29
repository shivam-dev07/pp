import { z } from 'zod';

/**
 * Content pack item schemas (P9).
 *
 * Each game's seed pack has a different item shape, so validation is per game rather than generic.
 * These mirror what the game modules themselves accept: a pack that fails here would fail at deal
 * time, in front of a room, which is exactly what the editor exists to prevent.
 *
 * The schemas are deliberately a little stricter than the modules need. A pack is authored content
 * that will be reused, exported and imported into other tenants, so accepting a near-miss here means
 * shipping the near-miss to everyone who imports it later.
 */

const id = z.string().trim().min(1).max(64);

/** A short piece of display text. Control characters are rejected: they break layout and can be
 *  used to hide text from a host proofreading the pack. */
const displayText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // eslint-disable-next-line no-control-regex -- the point is to reject control characters
    .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value), {
      message: 'Text contains control characters',
    });

export const triviaItemSchema = z
  .object({
    id,
    category: displayText(60),
    text: displayText(300),
    options: z.array(displayText(120)).length(4),
    correctIndex: z.number().int().min(0).max(3),
    explanation: displayText(400).optional(),
  })
  .strict()
  .refine((item) => new Set(item.options.map((o) => o.toLowerCase())).size === 4, {
    message: 'Options must be distinct',
    path: ['options'],
  });

export const bluffItemSchema = z
  .object({
    id,
    prompt: displayText(300),
    truth: displayText(200),
    placeholders: z.array(displayText(200)).min(1).max(8),
    category: displayText(60).optional(),
  })
  .strict()
  .refine(
    (item) =>
      !item.placeholders.some((p) => p.trim().toLowerCase() === item.truth.trim().toLowerCase()),
    { message: 'A placeholder repeats the truth', path: ['placeholders'] },
  );

export const surveyItemSchema = z
  .object({
    id,
    prompt: displayText(300),
    answers: z
      .array(
        z
          .object({
            id,
            text: displayText(120),
            points: z.number().int().min(0).max(1000),
            aliases: z.array(displayText(120)).max(30).default([]),
          })
          .strict(),
      )
      .min(2)
      .max(12),
  })
  .strict()
  .refine((item) => new Set(item.answers.map((a) => a.id)).size === item.answers.length, {
    message: 'Answer ids must be unique',
    path: ['answers'],
  })
  .refine(
    (item) =>
      new Set(item.answers.map((a) => a.text.trim().toLowerCase())).size === item.answers.length,
    { message: 'Answer texts must be distinct', path: ['answers'] },
  );

export const drawItemSchema = z
  .object({
    id,
    word: displayText(40),
    tier: z.number().int().min(1).max(3),
  })
  .strict();

/**
 * Guess the Colleague has no content pack: its content is the colleagues' own submissions (P8). The
 * editor hides the pack tab for it rather than offering an import that could never be used.
 */
export const PACK_GAMES = ['trivia', 'bluff', 'survey', 'draw'] as const;
export type PackGame = (typeof PACK_GAMES)[number];

export const ITEM_SCHEMAS = {
  trivia: triviaItemSchema,
  bluff: bluffItemSchema,
  survey: surveyItemSchema,
  draw: drawItemSchema,
} satisfies Record<PackGame, z.ZodTypeAny>;

export function isPackGame(value: string): value is PackGame {
  return (PACK_GAMES as readonly string[]).includes(value);
}

export type PackValidationError = {
  /** Index into the item array. */
  index: number;
  /** Dotted path within the item, or '' for the item itself. */
  path: string;
  message: string;
};

export type PackValidationResult =
  { ok: true; items: unknown[] } | { ok: false; errors: PackValidationError[] };

/**
 * Validates an entire pack's items.
 *
 * Every error is collected rather than stopping at the first: a spreadsheet import with nine bad rows
 * should report nine problems in one pass, not one problem per round trip. That is the difference
 * between a usable bulk importer and a frustrating one.
 */
export function validatePackItems(gameId: string, items: unknown[]): PackValidationResult {
  if (!isPackGame(gameId)) {
    return { ok: false, errors: [{ index: -1, path: 'gameId', message: 'Unknown game' }] };
  }
  const schema = ITEM_SCHEMAS[gameId];
  const errors: PackValidationError[] = [];
  const parsed: unknown[] = [];
  items.forEach((item, index) => {
    const result = schema.safeParse(item);
    if (result.success) {
      parsed.push(result.data);
      return;
    }
    for (const issue of result.error.issues) {
      errors.push({
        index,
        path: issue.path.map(String).join('.'),
        message: issue.message,
      });
    }
  });
  // Duplicate ids would make an item unreachable in the editor and ambiguous on export.
  const seen = new Set<string>();
  for (const [index, item] of items.entries()) {
    const itemId = (item as { id?: unknown }).id;
    if (typeof itemId !== 'string') continue;
    if (seen.has(itemId)) {
      errors.push({ index, path: 'id', message: `Duplicate item id "${itemId}"` });
    }
    seen.add(itemId);
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, items: parsed };
}
