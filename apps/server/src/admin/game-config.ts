import { bluff, draw, survey, trivia } from '@party/game-engine';
import { z } from 'zod';

/**
 * Per-game validation for event settings (P9).
 *
 * An event stores each game's settings as `jsonb`, and the editor writes them straight from a form.
 * Validating here, against **the engine's own schemas**, is what stops an admin from scheduling an
 * event whose games will refuse to start in front of a room. Re-declaring the shapes in the admin
 * layer would be the same kind of mistake as re-implementing scoring: the two copies drift, and the
 * one that matters (the engine's) is the one nobody updated.
 */

export const EVENT_GAME_IDS = [
  'trivia',
  'bluff',
  'survey',
  'draw',
  'colleague',
  'festive',
] as const;
export type EventGameId = (typeof EVENT_GAME_IDS)[number];

type Schema = z.ZodTypeAny;

/**
 * Colleague settings, without the roster.
 *
 * The engine exposes one schema for league settings *and* the entry list (`colleagueConfigSchema`),
 * because `.strict()` plus `superRefine` does not survive being split. An event, though, has no
 * roster — names and facts arrive as player submissions — so the settings half is derived here by
 * parsing against a schema that omits `entries` and re-checks the one cross-field rule.
 *
 * If the engine ever adds a settings field, this copy would not know about it and would reject it.
 * That is the safe direction: the admin refuses to save settings the engine did not accept, rather
 * than storing settings the engine will later ignore.
 */
const colleagueSettingsSchema = z
  .object({
    roundCount: z.number().int().min(1).max(60).default(8),
    revealMs: z.number().int().min(5_000).max(120_000).default(20_000),
    answerMs: z.number().int().min(5_000).max(60_000).default(15_000),
    showPhotos: z.boolean().default(true),
    basePoints: z.number().int().min(100).max(5_000).default(1_000),
    floorPoints: z.number().int().min(10).max(1_000).default(200),
  })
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

/**
 * The schema that checks a game's *settings*, excluding content.
 *
 * Most events store settings only, and content comes from a pack the host picks at start time. Bluff
 * is the exception: `bluffConfigSchema` requires its `prompts` inline, because the adapter fills them
 * from the seed file rather than a pack. So the validator accepts settings *or* a config that already
 * carries the content the game insists on, and the route fills content in from a pack when it can.
 */
const SETTINGS_SCHEMAS: Record<EventGameId, Schema> = {
  trivia: trivia.triviaConfigSchema,
  // The Christmas & Bible quiz is Trivia with a different pack, so it validates identically.
  festive: trivia.triviaConfigSchema,
  bluff: bluff.bluffConfigSchema,
  survey: survey.surveySettingsSchema,
  draw: draw.drawSettingsSchema,
  colleague: colleagueSettingsSchema,
};

/**
 * The settings-only half of each schema, for games whose full schema demands content.
 *
 * Used to validate what the wizard submits. Bluff's `prompts` are validated separately once they
 * exist, so a wizard that has not chosen content yet is not blocked from saving a draft.
 */
const PARTIAL_SCHEMAS: Record<EventGameId, Schema> = {
  trivia: trivia.triviaConfigSchema,
  // The Christmas & Bible quiz is Trivia with a different pack, so it validates identically.
  festive: trivia.triviaConfigSchema,
  bluff: bluff.bluffConfigSchema.omit({ prompts: true }),
  survey: survey.surveySettingsSchema,
  draw: draw.drawSettingsSchema,
  colleague: colleagueSettingsSchema,
};

export type GameConfigError = { gameId: string; path: string; message: string };

export type EventGamesResult =
  | {
      ok: true;
      games: { gameId: EventGameId; config: Record<string, unknown>; packId: string | null }[];
    }
  | { ok: false; errors: GameConfigError[] };

/**
 * Validates every game in an event's running order.
 *
 * Errors are collected across all games rather than stopping at the first, so the event wizard can
 * mark each broken section at once — the same reasoning as the pack importer.
 */
export function validateEventGames(
  games: { gameId: string; config: Record<string, unknown>; packId?: string | null }[],
): EventGamesResult {
  const errors: GameConfigError[] = [];
  const validated: {
    gameId: EventGameId;
    config: Record<string, unknown>;
    packId: string | null;
  }[] = [];
  const seen = new Set<string>();

  for (const game of games) {
    if (!isEventGameId(game.gameId)) {
      errors.push({ gameId: game.gameId, path: 'gameId', message: 'Unknown game' });
      continue;
    }
    if (seen.has(game.gameId)) {
      // Two copies of one game in a running order would each need their own results row keyed by
      // game, and the dashboard's per-game stats would become ambiguous.
      errors.push({
        gameId: game.gameId,
        path: 'gameId',
        message: 'Each game can appear once in an event',
      });
      continue;
    }
    seen.add(game.gameId);

    const result = PARTIAL_SCHEMAS[game.gameId].safeParse(game.config);
    if (!result.success) {
      for (const issue of result.error.issues) {
        errors.push({
          gameId: game.gameId,
          path: issue.path.map(String).join('.'),
          message: issue.message,
        });
      }
      continue;
    }
    validated.push({
      gameId: game.gameId,
      // Keep any content the caller supplied (bluff prompts) alongside the parsed settings.
      config: { ...result.data, ...contentOnly(game.config) } as Record<string, unknown>,
      packId: game.packId ?? null,
    });
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, games: validated };
}

/**
 * The content fields a config may carry inline.
 *
 * Only bluff has one today. Keeping this a named function rather than an inline spread means adding a
 * second inline-content game is a one-line change in a place that is obviously the right one.
 */
function contentOnly(config: Record<string, unknown>): Record<string, unknown> {
  return config.prompts === undefined ? {} : { prompts: config.prompts };
}

export function isEventGameId(value: string): value is EventGameId {
  return (EVENT_GAME_IDS as readonly string[]).includes(value);
}

/**
 * The defaults each game would use with no settings, for the wizard's "reset to defaults".
 *
 * Parsing `{}` through the engine's own schema means the defaults shown in the admin cannot drift
 * from the defaults the engine applies.
 */
export function defaultConfigFor(gameId: EventGameId): Record<string, unknown> {
  const parsed = SETTINGS_SCHEMAS[gameId].safeParse({});
  return parsed.success ? (parsed.data as Record<string, unknown>) : {};
}
