import { readFileSync } from 'node:fs';

import { drawModule } from '@party/game-engine';
import {
  drawSettingsSchema,
  parseDrawConfig,
  parseDrawPack,
  type DrawConfig,
  type DrawWord,
} from '@party/game-engine/draw';
import type { Rng } from '@party/protocol';

import type { ErasedModule, ModuleAdapter } from '../types.js';

/**
 * Draw & Guess adapter (P7).
 *
 * Same shape as the other adapters (D-033): the module is pure, so the word pack is loaded here and
 * handed over inside the config. The host sets the rules; the server supplies the words, because a
 * client-supplied pack would let a room hand the drawer a word it already knew (D-053's reasoning,
 * applied to drawing).
 */

export const DRAW_SEED_PATH = new URL('../../../../../scripts/seeds/draw.json', import.meta.url);

let cachedPack: DrawWord[] | null = null;

/**
 * Loads the shipped pack once per process.
 *
 * `parseDrawPack` enforces the content rules (unique ids, unique normalized words, all three tiers
 * present in the shipped file via `draw-seeds.test.ts`), so a corrupt pack fails at startup rather
 * than when someone is handed an undrawable word mid-game.
 */
export function loadDrawPack(path: URL = DRAW_SEED_PATH): DrawWord[] {
  if (path === DRAW_SEED_PATH && cachedPack) return cachedPack;
  const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  const parsed = parseDrawPack(raw);
  if (path === DRAW_SEED_PATH) cachedPack = parsed;
  return parsed;
}

/**
 * Builds the module config from host settings plus the server's pack.
 *
 * `drawSettingsSchema` is the security boundary: it lists every key a client may set, so anything
 * else a client sends — including a `words` array — is dropped here rather than trusted.
 */
export function buildDrawConfig(
  raw: Record<string, unknown>,
  pack: DrawWord[] = loadDrawPack(),
): DrawConfig {
  const settings = drawSettingsSchema.parse(raw);
  return parseDrawConfig({ ...settings, words: pack });
}

const erased = drawModule as unknown as ErasedModule;

export function createDrawAdapter(pack: DrawWord[] = loadDrawPack()): ModuleAdapter {
  return {
    id: 'draw',
    create(config, seats, rng: Rng, now) {
      const full = buildDrawConfig(config, pack);
      const state = drawModule.init(full, seats, rng, now);
      return { module: erased, state };
    },
  };
}
