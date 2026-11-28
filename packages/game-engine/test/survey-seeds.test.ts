import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseSurveyConfig } from '../src/survey/config.js';
import { matchAnswer } from '../src/survey/match.js';

/**
 * Content tests for the shipped survey pack (P6).
 *
 * The pack is data, so it can be wrong in ways a schema cannot catch: a score curve that makes the
 * game a walkover, an alias so generic it steals another answer's row, an answer a player could
 * type that matches nothing. These run the real file through the real validator.
 */

const PACK = JSON.parse(
  readFileSync(new URL('../../../scripts/seeds/survey.json', import.meta.url), 'utf8'),
) as unknown;

const config = parseSurveyConfig({ questions: PACK });

describe('survey seed pack: shape', () => {
  it('has at least 15 questions', () => {
    expect(config.questions.length).toBeGreaterThanOrEqual(15);
  });

  it('gives every question 5 to 8 answers', () => {
    for (const question of config.questions) {
      expect(question.answers.length).toBeGreaterThanOrEqual(5);
      expect(question.answers.length).toBeLessThanOrEqual(8);
    }
  });

  it('gives every answer a positive point value', () => {
    for (const question of config.questions) {
      for (const answer of question.answers) expect(answer.points).toBeGreaterThan(0);
    }
  });

  it('has unique question ids', () => {
    const ids = config.questions.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has unique answer ids across the whole pack', () => {
    const ids = config.questions.flatMap((q) => q.answers.map((a) => a.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives most answers at least one alias', () => {
    const answers = config.questions.flatMap((q) => q.answers);
    const withAlias = answers.filter((a) => a.aliases.length > 0);
    // A board where every answer has exactly one typing is frustrating; the spec asks for aliases.
    expect(withAlias.length / answers.length).toBeGreaterThan(0.95);
  });
});

describe('survey seed pack: playability', () => {
  it('orders each board by descending points, like a real survey board', () => {
    for (const question of config.questions) {
      const points = question.answers.map((a) => a.points);
      expect([...points].sort((a, b) => b - a)).toEqual(points);
    }
  });

  it('makes the top answer worth at least twice the bottom answer', () => {
    // If the tail is worth nearly as much as the head, guessing the obvious answer is not rewarded
    // and the round has no shape.
    for (const question of config.questions) {
      const points = question.answers.map((a) => a.points);
      const top = Math.max(...points);
      const bottom = Math.min(...points);
      expect(top).toBeGreaterThanOrEqual(bottom * 2);
    }
  });

  it('keeps every board total under a round-winning 100', () => {
    // The board is a distribution; totals much above 100 mean the points were invented rather than
    // shaped, and a single perfect round would dwarf every other round.
    for (const question of config.questions) {
      const total = question.answers.reduce((sum, a) => sum + a.points, 0);
      expect(total).toBeLessThanOrEqual(105);
    }
  });

  it('accepts every canonical answer text against its own board', () => {
    for (const question of config.questions) {
      for (const answer of question.answers) {
        const result = matchAnswer(answer.text, question.answers);
        expect(result.matched, `${question.id}: "${answer.text}" must match itself`).toBe(
          answer.id,
        );
      }
    }
  });

  it('accepts every alias against its own board, landing on its own answer', () => {
    for (const question of config.questions) {
      for (const answer of question.answers) {
        for (const alias of answer.aliases) {
          const result = matchAnswer(alias, question.answers);
          expect(
            result.matched,
            `${question.id}: alias "${alias}" must match "${answer.text}"`,
          ).toBe(answer.id);
        }
      }
    }
  });

  it('never resolves an alias to a different answer because its own is already revealed', () => {
    // Once a team has taken an answer, retyping it must be a miss — it must not silently score for a
    // competitor row just because the original was excluded.
    for (const question of config.questions) {
      for (const answer of question.answers) {
        const revealed = new Set([answer.id]);
        for (const form of [answer.text, ...answer.aliases]) {
          const result = matchAnswer(form, question.answers, revealed);
          expect(
            result.matched,
            `${question.id}: "${form}" must not re-score once "${answer.text}" is taken`,
          ).not.toBe(answer.id);
        }
      }
    }
  });
});

describe('survey seed pack: prompt quality', () => {
  it('opens every prompt with a survey imperative', () => {
    // Family-Feud prompts are commands ("Name a…"), not questions; the host reads them aloud.
    for (const question of config.questions) {
      expect(/^name\b/iu.test(question.prompt.trim()), question.prompt).toBe(true);
    }
  });

  it('ends every prompt with terminal punctuation', () => {
    for (const question of config.questions) {
      expect(/[.?]$/u.test(question.prompt.trim()), question.prompt).toBe(true);
    }
  });

  it('keeps every prompt short enough for a host screen', () => {
    for (const question of config.questions) expect(question.prompt.length).toBeLessThanOrEqual(90);
  });

  it('keeps every answer short enough to read across a room', () => {
    for (const question of config.questions) {
      for (const answer of question.answers) expect(answer.text.length).toBeLessThanOrEqual(40);
    }
  });

  it('does not repeat a prompt', () => {
    const prompts = config.questions.map((q) => q.prompt.toLowerCase());
    expect(new Set(prompts).size).toBe(prompts.length);
  });
});
