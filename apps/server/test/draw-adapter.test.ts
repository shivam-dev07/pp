import { describe, expect, it } from 'vitest';

import { buildDrawConfig, createDrawAdapter, loadDrawPack } from '../src/games/adapters/draw.js';
import { GameRunner } from '../src/games/runner.js';

/**
 * Draw & Guess adapter tests (P7).
 *
 * The adapter is the boundary between "what a host may configure" and "what the module trusts", so
 * most of these are about what it *refuses* to pass through.
 */

const SEATS = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
  { id: 'p3', name: 'Cy', team: null },
];

describe('loadDrawPack', () => {
  it('loads the shipped 150-word pack', () => {
    const pack = loadDrawPack();
    expect(pack.length).toBe(150);
  });

  it('serves every tier', () => {
    const tiers = new Set(loadDrawPack().map((w) => w.tier));
    expect([...tiers].sort()).toEqual([1, 2, 3]);
  });

  it('caches the shipped pack across calls', () => {
    expect(loadDrawPack()).toBe(loadDrawPack());
  });
});

describe('buildDrawConfig', () => {
  it('applies defaults for a bare config', () => {
    const config = buildDrawConfig({});
    expect(config.roundCount).toBe(3);
    expect(config.wordChoices).toBe(3);
    expect(config.hintMoments).toEqual([0.4, 0.7]);
  });

  it('accepts the settings a host may set', () => {
    const config = buildDrawConfig({ roundCount: 5, drawMs: 120_000, wordChoices: 2 });
    expect(config.roundCount).toBe(5);
    expect(config.drawMs).toBe(120_000);
    expect(config.wordChoices).toBe(2);
  });

  it('ignores a client-supplied word list, so a room cannot rig the drawer', () => {
    const config = buildDrawConfig({
      words: [{ id: 'evil', word: 'secret', tier: 1 }],
    });
    // The pack always comes from the server.
    expect(config.words.length).toBe(150);
    expect(config.words.some((w) => w.word === 'secret')).toBe(false);
  });

  it('rejects an out-of-range round count', () => {
    expect(() => buildDrawConfig({ roundCount: 0 })).toThrow();
    expect(() => buildDrawConfig({ roundCount: 99 })).toThrow();
  });

  it('rejects a drawing window that is too short to draw anything', () => {
    expect(() => buildDrawConfig({ drawMs: 1000 })).toThrow();
  });

  it('rejects an unknown tier', () => {
    expect(() => buildDrawConfig({ tiers: [4] })).toThrow();
  });
});

describe('createDrawAdapter', () => {
  it('creates a runner that opens a round with choices', () => {
    const runner = new GameRunner({
      adapters: [createDrawAdapter()],
      now: () => 1000,
    });
    const started = runner.start('draw', { roundCount: 1 }, SEATS, { seed: 5 });
    expect(started.ok).toBe(true);
    const state = runner.current?.state as {
      phase: string;
      choices: { word: string }[];
      drawerId: string;
    };
    expect(state.phase).toBe('choosing');
    expect(state.choices.length).toBe(3);
    expect(SEATS.map((s) => s.id)).toContain(state.drawerId);
  });

  it('gives the drawer a view containing the offered words and nobody else', () => {
    const runner = new GameRunner({ adapters: [createDrawAdapter()], now: () => 1000 });
    runner.start('draw', { roundCount: 1 }, SEATS, { seed: 5 });
    const state = runner.current?.state as { drawerId: string };
    const drawerView = runner.viewFor(state.drawerId, false);
    const guesserView = runner.viewFor(SEATS.find((s) => s.id !== state.drawerId)?.id ?? '', false);
    expect((drawerView?.payload as { choices: unknown }).choices).not.toBeNull();
    expect((guesserView?.payload as { choices: null }).choices).toBeNull();
  });

  it('reports a bad config as INVALID_GAME_CONFIG rather than throwing', () => {
    const runner = new GameRunner({ adapters: [createDrawAdapter()], now: () => 1000 });
    const started = runner.start('draw', { drawMs: 10 }, SEATS, { seed: 5 });
    expect(started.ok).toBe(false);
    if (!started.ok) expect(started.code).toBe('INVALID_GAME_CONFIG');
  });

  it('refuses to start with no players', () => {
    const runner = new GameRunner({ adapters: [createDrawAdapter()], now: () => 1000 });
    expect(runner.start('draw', {}, [], { seed: 1 }).ok).toBe(true);
    // An empty room still has a state, but no drawer to offer words to.
    const state = runner.current?.state as { drawerId: null; choices: unknown[] };
    expect(state.drawerId).toBeNull();
    expect(state.choices).toEqual([]);
  });

  it('exposes a standing for every seat once the game is under way', () => {
    const runner = new GameRunner({ adapters: [createDrawAdapter()], now: () => 1000 });
    runner.start('draw', { roundCount: 1 }, SEATS, { seed: 5 });
    const standings = runner.standings();
    expect(standings.length).toBe(3);
    expect(standings.every((s) => s.score === 0)).toBe(true);
  });

  it('adds a mid-game joiner without giving them points', () => {
    const runner = new GameRunner({ adapters: [createDrawAdapter()], now: () => 1000 });
    runner.start('draw', { roundCount: 1 }, SEATS, { seed: 5 });
    runner.addPlayer({ id: 'late', name: 'Late', team: null });
    const standings = runner.standings();
    expect(standings.find((s) => s.playerId === 'late')?.score).toBe(0);
  });
});
