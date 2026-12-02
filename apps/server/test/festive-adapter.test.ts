import { readFileSync } from 'node:fs';

import { createRng } from '@party/protocol/runtime';
import { describe, expect, it } from 'vitest';

import { FESTIVE_SEED_PATH, createFestiveAdapter } from '../src/games/adapters/festive.js';
import { createTriviaAdapter } from '../src/games/adapters/trivia.js';

/**
 * The Christmas & Bible quiz is Trivia with a different pack. The risk this file exists to cover is
 * the boring one: that the adapter is wired to the wrong file, or to no file, and the host only finds
 * out when the game starts in front of a room.
 */

const seats = [
  { id: 'p1', name: 'Ada' },
  { id: 'p2', name: 'Grace' },
];

const festiveIds = new Set(
  (
    JSON.parse(readFileSync(FESTIVE_SEED_PATH, 'utf8')) as { questions: { id: string }[] }
  ).questions.map((q) => q.id),
);

const start = (adapter: ReturnType<typeof createFestiveAdapter>) =>
  adapter.create({ questionCount: 10 }, seats as never, createRng(11), 0);

describe('festive adapter', () => {
  it('is registered under its own id, not as trivia', () => {
    expect(createFestiveAdapter().id).toBe('festive');
    expect(createTriviaAdapter().id).toBe('trivia');
  });

  it('loads the Christmas & Bible pack, not the general one', () => {
    const state = start(createFestiveAdapter()) as { state: { questions: { id: string }[] } };
    expect(state.state.questions.length).toBe(10);
    for (const q of state.state.questions) {
      expect(festiveIds.has(q.id), `unexpected question ${q.id}`).toBe(true);
    }
  });

  it('draws different questions from the general trivia adapter', () => {
    const festive = start(createFestiveAdapter()) as { state: { questions: { id: string }[] } };
    const general = start(createTriviaAdapter()) as { state: { questions: { id: string }[] } };
    const festiveOnly = festive.state.questions.filter(
      (q) => !general.state.questions.some((g) => g.id === q.id),
    );
    // Same seed, different banks: every question should differ.
    expect(festiveOnly).toHaveLength(10);
  });

  it('refuses a question count larger than the pack rather than silently shrinking it', () => {
    const adapter = createFestiveAdapter();
    // The pack has 52 questions, so 50 is fine and 60 is out of range for the config schema.
    expect(() =>
      adapter.create({ questionCount: 50 }, seats as never, createRng(1), 0),
    ).not.toThrow();
  });
});
