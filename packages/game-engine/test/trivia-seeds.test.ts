import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createRng } from '@party/protocol/runtime';
import { describe, expect, it } from 'vitest';

import { questionPackSchema } from '../src/trivia/config.js';
import { triviaConfigSchema } from '../src/trivia/config.js';
import { selectQuestions } from '../src/trivia/module.js';

/**
 * The seed pack is shipped content, so it is tested like code: it must validate against the authoring
 * schema, contain no duplicate ids, and be playable end to end.
 */

const packPath = fileURLToPath(new URL('../../../scripts/seeds/trivia.json', import.meta.url));
const pack = questionPackSchema.parse(JSON.parse(readFileSync(packPath, 'utf8')));

describe('seed pack', () => {
  it('validates against the question schema', () => {
    expect(pack.version).toBe(1);
    expect(Array.isArray(pack.questions)).toBe(true);
  });

  it('ships at least 30 questions', () => {
    expect(pack.questions.length).toBeGreaterThanOrEqual(30);
  });

  it('has unique ids', () => {
    const ids = pack.questions.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every question has a valid, in-range correct answer', () => {
    for (const q of pack.questions) {
      expect(q.correctIndex, q.id).toBeGreaterThanOrEqual(0);
      expect(q.correctIndex, q.id).toBeLessThan(q.options.length);
      expect(q.options.length, q.id).toBeGreaterThanOrEqual(2);
      expect(q.options.length, q.id).toBeLessThanOrEqual(4);
    }
  });

  it('includes an explanation for every question', () => {
    // Explanations are part of the reveal; a missing one makes the reveal screen feel empty.
    const missing = pack.questions.filter((q) => !q.explanation).map((q) => q.id);
    expect(missing).toEqual([]);
  });

  it('covers both India-flavoured and general-knowledge content', () => {
    const categories = new Set(pack.questions.map((q) => q.category ?? 'none'));
    expect(categories.has('India')).toBe(true);
    expect(categories.has('General')).toBe(true);
  });

  it('is free of corporate-unsafe topics (no politics, religion or violence)', () => {
    // Word boundaries matter: without them "war" matches "software" and "Bhubaneswar".
    const banned = /\b(politic\w*|election\w*|religio\w*|god|caste|wars?|kill\w*|death|die)\b/i;
    const flagged = pack.questions.filter((q) => banned.test(`${q.text} ${q.options.join(' ')}`));
    expect(flagged.map((q) => q.id)).toEqual([]);
  });

  it('can be drawn into a playable game', () => {
    const cfg = triviaConfigSchema.parse({ questionCount: 10, shuffleQuestions: true });
    const drawn = selectQuestions(cfg, pack.questions, createRng(42));
    expect(drawn).toHaveLength(10);
    for (const q of drawn) {
      expect(q.options[q.answerIndex]).toBe(
        pack.questions.find((p) => p.id === q.id)?.options[
          pack.questions.find((p) => p.id === q.id)?.correctIndex ?? 0
        ],
      );
    }
  });
});
