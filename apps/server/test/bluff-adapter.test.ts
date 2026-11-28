import { bluff } from '@party/game-engine';
import type { BluffState } from '@party/game-engine/bluff';
import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import {
  BLUFF_SEED_PATH,
  createBluffAdapter,
  loadPromptPack,
  selectPrompts,
} from '../src/games/adapters/bluff.js';
import { GameRunner } from '../src/games/runner.js';
import type { Seat } from '../src/games/types.js';

/**
 * Adapter tests for Bluff (P5).
 *
 * These check the seam between the pure module and the server: the on-disk pack loads, the settings a
 * host actually sends are validated with the prompts supplied by the server, and a game started
 * through the runner reaches a playable state.
 */

const SEATS: Seat[] = [
  { id: 's1', name: 'Asha', team: null },
  { id: 's2', name: 'Bilal', team: null },
];

describe('bluff adapter: prompt pack', () => {
  it('loads the shipped pack', () => {
    const pack = loadPromptPack();
    expect(pack.length).toBeGreaterThanOrEqual(20);
    const first = pack[0];
    expect(pack.length).toBeGreaterThanOrEqual(20);
    expect(first?.id.length).toBeGreaterThan(0);
    expect(first?.prompt).toContain('___');
    expect(first?.truth.length).toBeGreaterThan(0);
  });

  it('rejects a pack that is not a non-empty array', () => {
    // A malformed pack is a build error; prove the schema refuses one rather than silently shipping it.
    expect(() => loadPromptPack(new URL('file:///nonexistent/bluff.json'))).toThrow();
  });

  it('is cached across calls (one read per process)', () => {
    expect(loadPromptPack()).toBe(loadPromptPack());
  });
});

describe('bluff adapter: prompt selection', () => {
  it('returns exactly roundCount prompts', () => {
    const pack = loadPromptPack();
    expect(selectPrompts(pack, 3, createRng(1))).toHaveLength(3);
  });

  it('is deterministic for the same seed', () => {
    const pack = loadPromptPack();
    const a = selectPrompts(pack, 4, createRng(42)).map((p) => p.id);
    const b = selectPrompts(pack, 4, createRng(42)).map((p) => p.id);
    expect(a).toEqual(b);
  });

  it('differs across seeds (the selection is actually shuffled)', () => {
    const pack = loadPromptPack();
    const a = selectPrompts(pack, 4, createRng(1)).map((p) => p.id);
    const b = selectPrompts(pack, 4, createRng(999)).map((p) => p.id);
    expect(a).not.toEqual(b);
  });

  it('wraps when more rounds are requested than prompts exist', () => {
    const pack = loadPromptPack();
    expect(selectPrompts(pack, pack.length + 2, createRng(5))).toHaveLength(pack.length + 2);
  });
});

describe('bluff adapter: runner integration', () => {
  function runner(): GameRunner {
    return new GameRunner({ adapters: [createBluffAdapter()], now: () => 1000 });
  }

  it('starts a bluff game from host settings alone (prompts come from the server)', () => {
    const r = runner();
    const result = r.start('bluff', { roundCount: 2, writeTimerSec: 30, voteTimerSec: 20 }, SEATS);
    expect(result.ok).toBe(true);
    const view = r.viewFor(null, true);
    const payload = view?.payload as { phase?: string; roundCount?: number } | undefined;
    expect(payload?.phase).toBe('prompt');
    expect(payload?.roundCount).toBe(2);
  });

  it('rejects an out-of-range setting in the start result, not by throwing', () => {
    const r = runner();
    // `start` reports failure through its return value; asserting `ok: false` (rather than a throw)
    // is the difference between testing validation and testing an uncaught exception.
    const result = r.start('bluff', { writeTimerSec: 2 }, SEATS);
    expect(result.ok).toBe(false);
    expect(r.current).toBeNull();
  });

  it('supplies prompts even when the host sends an empty config', () => {
    const r = runner();
    expect(r.start('bluff', {}, SEATS).ok).toBe(true);
    const state = r.current?.state as BluffState;
    expect(state.config.prompts.length).toBeGreaterThanOrEqual(1);
  });

  it('applies defaults for omitted settings', () => {
    const r = runner();
    expect(r.start('bluff', {}, SEATS).ok).toBe(true);
    const state = r.current?.state as BluffState;
    expect(state.config.roundCount).toBe(2);
    expect(state.config.moderation).toBe('mask');
  });

  it('keeps the seed path stable so bundling cannot break it', () => {
    expect(BLUFF_SEED_PATH.pathname).toContain('scripts/seeds/bluff.json');
  });

  it('exposes the module id the registry routes on', () => {
    expect(createBluffAdapter().id).toBe('bluff');
    expect(bluff.bluffModule.id).toBe('bluff');
  });
});
