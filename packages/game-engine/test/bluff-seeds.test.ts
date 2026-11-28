import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { MAX_ANSWER_LENGTH, checkAnswer, isTooCloseToTruth } from '../src/bluff/text.js';

/**
 * The Bluff seed pack is *content*, and content rots: a prompt can be added without a truth, a
 * placeholder can accidentally give the answer away, or a "corporate-safe" claim can quietly stop
 * being true. These tests are the contract the pack has to keep.
 */

type BluffPrompt = {
  id: string;
  prompt: string;
  truth: string;
  placeholders: string[];
  category: string;
};

const PACK_PATH = new URL('../../../scripts/seeds/bluff.json', import.meta.url);
const RAW: unknown = JSON.parse(readFileSync(PACK_PATH, 'utf8'));

function prompts(): BluffPrompt[] {
  return RAW as BluffPrompt[];
}

const ALLOWED_CATEGORIES = new Set(['work', 'india', 'general']);

/**
 * Terms that must never appear in a seed prompt. This is the same corporate-safety rule the trivia
 * pack uses: a prompt shown on a stage in front of an entire company cannot mention politics,
 * religion, caste, or violence.
 */
const UNSAFE = /\b(politic\w*|election\w*|religio\w*|god|caste|wars?|kill\w*|death|die)\b/i;

describe('bluff seed pack: shape', () => {
  it('is a non-empty array', () => {
    expect(Array.isArray(RAW)).toBe(true);
    expect(prompts().length).toBeGreaterThanOrEqual(20);
  });

  it('has a unique id per prompt', () => {
    const ids = prompts().map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every prompt a non-empty prompt text, truth and at least two placeholders', () => {
    for (const entry of prompts()) {
      expect(entry.prompt.trim().length, entry.id).toBeGreaterThan(0);
      expect(entry.truth.trim().length, entry.id).toBeGreaterThan(0);
      expect(entry.placeholders.length, entry.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('uses only known categories', () => {
    for (const entry of prompts())
      expect(ALLOWED_CATEGORIES.has(entry.category), entry.id).toBe(true);
  });

  it('covers India, general knowledge and work', () => {
    const categories = new Set(prompts().map((p) => p.category));
    expect(categories).toEqual(new Set(['india', 'general', 'work']));
  });

  it('contains the blank marker the prompt implies', () => {
    // The prompt reads "is the ___." on screen, so the marker must be present or the question is
    // unreadable.
    for (const entry of prompts()) expect(entry.prompt, entry.id).toContain('___');
  });
});

describe('bluff seed pack: answers are playable', () => {
  it('keeps every truth within the answer length limit', () => {
    for (const entry of prompts()) {
      expect(Array.from(entry.truth).length, entry.id).toBeLessThanOrEqual(MAX_ANSWER_LENGTH);
    }
  });

  it('keeps every placeholder within the answer length limit', () => {
    for (const entry of prompts()) {
      for (const placeholder of entry.placeholders) {
        expect(Array.from(placeholder).length, `${entry.id}: ${placeholder}`).toBeLessThanOrEqual(
          MAX_ANSWER_LENGTH,
        );
      }
    }
  });

  it('never uses a placeholder that gives away the truth', () => {
    // A placeholder is shown when a player does not submit, so one that matches the truth (or is too
    // close to it) would hand out free points to whoever votes for it.
    for (const entry of prompts()) {
      for (const placeholder of entry.placeholders) {
        expect(
          isTooCloseToTruth(placeholder, entry.truth),
          `${entry.id}: "${placeholder}" is too close to "${entry.truth}"`,
        ).toBe(false);
      }
    }
  });

  it('never lets a placeholder be accepted as a valid submission for the same prompt', () => {
    // Belt and braces on the same property through the public validation predicate.
    for (const entry of prompts()) {
      for (const placeholder of entry.placeholders) {
        expect(checkAnswer(placeholder, entry.truth), `${entry.id}: ${placeholder}`).toBeNull();
      }
    }
  });

  it('has no placeholder duplicates inside one prompt', () => {
    for (const entry of prompts()) {
      const unique = new Set(entry.placeholders.map((p) => p.toLowerCase().trim()));
      expect(unique.size, entry.id).toBe(entry.placeholders.length);
    }
  });

  it('has no two prompts with the same truth (a repeated round would be trivial for returnees)', () => {
    const truths = prompts().map((p) => p.truth.toLowerCase().trim());
    for (const truth of truths) {
      expect(truths.filter((t) => t === truth).length, truth).toBe(1);
    }
  });
});

describe('bluff seed pack: corporate safety', () => {
  it('says nothing about politics, religion, caste or violence', () => {
    for (const entry of prompts()) {
      expect(UNSAFE.test(entry.prompt), `${entry.id}: ${entry.prompt}`).toBe(false);
      expect(UNSAFE.test(entry.truth), `${entry.id}: ${entry.truth}`).toBe(false);
      for (const placeholder of entry.placeholders) {
        expect(UNSAFE.test(placeholder), `${entry.id}: ${placeholder}`).toBe(false);
      }
    }
  });

  it('does not target any individual, group or protected characteristic', () => {
    // Coarse but useful: prompts must be about things and places, never about people's attributes.
    const ABOUT_PEOPLE = /\b(women|men|girls|boys|caste|race|religion|immigrant\w*|disabled)\b/i;
    for (const entry of prompts()) {
      expect(ABOUT_PEOPLE.test(entry.prompt), entry.id).toBe(false);
    }
  });
});
