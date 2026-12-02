import { readFileSync } from 'node:fs';

import { trivia } from '@party/game-engine';
import { questionPackSchema, type Question } from '@party/game-engine/trivia';

import type { ErasedModule, ModuleAdapter } from '../types.js';

/**
 * Trivia adapter (P4 task 2).
 *
 * Bridges the pure module to the runner: validates config, loads the question bank and prepares the
 * shuffled question list. The only I/O is the one-time pack read, so the game itself stays
 * deterministic and replayable.
 */

export const TRIVIA_SEED_PATH = new URL(
  '../../../../../scripts/seeds/trivia.json',
  import.meta.url,
);

let cachedBank: Question[] | null = null;

/**
 * Loads and validates the seed pack once per process.
 *
 * A malformed pack is a build error, not a runtime surprise: this throws on first use, and
 * `trivia-seeds.test.ts` already fails the build if the shipped file is invalid.
 */
export function loadSeedBank(path: URL = TRIVIA_SEED_PATH): Question[] {
  if (path === TRIVIA_SEED_PATH && cachedBank) return cachedBank;
  const pack = questionPackSchema.parse(JSON.parse(readFileSync(path, 'utf8')) as unknown);
  if (path === TRIVIA_SEED_PATH) cachedBank = pack.questions;
  return pack.questions;
}

/**
 * Trivia exposes a `TriviaState`-typed surface; the runner only ever stores and returns that same
 * value, so the cast to the erased type is contained here rather than spread through the runner.
 */
const erased = trivia.triviaModule as unknown as ErasedModule;
const erasedFestive = trivia.createTriviaModule('festive') as unknown as ErasedModule;

/**
 * Builds a Trivia adapter.
 *
 * `gameId` exists so the Christmas & Bible quiz can ship as its own title without duplicating a single
 * rule: it is the same module under a different id, reading a different pack. Defaulting to `trivia`
 * keeps every existing caller and test unchanged.
 */
export function createTriviaAdapter(
  bank: Question[] = loadSeedBank(),
  gameId: 'trivia' | 'festive' = 'trivia',
): ModuleAdapter {
  const module = gameId === 'festive' ? erasedFestive : erased;
  return {
    id: gameId,
    create(config, seats, rng, now) {
      const parsed = trivia.triviaModule.validateConfig(config);
      const base = trivia.triviaModule.init(parsed, seats, rng, now);
      return {
        module,
        state: trivia.loadQuestions(base, trivia.selectQuestions(parsed, bank, rng)),
      };
    },
  };
}
