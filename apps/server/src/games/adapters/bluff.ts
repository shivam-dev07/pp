import { readFileSync } from 'node:fs';

import { bluff } from '@party/game-engine';
import {
  bluffConfigSchema,
  bluffPromptSchema,
  type BluffConfig,
  type BluffPrompt,
} from '@party/game-engine/bluff';
import { shuffle, type Rng } from '@party/protocol';
import { z } from 'zod';

import type { ErasedModule, ModuleAdapter } from '../types.js';

/**
 * Bluff adapter (P5).
 *
 * Bridges the pure module to the runner: loads the prompt pack, takes `roundCount` prompts (shuffled
 * once per game so two rooms do not see the same questions in the same order) and hands them to the
 * module as part of its config. The module never touches the filesystem.
 */

export const BLUFF_SEED_PATH = new URL('../../../../../scripts/seeds/bluff.json', import.meta.url);

/** The on-disk pack is a bare array of prompts. */
const packSchema = z.array(bluffPromptSchema).min(1);

let cachedPack: BluffPrompt[] | null = null;

/**
 * Loads and validates the prompt pack once per process. A malformed pack is a build error, not a
 * runtime surprise: `bluff-seeds.test.ts` already fails the build if the shipped file is invalid.
 */
export function loadPromptPack(path: URL = BLUFF_SEED_PATH): BluffPrompt[] {
  if (path === BLUFF_SEED_PATH && cachedPack) return cachedPack;
  const parsed = packSchema.parse(JSON.parse(readFileSync(path, 'utf8')) as unknown);
  if (path === BLUFF_SEED_PATH) cachedPack = parsed;
  return parsed;
}

/**
 * Picks `count` prompts, shuffled deterministically from the game's Rng so the selection is
 * reproducible: the same seed replays the same questions in the same order.
 */
export function selectPrompts(pack: BluffPrompt[], count: number, rng: Rng): BluffPrompt[] {
  const shuffled = shuffle(rng, pack);
  const picked: BluffPrompt[] = [];
  for (let i = 0; i < count; i++) {
    const entry = shuffled[i % Math.max(1, shuffled.length)];
    if (!entry) throw new Error('bluff: empty prompt pack');
    picked.push(entry);
  }
  return picked;
}

/**
 * Bluff exposes a `BluffState`-typed surface; the runner only stores and returns that value, so the
 * cast to the erased type stays contained here rather than spreading through the runner (D-033).
 */
const erased = bluff.bluffModule as unknown as ErasedModule;

export function createBluffAdapter(pack: BluffPrompt[] = loadPromptPack()): ModuleAdapter {
  return {
    id: 'bluff',
    create(config, seats, rng, now) {
      // Validate the room's settings first, so a bad value is reported against the field the host
      // actually set; prompts are supplied by the server and validated again as a whole.
      const settings = bluffConfigSchema.omit({ prompts: true }).parse(config);
      const prompts = selectPrompts(pack, settings.roundCount, rng);
      const full: BluffConfig = bluffConfigSchema.parse({ ...settings, prompts });
      const state = bluff.bluffModule.init(full, seats, rng, now);
      return { module: erased, state };
    },
  };
}
