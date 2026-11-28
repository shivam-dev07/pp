import { readFileSync } from 'node:fs';

import { surveyModule } from '@party/game-engine';
import {
  parseSurveyConfig,
  surveySettingsSchema,
  type SurveyConfig,
  type SurveyQuestion,
} from '@party/game-engine/survey';
import { shuffle, type Rng } from '@party/protocol';
import { z } from 'zod';

import type { ErasedModule, ModuleAdapter } from '../types.js';

/**
 * Survey Showdown adapter (P6).
 *
 * Same shape as the Bluff adapter (D-033): the module is pure and never reads the filesystem, so the
 * pack is loaded and select questions are handed over as part of the config.
 *
 * Unlike Bluff, the *questions themselves* stay server-side and are never part of the config a client
 * can see — the host configures team count and rounds, and the server decides which boards are dealt.
 */

export const SURVEY_SEED_PATH = new URL(
  '../../../../../scripts/seeds/survey.json',
  import.meta.url,
);

/** The on-disk pack is a bare array of questions; the module's schema validates its content. */
const packSchema = z.array(z.record(z.unknown())).min(1);

let cachedPack: SurveyQuestion[] | null = null;

/**
 * Loads and validates the pack once per process. Content problems (duplicate ids, an alias claimed
 * by two answers) are caught by `parseSurveyConfig`, and `survey-seeds.test.ts` already fails the
 * build if the shipped file is invalid, so a malformed pack fails at startup rather than mid-game.
 */
export function loadSurveyPack(path: URL = SURVEY_SEED_PATH): SurveyQuestion[] {
  if (path === SURVEY_SEED_PATH && cachedPack) return cachedPack;
  const raw = packSchema.parse(JSON.parse(readFileSync(path, 'utf8')) as unknown);
  const parsed = parseSurveyConfig({ questions: raw, roundCount: 1 });
  if (path === SURVEY_SEED_PATH) cachedPack = parsed.questions;
  return parsed.questions;
}

/**
 * Picks `count` questions, shuffled deterministically from the game's Rng so the same seed replays
 * the same boards in the same order (the module also shuffles its own order from that seed).
 */
export function selectQuestions(pack: SurveyQuestion[], count: number, rng: Rng): SurveyQuestion[] {
  const shuffled = shuffle(rng, pack);
  const picked: SurveyQuestion[] = [];
  for (let i = 0; i < count; i++) {
    const entry = shuffled[i % Math.max(1, shuffled.length)];
    if (!entry) throw new Error('survey: empty question pack');
    picked.push(entry);
  }
  return picked;
}

const erased = surveyModule as unknown as ErasedModule;

export function createSurveyAdapter(pack: SurveyQuestion[] = loadSurveyPack()): ModuleAdapter {
  return {
    id: 'survey',
    create(config, seats, rng, now) {
      // Seats arrive with `team: null`; the module balances them itself, so no team config is passed.
      const settings = surveySettingsSchema.parse(config);
      const questions = selectQuestions(pack, settings.roundCount, rng);
      const full: SurveyConfig = parseSurveyConfig({ ...settings, questions });
      const state = surveyModule.init(full, seats, rng, now);
      return { module: erased, state };
    },
  };
}
