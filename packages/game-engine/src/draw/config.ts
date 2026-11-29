import { z } from 'zod';

/**
 * Draw & Guess config (P7).
 *
 * Same split as Survey Showdown (D-053): the host picks the *rules*, the server supplies the *words*.
 * A client-supplied word list would let a room rig the game — the drawer could be handed a word the
 * host already knows — and it would make the content unauditable.
 */

export const DRAW_TOOL_COLORS = [
  '#111827',
  '#6b7280',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#3b82f6',
  '#a855f7',
] as const;

export const DRAW_TOOL_SIZES = [2, 6, 14] as const;

/** The 4:3 logical canvas: every coordinate is 0..1 on both axes (D-057). */
export const DRAW_ASPECT = 4 / 3;

/** Hard caps on what a drawer can push at the server (anti-abuse, spec P7). */
export const DRAW_LIMITS = {
  /** Strokes per round. */
  maxStrokes: 400,
  /** Total points across all strokes in a round. */
  maxPoints: 40_000,
  /** Points in one streamed batch. The client batches every ~50 ms, so a batch is a handful. */
  maxBatchPoints: 200,
  /** Points per single stroke, so one stroke cannot be an unbounded array. */
  maxStrokePoints: 4_000,
  /** Longest single guess, in characters. */
  maxGuessLength: 40,
  /** Guesses a player may send per round before the server starts ignoring them. */
  maxGuessesPerRound: 60,
} as const;

export type DrawWord = { id: string; word: string; tier: 1 | 2 | 3 };

const wordSchema = z.object({
  id: z.string().min(1).max(32),
  word: z.string().min(2).max(40),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});

const packSchema = z.array(wordSchema).min(3).max(5_000);

export type DrawPack = DrawWord[];

export const drawSettingsSchema = z.object({
  roundCount: z.number().int().min(1).max(30).default(3),
  drawMs: z.number().int().min(15_000).max(240_000).default(80_000),
  /** Fractions of the round at which hint letters appear (spec: 40% and 70%). */
  hintMoments: z.array(z.number().min(0).max(1)).max(4).default([0.4, 0.7]),
  /** Mirror the strokes to guessers' controllers too. Off by default so guessers must watch the board. */
  mirrorStrokesToControllers: z.boolean().default(false),
  /** Fewest choices a drawer is offered. The spec says 1 of 3. */
  wordChoices: z.number().int().min(1).max(5).default(3),
  /** Restrict the deal to chosen tiers; empty means "any". */
  tiers: z
    .array(z.union([z.literal(1), z.literal(2), z.literal(3)]))
    .max(3)
    .default([]),
});

export type DrawSettings = z.infer<typeof drawSettingsSchema>;

export const drawConfigSchema = z
  .object({
    words: packSchema,
    roundCount: z.number().int().min(1).max(30).default(3),
    drawMs: z.number().int().min(15_000).max(240_000).default(80_000),
    hintMoments: z.array(z.number().min(0).max(1)).max(4).default([0.4, 0.7]),
    mirrorStrokesToControllers: z.boolean().default(false),
    wordChoices: z.number().int().min(1).max(5).default(3),
    tiers: z
      .array(z.union([z.literal(1), z.literal(2), z.literal(3)]))
      .max(3)
      .default([]),
  })
  .superRefine((cfg, ctx) => {
    // Two words that normalize to the same string make the matcher ambiguous and, worse, let a
    // correct guess be scored against the wrong secret.
    const seen = new Map<string, string>();
    cfg.words.forEach((w, i) => {
      const key = w.word.trim().toLowerCase();
      const owner = seen.get(key);
      if (owner !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i, 'word'],
          message: `"${w.word}" appears twice (also as word ${owner}); it must identify one answer.`,
        });
      }
      seen.set(key, w.id);
    });

    const ids = new Set<string>();
    cfg.words.forEach((w, i) => {
      if (ids.has(w.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i, 'id'],
          message: `Duplicate word id "${w.id}".`,
        });
      }
      ids.add(w.id);
    });

    // A hint that fires at the same instant twice would reveal two letters at once by accident.
    const moments = cfg.hintMoments.slice().sort((a, b) => a - b);
    for (let i = 1; i < moments.length; i++) {
      if (moments[i] === moments[i - 1]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['hintMoments'],
          message: 'Hint moments must be distinct.',
        });
      }
    }
  });

export type DrawConfig = {
  words: DrawWord[];
  roundCount: number;
  drawMs: number;
  hintMoments: number[];
  mirrorStrokesToControllers: boolean;
  wordChoices: number;
  tiers: number[];
};

export function parseDrawConfig(raw: unknown): DrawConfig {
  const parsed = drawConfigSchema.parse(raw);
  return {
    words: parsed.words.map((w) => ({ id: w.id, word: w.word, tier: w.tier })),
    roundCount: parsed.roundCount,
    drawMs: parsed.drawMs,
    hintMoments: parsed.hintMoments,
    mirrorStrokesToControllers: parsed.mirrorStrokesToControllers,
    wordChoices: parsed.wordChoices,
    tiers: parsed.tiers,
  };
}

/** Validates the shipped word pack on its own; the server calls this at boot. */
export function parseDrawPack(raw: unknown): DrawPack {
  return packSchema.parse(raw);
}
