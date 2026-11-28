import { z } from 'zod';

/** One prompt as stored in the pack. */
export const bluffPromptSchema = z.object({
  id: z.string().min(1),
  prompt: z.string().min(1),
  truth: z.string().min(1),
  placeholders: z.array(z.string().min(1)).min(1),
});

export type BluffPrompt = z.infer<typeof bluffPromptSchema>;

/**
 * Bluff config (P5). Defaults are tuned for a live corporate session: two rounds is enough to fill
 * ~10 minutes with 12–30 players, and the writing window is generous because typing on a phone is
 * the slow part.
 *
 * `prompts` is part of the config rather than a separate parameter because a game module must be a
 * pure function of `(config, players, rng, now)`. The director resolves the pack from disk and hands
 * it in; the module never touches the filesystem. Requiring at least one prompt here means a room
 * can never start a Bluff game with nothing to ask.
 */
export const bluffConfigSchema = z.object({
  /** The questions to ask, in order. The adapter fills this from `scripts/seeds/bluff.json`. */
  prompts: z.array(bluffPromptSchema).min(1),
  /** Rounds to play. Each round is one prompt, taken from the front of `prompts`. */
  roundCount: z.number().int().min(1).max(10).default(2),
  /** Seconds to write a fake answer. */
  writeTimerSec: z.number().int().min(15).max(180).default(60),
  /** Seconds to vote for the answer you believe is true. */
  voteTimerSec: z.number().int().min(10).max(120).default(45),
  /** Points for finding the truth. */
  pointsForTruth: z.number().int().min(1).max(100_000).default(1000),
  /** Points to the author of a fake, per player fooled. */
  pointsPerFool: z.number().int().min(1).max(100_000).default(500),
  /**
   * Abuse handling: `mask` stars out blocked words, `block` rejects the submission outright (the
   * player must try again), `off` disables the filter for a trusted room.
   */
  moderation: z.enum(['off', 'mask', 'block']).default('mask'),
  /**
   * When enabled, every submission waits for a facilitator decision before it can be voted on. Off
   * by default because it puts a human in the critical path of a 60-second round; the facilitator
   * can turn it on for a room that needs it.
   */
  reviewBeforeReveal: z.boolean().default(false),
  /** Shuffle the order the real answer appears in the voting list. */
  shuffleAnswers: z.boolean().default(true),
});

export type BluffConfig = z.infer<typeof bluffConfigSchema>;

/** Parses arbitrary input into a valid config, applying defaults. Throws a ZodError when invalid. */
export function parseBluffConfig(raw: unknown): BluffConfig {
  return bluffConfigSchema.parse(raw);
}
