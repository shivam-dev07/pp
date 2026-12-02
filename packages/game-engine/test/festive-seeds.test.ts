import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createRng } from '@party/protocol/runtime';
import { describe, expect, it } from 'vitest';

import { questionPackSchema, triviaConfigSchema } from '../src/trivia/config.js';
import { createTriviaModule, selectQuestions, triviaModule } from '../src/trivia/module.js';

/**
 * The Christmas & Bible pack ships as content, so it is tested like code.
 *
 * The corporate-unsafe-topic rule that applies to the general Trivia pack cannot apply here: this
 * pack is *about* religion by design, because a client asked for it. The tests below check the things
 * that still have to be true - valid schema, no duplicate ids, a real answer key, and a pack big
 * enough that a ten-question draw is not the same game twice.
 */

const packPath = fileURLToPath(new URL('../../../scripts/seeds/festive.json', import.meta.url));
const pack = questionPackSchema.parse(JSON.parse(readFileSync(packPath, 'utf8')));

describe('festive seed pack', () => {
  it('validates against the question schema', () => {
    expect(pack.version).toBe(1);
  });

  it('ships at least 40 questions, so repeated rounds vary', () => {
    expect(pack.questions.length).toBeGreaterThanOrEqual(40);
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
    // On a subject many people only half-remember, the reveal has to teach something.
    const missing = pack.questions.filter((q) => !q.explanation).map((q) => q.id);
    expect(missing).toEqual([]);
  });

  it('covers both Christmas and Bible content', () => {
    const categories = new Set(pack.questions.map((q) => q.category ?? 'none'));
    expect(categories.has('Christmas')).toBe(true);
    expect(categories.has('The Bible')).toBe(true);
    expect(categories.has('The Nativity')).toBe(true);
  });

  it('does not let the correct answer be the only long option', () => {
    /*
     * A tell: if the right answer is always the longest string, the quiz is guessable without any
     * knowledge. A little slack is fine - some answers are simply words - but not by a wide margin.
     */
    const tells = pack.questions.filter((q) => {
      const correct = (q.options[q.correctIndex] ?? '').length;
      const others = q.options.filter((_, i) => i !== q.correctIndex).map((o) => o.length);
      const avgOther = others.reduce((a, b) => a + b, 0) / others.length;
      return correct > avgOther + 12;
    });
    expect(tells.map((q) => q.id)).toEqual([]);
  });

  it('can be drawn into a playable game', () => {
    const cfg = triviaConfigSchema.parse({ questionCount: 10, shuffleQuestions: true });
    const drawn = selectQuestions(cfg, pack.questions, createRng(7));
    expect(drawn).toHaveLength(10);
    // Options are shuffled, so the drawn question must still point at the original answer text.
    for (const q of drawn) {
      const source = pack.questions.find((p) => p.id === q.id);
      expect(source, q.id).toBeDefined();
      expect(q.options[q.answerIndex]).toBe(source?.options[source.correctIndex]);
    }
  });

  it('can supply a full 50-question game, the configured maximum', () => {
    const cfg = triviaConfigSchema.parse({ questionCount: 50 });
    expect(() => selectQuestions(cfg, pack.questions, createRng(3))).not.toThrow();
  });
});

describe('createTriviaModule', () => {
  it('reuses the trivia rules under a new id', () => {
    const festive = createTriviaModule('festive');
    expect(festive.id).toBe('festive');
    // Same behaviour, different name: every rule function must be the one Trivia uses.
    expect(festive.validateConfig).toBe(triviaModule.validateConfig);
    expect(festive.init).toBe(triviaModule.init);
    expect(festive.onTick).toBe(triviaModule.onTick);
    expect(festive.onIntent).toBe(triviaModule.onIntent);
    expect(festive.onFacilitator).toBe(triviaModule.onFacilitator);
    expect(festive.standings).toBe(triviaModule.standings);
  });

  it('does not disturb the module it was built from', () => {
    createTriviaModule('festive');
    expect(triviaModule.id).toBe('trivia');
  });
});
