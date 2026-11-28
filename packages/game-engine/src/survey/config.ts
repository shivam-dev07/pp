import { z } from 'zod';

import type { SurveyAnswer } from './match.js';

/**
 * Survey Showdown config validation (P6).
 *
 * The pack is validated as *content*, not just shape: duplicate answer ids or an alias that claims
 * another answer's text would make the matcher's result ambiguous, and an ambiguous matcher silently
 * scores the wrong row. Both are rejected at start, where the facilitator can still fix the pack.
 */

const answerSchema = z.object({
  id: z.string().min(1).max(32),
  text: z.string().min(1).max(80),
  points: z.number().int().min(1).max(1000),
  aliases: z.array(z.string().min(1).max(80)).max(20).default([]),
});

const questionSchema = z.object({
  id: z.string().min(1).max(32),
  prompt: z.string().min(1).max(240),
  answers: z.array(answerSchema).min(2).max(10),
});

/**
 * The host-settable settings, without the server-supplied question pack.
 *
 * Exposed separately because `surveyConfigSchema` is a `ZodEffects` (it carries the cross-field
 * content check), and `.omit` is only available on the underlying `ZodObject`. The server validates
 * room settings with this and supplies questions itself.
 */
export const surveySettingsSchema = z.object({
  teamCount: z.number().int().min(2).max(4).default(2),
  roundCount: z.number().int().min(1).max(20).default(1),
  /** Later rounds are worth more; a missing entry defaults to 1 + round index. */
  roundMultipliers: z.array(z.number().min(0.5).max(5)).max(20).default([]),
  faceoffMs: z.number().int().min(3_000).max(60_000).default(10_000),
  guessMs: z.number().int().min(10_000).max(180_000).default(60_000),
  strikes: z.number().int().min(1).max(5).default(3),
});

export const surveyConfigSchema = z
  .object({
    questions: z.array(questionSchema).min(1).max(60),
    teamCount: z.number().int().min(2).max(4).default(2),
    roundCount: z.number().int().min(1).max(20).default(1),
    /** Later rounds are worth more; a missing entry defaults to 1 + round index. */
    roundMultipliers: z.array(z.number().min(0.5).max(5)).max(20).default([]),
    faceoffMs: z.number().int().min(3_000).max(60_000).default(10_000),
    guessMs: z.number().int().min(10_000).max(180_000).default(60_000),
    strikes: z.number().int().min(1).max(5).default(3),
  })
  .superRefine((cfg, ctx) => {
    const questionIds = new Set<string>();
    cfg.questions.forEach((question, qi) => {
      if (questionIds.has(question.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['questions', qi, 'id'],
          message: `Duplicate question id "${question.id}".`,
        });
      }
      questionIds.add(question.id);

      const answerIds = new Set<string>();
      // Every text/alias a player could type maps to exactly one answer.
      const claimed = new Map<string, string>();
      question.answers.forEach((answer, ai) => {
        if (answerIds.has(answer.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['questions', qi, 'answers', ai, 'id'],
            message: `Duplicate answer id "${answer.id}".`,
          });
        }
        answerIds.add(answer.id);

        for (const form of [answer.text, ...answer.aliases]) {
          const key = form.trim().toLowerCase().replace(/\s+/gu, ' ');
          const owner = claimed.get(key);
          if (owner !== undefined && owner !== answer.id) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['questions', qi, 'answers', ai],
              message: `"${form}" is claimed by two answers; it must identify exactly one.`,
            });
          }
          claimed.set(key, answer.id);
        }
      });
    });
  });

export type SurveyQuestion = {
  id: string;
  prompt: string;
  answers: SurveyAnswer[];
};

export type SurveyConfig = {
  questions: SurveyQuestion[];
  teamCount: number;
  roundCount: number;
  roundMultipliers: number[];
  faceoffMs: number;
  guessMs: number;
  strikes: number;
};

/** Parses and content-validates a survey config; throws a `ZodError` on failure. */
export function parseSurveyConfig(raw: unknown): SurveyConfig {
  const parsed = surveyConfigSchema.parse(raw);
  return {
    questions: parsed.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      answers: q.answers.map((a) => ({
        id: a.id,
        text: a.text,
        points: a.points,
        aliases: a.aliases,
      })),
    })),
    teamCount: parsed.teamCount,
    roundCount: parsed.roundCount,
    roundMultipliers: parsed.roundMultipliers,
    faceoffMs: parsed.faceoffMs,
    guessMs: parsed.guessMs,
    strikes: parsed.strikes,
  };
}

/**
 * The multiplier for a round index.
 *
 * An explicit entry wins. Otherwise points escalate with the round (1x, 2x, 3x…) so a later round
 * matters, which is what the spec means by "round multipliers in later rounds".
 */
export function multiplierFor(config: SurveyConfig, roundIndex: number): number {
  return config.roundMultipliers[roundIndex] ?? roundIndex + 1;
}
