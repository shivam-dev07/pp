import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseDrawPack } from '../src/draw/config.js';
import { judgeGuess, normalizeWord } from '../src/draw/text.js';

/**
 * Content tests for the shipped Draw & Guess pack.
 *
 * A pack is data, and data rots: someone adds a word with a trailing space, duplicates "ice cream"
 * and "icecream", or ships a word that cannot be drawn. These tests are about the *pack*, not the
 * engine, so they live apart from the module tests and can fail for reasons that have nothing to do
 * with the rules.
 */

const raw: unknown = JSON.parse(
  readFileSync(new URL('../../../scripts/seeds/draw.json', import.meta.url), 'utf8'),
);
const pack = parseDrawPack(raw);

describe('draw seed pack', () => {
  it('has the 150 words the spec asks for', () => {
    expect(pack.length).toBe(150);
  });

  it('has 50 words in each of the three tiers', () => {
    for (const tier of [1, 2, 3] as const) {
      expect(pack.filter((w) => w.tier === tier).length).toBe(50);
    }
  });

  it('has unique ids', () => {
    expect(new Set(pack.map((w) => w.id)).size).toBe(pack.length);
  });

  it('has no two words that normalize to the same string', () => {
    // "ice cream" and "icecream" both normalize to "icecream": a guess would be correct for one and
    // wrong for the other depending on which was dealt, which is unfair and unexplainable.
    const seen = new Map<string, string>();
    for (const word of pack) {
      const key = normalizeWord(word.word);
      const other = seen.get(key);
      expect(other, `"${word.word}" collides with "${other ?? ''}"`).toBeUndefined();
      seen.set(key, word.word);
    }
  });

  it('has no empty or whitespace-padded words', () => {
    for (const { word } of pack) {
      expect(word).toBe(word.trim());
      expect(normalizeWord(word).length).toBeGreaterThan(0);
    }
  });

  it('is entirely lower case, so display and comparison agree', () => {
    for (const { word } of pack) {
      expect(word).toBe(word.toLowerCase());
    }
  });

  it('is made of letters only, so it can be typed on a phone keyboard', () => {
    for (const { word } of pack) {
      expect(/^[a-z]+$/u.test(word), `"${word}" is not plain letters`).toBe(true);
    }
  });

  it('keeps every word short enough to draw in under two minutes', () => {
    for (const { word } of pack) {
      expect(word.length).toBeLessThanOrEqual(16);
    }
  });

  it('never produces "so close" for an unrelated pair of words in the pack', () => {
    // If two different words sat one edit apart, players would get misleading "so close" feedback
    // for a genuinely different answer. ("cat"/"car" is excluded by the short-word rule.)
    const collisions: string[] = [];
    for (const a of pack) {
      for (const b of pack) {
        if (a.id === b.id) continue;
        if (judgeGuess(a.word, b.word) === 'close') collisions.push(`${a.word}~${b.word}`);
      }
    }
    expect(collisions.slice(0, 5)).toEqual([]);
  });

  it('is accepted by one guess of its own every word, case-insensitively', () => {
    for (const { word } of pack) {
      expect(judgeGuess(word.toUpperCase(), word)).toBe('correct');
    }
  });

  it('contains no obvious filler or non-corporate content', () => {
    // A crude guard, not a full moderation pass: the pack is curated, and this catches a stray
    // placeholder or a word added by habit from another game's seed file.
    const banned = ['todo', 'placeholder', 'lorem', 'xxx', 'test'];
    for (const { word } of pack) {
      expect(banned).not.toContain(word);
    }
  });
});
