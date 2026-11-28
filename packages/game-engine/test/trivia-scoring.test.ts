import { describe, expect, it } from 'vitest';

import { rankStandings } from '../src/index.js';
import {
  DEFAULT_TRIVIA_CONFIG,
  questionPackSchema,
  questionSchema,
  triviaConfigSchema,
} from '../src/trivia/config.js';
import { answerPoints, scoreCorrectAnswer, streakMultiplier } from '../src/trivia/scoring.js';

describe('trivia config', () => {
  it('defaults to a sensible corporate party game', () => {
    expect(DEFAULT_TRIVIA_CONFIG).toMatchObject({
      questionTimerSec: 20,
      pointsBase: 1000,
      speedBonus: true,
      streakBonus: true,
      teamMode: null,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
  });

  it.each<[Record<string, unknown>, string]>([
    [{ questionTimerSec: 4 }, 'timer below 5 s'],
    [{ questionTimerSec: 61 }, 'timer above 60 s'],
    [{ questionCount: 0 }, 'zero questions'],
    [{ pointsBase: 0 }, 'zero points'],
    [{ teamMode: 'median' }, 'unknown team mode'],
  ])('rejects %j (%s)', (patch) => {
    expect(triviaConfigSchema.safeParse(patch).success).toBe(false);
  });

  it.each([5, 60])('accepts the boundary timer of %i s', (questionTimerSec) => {
    expect(triviaConfigSchema.parse({ questionTimerSec }).questionTimerSec).toBe(questionTimerSec);
  });

  it.each([2, 3, 4])('accepts %i options', (n) => {
    const options = ['a', 'b', 'c', 'd'].slice(0, n);
    expect(
      questionSchema.safeParse({ id: 'q', text: 't', options, correctIndex: n - 1 }).success,
    ).toBe(true);
  });

  it('rejects more than 4 options and fewer than 2', () => {
    expect(
      questionSchema.safeParse({
        id: 'q',
        text: 't',
        options: ['a', 'b', 'c', 'd', 'e'],
        correctIndex: 0,
      }).success,
    ).toBe(false);
    expect(
      questionSchema.safeParse({ id: 'q', text: 't', options: ['a'], correctIndex: 0 }).success,
    ).toBe(false);
  });

  it('rejects a correctIndex that points past the options', () => {
    const result = questionSchema.safeParse({
      id: 'q',
      text: 't',
      options: ['a', 'b'],
      correctIndex: 2,
    });
    expect(result.success).toBe(false);
  });

  it('rejects duplicate options, including case and whitespace variants', () => {
    const result = questionSchema.safeParse({
      id: 'q',
      text: 't',
      options: ['Delhi', ' delhi '],
      correctIndex: 0,
    });
    expect(result.success).toBe(false);
  });

  it('accepts an image and explanation as optional extras', () => {
    const parsed = questionSchema.parse({
      id: 'q',
      text: 't',
      options: ['a', 'b'],
      correctIndex: 0,
      imageUrl: 'https://example.com/a.png',
      explanation: 'because',
    });
    expect(parsed.imageUrl).toBe('https://example.com/a.png');
    expect(parsed.explanation).toBe('because');
  });

  it('validates a whole pack and rejects an empty one', () => {
    expect(questionPackSchema.safeParse({ version: 1, questions: [] }).success).toBe(false);
    expect(
      questionPackSchema.safeParse({
        version: 1,
        questions: [{ id: 'q', text: 't', options: ['a', 'b'], correctIndex: 1 }],
      }).success,
    ).toBe(true);
  });
});

describe('scoreCorrectAnswer', () => {
  it('pays the full base plus bonus at the instant the question opens', () => {
    // 0.5 + 0.5 * 1 = 1.0
    expect(scoreCorrectAnswer(1000, 20_000, 20_000, true)).toBe(1000);
  });

  it('pays half base at the buzzer', () => {
    expect(scoreCorrectAnswer(1000, 0, 20_000, true)).toBe(500);
  });

  it('interpolates linearly in between', () => {
    // 0.5 + 0.5*0.5 = 0.75 -> 750
    expect(scoreCorrectAnswer(1000, 10_000, 20_000, true)).toBe(750);
  });

  it('ignores the clock when the speed bonus is disabled', () => {
    expect(scoreCorrectAnswer(1000, 0, 20_000, false)).toBe(1000);
    expect(scoreCorrectAnswer(1000, 20_000, 20_000, false)).toBe(1000);
  });

  it('rounds to a whole number', () => {
    // 1001 * 0.5 = 500.5 -> 501 (round half up)
    expect(scoreCorrectAnswer(1001, 0, 20_000, true)).toBe(501);
  });

  it('clamps out-of-range times instead of over- or under-paying', () => {
    expect(scoreCorrectAnswer(1000, 99_999, 20_000, true)).toBe(1000); // more than the window
    expect(scoreCorrectAnswer(1000, -5000, 20_000, true)).toBe(500); // answered "late"
  });

  it('does not divide by zero when a window is empty', () => {
    expect(scoreCorrectAnswer(1000, 1000, 0, true)).toBe(500);
  });
});

describe('streakMultiplier', () => {
  it('gives no bonus for the first correct answer or when disabled', () => {
    expect(streakMultiplier(1, true)).toBe(1);
    expect(streakMultiplier(0, true)).toBe(1);
    expect(streakMultiplier(9, false)).toBe(1);
  });

  it('adds 10% per consecutive correct answer', () => {
    expect(streakMultiplier(2, true)).toBeCloseTo(1.1);
    expect(streakMultiplier(3, true)).toBeCloseTo(1.2);
    expect(streakMultiplier(5, true)).toBeCloseTo(1.4);
  });

  it('caps at +50% however long the streak runs', () => {
    expect(streakMultiplier(6, true)).toBeCloseTo(1.5);
    expect(streakMultiplier(50, true)).toBeCloseTo(1.5);
  });
});

describe('answerPoints', () => {
  const baseArgs = {
    basePoints: 1000,
    timeRemainingMs: 20_000,
    windowMs: 20_000,
    speedBonusEnabled: true,
    streakBonusEnabled: true,
  };

  it('pays nothing for a wrong answer regardless of streak', () => {
    expect(answerPoints({ ...baseArgs, correct: false, consecutiveCorrect: 0 })).toBe(0);
  });

  it('pays the speed result for a first correct answer', () => {
    expect(answerPoints({ ...baseArgs, correct: true, consecutiveCorrect: 1 })).toBe(1000);
  });

  it('applies the streak multiplier on top of the speed result', () => {
    // half-time answer: 750 base-ish; streak of 3 -> x1.2 => 900
    expect(
      answerPoints({
        ...baseArgs,
        correct: true,
        timeRemainingMs: 10_000,
        consecutiveCorrect: 3,
      }),
    ).toBe(900);
  });

  it('respects each bonus being independently disabled', () => {
    const noSpeed = answerPoints({
      ...baseArgs,
      speedBonusEnabled: false,
      correct: true,
      timeRemainingMs: 0,
      consecutiveCorrect: 2,
    });
    expect(noSpeed).toBe(1100); // full base x1.1

    const noStreak = answerPoints({
      ...baseArgs,
      streakBonusEnabled: false,
      correct: true,
      consecutiveCorrect: 5,
    });
    expect(noStreak).toBe(1000);
  });

  it('caps the streak bonus at 50%', () => {
    expect(answerPoints({ ...baseArgs, correct: true, consecutiveCorrect: 99 })).toBe(1500);
  });
});

describe('rankStandings tie-break', () => {
  it('breaks equal scores by earlier cumulative answer time', () => {
    const standings = rankStandings([
      { playerId: 'slow', name: 'Slow', team: null, score: 900, tiebreak: 12_000 },
      { playerId: 'fast', name: 'Fast', team: null, score: 900, tiebreak: 4_000 },
    ]);
    expect(standings[0]?.playerId).toBe('fast');
  });
});
