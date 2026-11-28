import { z } from 'zod';

/**
 * Trivia Blitz (P4).
 *
 * Question types: multiple choice (2–4 options) and true/false. An image may be attached; it is
 * shown on the host screen only, because a phone answer button should stay a big thumb target.
 */

/**
 * A single question as authored in a seed pack.
 *
 * `correctIndex` refers to `options` *before* shuffling. `explanation` and `imageUrl` are optional;
 * the explanation is shown at reveal, the image on the host screen during the question.
 */
export type Question = {
  id: string;
  /** The prompt shown to everyone. */
  text: string;
  /** 2–4 answer options. */
  options: string[];
  /** Index into `options` of the correct answer. */
  correctIndex: number;
  /** Optional "why" shown at reveal. */
  explanation?: string;
  /** Optional host-only image. */
  imageUrl?: string;
  /** Optional category label, for flavour. */
  category?: string;
};

export const questionSchema = z
  .object({
    id: z.string().min(1).max(64),
    text: z.string().min(1).max(300),
    options: z.array(z.string().min(1).max(120)).min(2).max(4),
    correctIndex: z.number().int().min(0).max(3),
    explanation: z.string().max(400).optional(),
    imageUrl: z.string().url().max(500).optional(),
    category: z.string().max(40).optional(),
  })
  .refine((q) => q.correctIndex < q.options.length, {
    message: 'correctIndex must point at an existing option',
    path: ['correctIndex'],
  })
  // Options are answers; identical text in two slots makes the question unanswerable.
  .refine((q) => new Set(q.options.map((o) => o.trim().toLowerCase())).size === q.options.length, {
    message: 'options must be distinct',
    path: ['options'],
  });

/** A seed pack: the authoring format for the question bank. */
export const questionPackSchema = z.object({
  version: z.literal(1),
  questions: z.array(questionSchema).min(1),
});

export type QuestionPack = z.infer<typeof questionPackSchema>;

export const TEAM_MODES = ['sum', 'average', 'best-N'] as const;
export type TeamMode = (typeof TEAM_MODES)[number];

export const teamModeSchema = z.enum(TEAM_MODES);

/**
 * Trivia configuration.
 *
 * Defaults are the "sensible corporate party" settings: a 20 s timer, 1000 points, speed and streak
 * bonuses on, no teams. Every field is explicit so the host UI can round-trip the object.
 */
export type TriviaConfig = {
  /** Number of questions drawn for this game (1–50). */
  questionCount: number;
  /** Seconds per question (5–60). */
  questionTimerSec: number;
  /** Base points a correct answer is worth. */
  pointsBase: number;
  /** Award a speed bonus proportional to how fast the player answered. */
  speedBonus: boolean;
  /** Award a streak bonus of +10% per consecutive correct answer, capped at +50%. */
  streakBonus: boolean;
  /** Team aggregation mode; `null` disables team scoring. */
  teamMode: TeamMode | null;
  /** `best-N` aggregates only the top N team members. */
  teamBestN: number;
  /** Shuffle question order. */
  shuffleQuestions: boolean;
  /** Shuffle options within each question. */
  shuffleOptions: boolean;
  /** Explicit question ids, when the host hand-picked questions. */
  questionIds?: string[];
};

export const triviaConfigSchema = z.object({
  questionCount: z.number().int().min(1).max(50).default(10),
  questionTimerSec: z.number().int().min(5).max(60).default(20),
  pointsBase: z.number().int().min(1).max(100_000).default(1000),
  speedBonus: z.boolean().default(true),
  streakBonus: z.boolean().default(true),
  teamMode: teamModeSchema.nullable().default(null),
  teamBestN: z.number().int().min(1).max(50).default(3),
  shuffleQuestions: z.boolean().default(true),
  shuffleOptions: z.boolean().default(true),
  questionIds: z.array(z.string().min(1).max(64)).max(200).optional(),
});

export const DEFAULT_TRIVIA_CONFIG: TriviaConfig = triviaConfigSchema.parse({});
