import type { ModuleAdapter } from '../types.js';

import { createTriviaAdapter, loadSeedBank } from './trivia.js';

/**
 * The Christmas & Bible quiz ("festive") adapter.
 *
 * It is Trivia with a different question bank. The rules - phases, scoring, speed and streak bonuses,
 * team modes - come from the same Trivia module, built under the id `festive`, so a fix to Trivia is
 * automatically a fix here. Only the pack differs.
 *
 * Written as a thin wrapper rather than a copy on purpose: a second implementation of the same rules
 * is a bug waiting to happen, and this codebase has already paid for that twice (see the leaderboard
 * and room-reset fixes in docs).
 */

export const FESTIVE_SEED_PATH = new URL(
  '../../../../../scripts/seeds/festive.json',
  import.meta.url,
);

export function createFestiveAdapter(): ModuleAdapter {
  return createTriviaAdapter(loadSeedBank(FESTIVE_SEED_PATH), 'festive');
}
