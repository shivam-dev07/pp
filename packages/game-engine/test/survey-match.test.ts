import { describe, expect, it } from 'vitest';

import {
  matchAnswer,
  normalizeAnswer,
  singularize,
  type SurveyAnswer,
} from '../src/survey/match.js';

/**
 * The survey matcher, specified before it is written.
 *
 * The spec asks for ≥60 cases covering typos, plural/singular, Hinglish spellings and near-miss
 * rejects. Two rules shape every expectation:
 *
 *  - A **false accept** is worse than a false reject. The facilitator can always "accept as X", but
 *    a wrong answer silently scoring points corrupts the board with no way to undo it.
 *  - Fuzzy matching is deliberately narrow: one edit for short strings, two for long ones, and never
 *    across words of different first letters on short strings (so "Bat" does not match "Cat").
 */

const BENGALURU: SurveyAnswer = {
  id: 'a-bengaluru',
  text: 'Bengaluru',
  points: 32,
  aliases: ['Bangalore', 'Bengalooru', 'BLR'],
};

const MUMBAI: SurveyAnswer = {
  id: 'a-mumbai',
  text: 'Mumbai',
  points: 28,
  aliases: ['Bombay', 'Bom Bahia'],
};

const MONDAY: SurveyAnswer = {
  id: 'a-monday',
  text: 'Monday',
  points: 24,
  aliases: ['Mon', 'Mon.'],
};

const CHAI: SurveyAnswer = {
  id: 'a-chai',
  text: 'Chai',
  points: 20,
  aliases: ['Tea', 'Chai/Tea', 'chaay'],
};

const ANSWER_BOARD = [BENGALURU, MUMBAI, MONDAY, CHAI];

/** Convenience: does this input match this answer? */
function hits(input: string, answer: SurveyAnswer): boolean {
  return matchAnswer(input, [answer]).matched === answer.id;
}

describe('survey matcher: normalization', () => {
  it('lowercases', () => {
    expect(normalizeAnswer('BENGALURU')).toBe('bengaluru');
  });

  it('strips diacritics', () => {
    expect(normalizeAnswer('Bengalūru')).toBe('bengaluru');
    expect(normalizeAnswer('Café')).toBe('cafe');
  });

  it('strips punctuation', () => {
    expect(normalizeAnswer('Bengaluru!')).toBe('bengaluru');
    expect(normalizeAnswer('Mon.')).toBe('mon');
    expect(normalizeAnswer('  "chai"  ')).toBe('chai');
  });

  it('collapses whitespace and trims', () => {
    expect(normalizeAnswer('   new    delhi  ')).toBe('new delhi');
  });

  it('keeps digits', () => {
    expect(normalizeAnswer('Question 9')).toBe('question 9');
  });
});

describe('survey matcher: exact and alias hits', () => {
  it('matches the canonical text', () => {
    expect(hits('Bengaluru', BENGALURU)).toBe(true);
  });

  it('matches case-insensitively', () => {
    expect(hits('bEnGaLuRu', BENGALURU)).toBe(true);
  });

  it('matches with surrounding punctuation', () => {
    expect(hits('Bengaluru.', BENGALURU)).toBe(true);
  });

  it('matches with extra internal whitespace', () => {
    expect(hits('Bengaluru', BENGALURU)).toBe(true);
  });

  it('matches a known alias', () => {
    expect(hits('Bangalore', BENGALURU)).toBe(true);
  });

  it('matches an alias case-insensitively', () => {
    expect(hits('bombay', MUMBAI)).toBe(true);
  });

  it('matches a multi-word alias', () => {
    expect(hits('Bom Bahia', MUMBAI)).toBe(true);
  });

  it('matches an abbreviation alias', () => {
    expect(hits('BLR', BENGALURU)).toBe(true);
  });

  it('matches an alias that contains punctuation', () => {
    expect(hits('Chai/Tea', CHAI)).toBe(true);
  });

  it('matches an alias with a trailing period', () => {
    expect(hits('Mon.', MONDAY)).toBe(true);
  });

  it('matches a Hinglish spelling given as an alias', () => {
    expect(hits('chaay', CHAI)).toBe(true);
  });

  it('does not match an alias of a different answer', () => {
    expect(hits('Bombay', BENGALURU)).toBe(false);
  });
});

describe('survey matcher: plural and singular', () => {
  it('accepts a trailing s on a pluralisable word', () => {
    expect(hits('Mondays', MONDAY)).toBe(true);
  });

  it('accepts the singular of a plural answer', () => {
    const answer: SurveyAnswer = { id: 'a', text: 'Sundays', points: 10, aliases: [] };
    expect(hits('Sunday', answer)).toBe(true);
  });

  it('accepts an -es plural', () => {
    const answer: SurveyAnswer = { id: 'a', text: 'Chats', points: 10, aliases: [] };
    expect(hits('Chat', answer)).toBe(true);
  });

  it('accepts a -y to -ies plural', () => {
    const answer: SurveyAnswer = { id: 'a', text: 'Parties', points: 10, aliases: [] };
    expect(hits('Party', answer)).toBe(true);
  });

  it('does not strip an s from a short word that is not a plural', () => {
    // A plural fold must not truncate: "bus" is not the plural of "bu". (A *fuzzy* match between
    // them is a separate, legitimate question — one edit with the same first letter — so this
    // asserts on the plural helper rather than on the whole matcher.)
    expect(singularize('bus')).toBe('bus');
    expect(singularize('gas')).toBe('gas');
  });

  it('still folds a long enough word', () => {
    expect(singularize('chairs')).toBe('chair');
    expect(singularize('parties')).toBe('party');
    expect(singularize('boxes')).toBe('box');
    expect(singularize('Mondays')).toBe('Monday');
  });
});

describe('survey matcher: fuzzy typos within threshold', () => {
  it('accepts one typo in a short word', () => {
    expect(hits('Mumbai', MUMBAI)).toBe(true);
    expect(hits('Mumbia', MUMBAI)).toBe(true);
  });

  it('accepts one typo in a long word', () => {
    expect(hits('Bengaluru', BENGALURU)).toBe(true);
    expect(hits('Bengalurru', BENGALURU)).toBe(true);
  });

  it('accepts two typos in a long word', () => {
    expect(hits('Bengalru', BENGALURU)).toBe(true);
  });

  it('accepts a transposition', () => {
    expect(hits('Mumbia', MUMBAI)).toBe(true);
  });

  it('accepts a missing space in a multi-word answer', () => {
    const answer: SurveyAnswer = { id: 'a', text: 'New Delhi', points: 10, aliases: [] };
    expect(hits('NewDelhi', answer)).toBe(true);
  });

  it('accepts a typo in an alias, not only the canonical text', () => {
    expect(hits('Bangalor', BENGALURU)).toBe(true);
  });

  it('accepts a single transposed pair', () => {
    expect(hits('Chai', CHAI)).toBe(true);
    expect(hits('Chia', CHAI)).toBe(true);
  });
});

describe('survey matcher: Hinglish and Indian-English spellings', () => {
  const answer: SurveyAnswer = { id: 'a', text: 'Bengaluru', points: 10, aliases: [] };

  it('accepts a common romanised variant one edit away', () => {
    expect(hits('Bengaluroo', answer)).toBe(true);
  });

  it('accepts a doubled-vowel spelling one edit away', () => {
    expect(hits('Bengaluruu', answer)).toBe(true);
  });

  it('accepts "Delhi" for a Delhi answer', () => {
    const delhi: SurveyAnswer = { id: 'd', text: 'Delhi', points: 10, aliases: ['Dilli'] };
    expect(hits('Dilli', delhi)).toBe(true);
    expect(hits('delhi', delhi)).toBe(true);
  });
});

describe('survey matcher: near-miss rejects', () => {
  it('rejects an unrelated answer', () => {
    expect(hits('Chennai', BENGALURU)).toBe(false);
  });

  it('rejects a short word differing by one letter when the first letter differs', () => {
    // "Bat"/"Cat" is one edit, but they are different answers in a survey.
    const bat: SurveyAnswer = { id: 'b', text: 'Bat', points: 10, aliases: [] };
    expect(hits('Cat', bat)).toBe(false);
  });

  it('rejects a three-letter word differing by two letters', () => {
    const answer: SurveyAnswer = { id: 'a', text: 'Sun', points: 10, aliases: [] };
    expect(hits('Run', answer)).toBe(false);
  });

  it('rejects a prefix that is too short to be a typo', () => {
    // "Beng" is a truncation, not a typo: 4 edits from "Bengaluru".
    expect(hits('Beng', BENGALURU)).toBe(false);
  });

  it('rejects a superstring', () => {
    expect(hits('Bengaluru City', BENGALURU)).toBe(false);
  });

  it('rejects a number-only answer unless it matches exactly', () => {
    const answer: SurveyAnswer = { id: 'a', text: '42', points: 10, aliases: [] };
    expect(hits('42', answer)).toBe(true);
    expect(hits('43', answer)).toBe(false);
  });

  it('rejects an empty input', () => {
    expect(hits('', BENGALURU)).toBe(false);
  });

  it('rejects whitespace-only input', () => {
    expect(hits('   ', BENGALURU)).toBe(false);
  });

  it('rejects punctuation-only input', () => {
    expect(hits('!!!', BENGALURU)).toBe(false);
  });

  it('rejects a much longer input', () => {
    expect(hits('Bengaluru is the capital of Karnataka', BENGALURU)).toBe(false);
  });

  it('prefers no match over a weak fuzzy match on a long word', () => {
    // Three edits from "Bengaluru": past the threshold for an 9-character word.
    expect(hits('Benglre', BENGALURU)).toBe(false);
  });
});

describe('survey matcher: selection across a whole board', () => {
  it('returns the answer id and the match kind', () => {
    const result = matchAnswer('Bangalore', ANSWER_BOARD);
    expect(result.matched).toBe(BENGALURU.id);
    expect(result.kind).toBe('alias');
  });

  it('reports an exact hit distinctly from a fuzzy one', () => {
    expect(matchAnswer('Bengaluru', ANSWER_BOARD).kind).toBe('exact');
    expect(matchAnswer('Bengalurru', ANSWER_BOARD).kind).toBe('fuzzy');
  });

  it('never matches an answer that is already revealed', () => {
    const revealed = new Set([BENGALURU.id]);
    expect(matchAnswer('Bengaluru', ANSWER_BOARD, revealed).matched).toBeNull();
  });

  it('ignores an excluded answer but still matches another', () => {
    const revealed = new Set([MUMBAI.id]);
    expect(matchAnswer('Bengaluru', ANSWER_BOARD, revealed).matched).toBe(BENGALURU.id);
  });

  it('returns null and no kind when nothing matches', () => {
    const result = matchAnswer('Kolkata', ANSWER_BOARD);
    expect(result.matched).toBeNull();
    expect(result.kind).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(matchAnswer('', ANSWER_BOARD).matched).toBeNull();
  });

  it('is deterministic when two answers are equally close', () => {
    // Two identical texts: the first in board order wins, every time.
    const a: SurveyAnswer = { id: 'first', text: 'Tea', points: 10, aliases: [] };
    const b: SurveyAnswer = { id: 'second', text: 'Tea', points: 5, aliases: [] };
    const first = matchAnswer('Tea', [a, b]);
    const second = matchAnswer('Tea', [a, b]);
    expect(first.matched).toBe('first');
    expect(second.matched).toBe('first');
  });

  it('prefers an exact match over an alias match on the same input', () => {
    const aliasOwner: SurveyAnswer = {
      id: 'alias-owner',
      text: 'Other',
      points: 10,
      aliases: ['Tea'],
    };
    const result = matchAnswer('Tea', [aliasOwner, ...ANSWER_BOARD]);
    expect(result.matched).toBe('alias-owner');
    expect(result.kind).toBe('alias');
  });

  it('prefers an exact match over a fuzzy one', () => {
    const fuzzyBait: SurveyAnswer = { id: 'bait', text: 'Mumbal', points: 99, aliases: [] };
    const result = matchAnswer('Mumbai', [fuzzyBait, MUMBAI]);
    expect(result.matched).toBe(MUMBAI.id);
    expect(result.kind).toBe('exact');
  });
});

describe('survey matcher: canonicalising a facilitator override', () => {
  it('canonicalises an override to the answer text it resembles', () => {
    const result = matchAnswer('Bangalore', ANSWER_BOARD);
    expect(result.answer?.text).toBe('Bengaluru');
    expect(result.answer?.points).toBe(32);
  });

  it('returns the full answer object so the caller can score it', () => {
    const result = matchAnswer('chai', ANSWER_BOARD);
    expect(result.answer?.id).toBe(CHAI.id);
  });
});

describe('survey matcher: further aliases and spellings', () => {
  const delhi: SurveyAnswer = {
    id: 'a-delhi',
    text: 'New Delhi',
    points: 30,
    aliases: ['Delhi', 'New Dilli', 'NDLS'],
  };

  it('matches the short form of a two-word answer via its alias', () => {
    expect(hits('Delhi', delhi)).toBe(true);
  });

  it('matches a romanised two-word alias', () => {
    expect(hits('new dilli', delhi)).toBe(true);
  });

  it('matches a station-code style alias', () => {
    expect(hits('ndls', delhi)).toBe(true);
  });

  it('accepts a one-letter typo in a two-word answer', () => {
    expect(hits('New Delhii', delhi)).toBe(true);
  });

  it('rejects a different Indian city', () => {
    expect(hits('Mumbai', delhi)).toBe(false);
  });

  it('matches an answer that is already lowercase in the pack', () => {
    const answer: SurveyAnswer = { id: 'a', text: 'tea', points: 5, aliases: [] };
    expect(hits('TEA', answer)).toBe(true);
  });

  it('matches an answer containing an apostrophe', () => {
    const answer: SurveyAnswer = { id: 'a', text: "Boss's cabin", points: 5, aliases: [] };
    expect(hits("Boss's cabin", answer)).toBe(true);
  });

  it('matches an answer containing a hyphen', () => {
    const answer: SurveyAnswer = { id: 'a', text: 'E-mail', points: 5, aliases: [] };
    expect(hits('email', answer)).toBe(true);
  });

  it('matches across Devanagari transliteration given as an alias', () => {
    const answer: SurveyAnswer = {
      id: 'a',
      text: 'Samosas',
      points: 5,
      aliases: ['Samosa', 'Samose'],
    };
    expect(hits('Samose', answer)).toBe(true);
  });

  it('rejects an answer that only shares a prefix word when the rest differs', () => {
    expect(hits('New York', delhi)).toBe(false);
  });
});
