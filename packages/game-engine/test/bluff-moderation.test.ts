import { describe, expect, it } from 'vitest';

import {
  PUBLIC_BLOCKED_TERMS,
  blockedTerms,
  foldForMatching,
  foldVariants,
  isAbusive,
  screenText,
} from '../src/bluff/moderation.js';

describe('moderation: foldForMatching', () => {
  it('lowercases and strips punctuation', () => {
    expect(foldForMatching('Hello, World!')).toBe('hello world');
  });

  it('leaves ambiguous digits for the variant expansion to resolve', () => {
    // foldForMatching keeps digits: "4" is "a" in "h4ck" but "u" in "f4ck", so one fold would have
    // to guess. foldVariants enumerates every reading instead.
    expect(foldForMatching('f4ck3r')).toBe('f4ck3r');
    expect(foldVariants('f4ck')).toContain('fuck');
    expect(foldVariants('sh1t')).toContain('shit');
    expect(foldVariants('b1tch')).toContain('bitch');
  });

  it('collapses long character runs so padding does not evade the filter', () => {
    expect(foldForMatching('fuuuuuck')).toBe('fuck');
    expect(foldForMatching('shiiiiiit')).toBe('shit');
  });

  it('removes separators used to break words up', () => {
    expect(foldForMatching('f-u-c-k')).toBe('fuck');
    expect(foldForMatching('f_u_c_k')).toBe('fuck');
    expect(foldForMatching('f*u*c*k')).toBe('fuck');
  });

  it('keeps letter spacing when it is not a separator (so spaced-out evasion stays visible)', () => {
    // "f u c k" keeps its spaces, which the spaced-letter-run rule then catches.
    expect(foldForMatching('f u c k')).toBe('f u c k');
  });
});

describe('moderation: the blocklist', () => {
  it('is non-empty and lowercase', () => {
    const terms = blockedTerms();
    expect(terms.length).toBeGreaterThan(20);
    expect(terms.every((t) => t === t.toLowerCase())).toBe(true);
  });

  it('has no duplicates', () => {
    const terms = blockedTerms();
    expect(new Set(terms).size).toBe(terms.length);
  });

  it('exposes a public copy that cannot mutate the real list', () => {
    const copy = [...PUBLIC_BLOCKED_TERMS];
    const before = blockedTerms().length;
    expect(copy.length).toBe(before);
    // The exported array is a copy, so mutating it must not affect the filter.
    copy.push('zzz-not-a-term');
    expect(blockedTerms()).not.toContain('zzz-not-a-term');
    expect(PUBLIC_BLOCKED_TERMS).not.toContain('zzz-not-a-term');
  });
});

describe('moderation: English samples are blocked', () => {
  const samples = [
    'fuck this game',
    'FUCK',
    'F.u.c.k',
    'fuuuuuck',
    'what a shit answer',
    'you are a bitch',
    'this is bullshit',
    'stupid asshole',
    'f4ck3r',
  ];

  for (const sample of samples) {
    it(`blocks: ${sample}`, () => {
      expect(isAbusive(sample)).toBe(true);
    });
  }
});

describe('moderation: Hinglish samples are blocked', () => {
  const samples = [
    'chutiya answer',
    'kya madarchod hai',
    'bhenchod kya likha',
    'gandu team',
    'saala kuch nahi',
    'randi rona',
    'bhosdike',
    'harami log',
    'chutiye',
  ];

  for (const sample of samples) {
    it(`blocks: ${sample}`, () => {
      expect(isAbusive(sample)).toBe(true);
    });
  }
});

describe('moderation: spaced-out evasion is caught', () => {
  it('blocks a four-letter term spelled out with spaces', () => {
    expect(isAbusive('f u c k')).toBe(true);
    expect(isAbusive('s h i t')).toBe(true);
  });

  it('blocks a five-letter term spelled out with spaces', () => {
    expect(isAbusive('b i t c h')).toBe(true);
  });

  it('does not block innocuous spaced letters', () => {
    // "a b c d" joins to "abcd", which is not on the list.
    expect(isAbusive('a b c d')).toBe(false);
    expect(isAbusive('i p l')).toBe(false);
  });
});

describe('moderation: innocent corporate text is never blocked', () => {
  // The single most important property of this filter. Every one of these contains a substring of a
  // blocked term, and a naive `includes()` filter would reject all of them.
  const innocent = [
    'Scunthorpe',
    'assassin',
    'assess the situation',
    'classic cocktail',
    'cocktail menu',
    'passionate about work',
    'grass roots',
    'therapist',
    'analysis',
    'button',
    'shutdown',
    'ship it',
    'Taj Mahal',
    'Red Fort',
    'Gateway of India',
    'quarterly earnings',
    'Bangalore traffic',
    'hara bhara',
    'diwali bonus',
    'namaste everyone',
  ];

  for (const sample of innocent) {
    it(`allows: ${sample}`, () => {
      expect(isAbusive(sample)).toBe(false);
    });
  }
});

describe('moderation: modes', () => {
  it('off never blocks and never rewrites', () => {
    const verdict = screenText('fuck this', 'off');
    expect(verdict.blocked).toBe(false);
    expect(verdict.text).toBe('fuck this');
    expect(verdict.reason).toBeNull();
  });

  it('mask blocks but preserves the text with the term starred out', () => {
    const verdict = screenText('this is shit', 'mask');
    expect(verdict.blocked).toBe(true);
    expect(verdict.text).toBe('this is ****');
    expect(verdict.text).not.toContain('shit');
    expect(verdict.reason).toContain('blocked_term');
  });

  it('mask leaves innocent words in the same text alone', () => {
    const verdict = screenText('the assassin wrote shit', 'mask');
    expect(verdict.text).toContain('assassin');
    expect(verdict.text).not.toContain('shit');
  });

  it('block returns empty text so the caller must substitute a placeholder', () => {
    const verdict = screenText('this is shit', 'block');
    expect(verdict.blocked).toBe(true);
    expect(verdict.text).toBe('');
  });

  it('reports the offending term in the reason, but never in the masked text', () => {
    const verdict = screenText('chutiya', 'mask');
    expect(verdict.reason).toBe('blocked_term:chutiya');
    expect(verdict.text).not.toContain('chutiya');
  });

  it('preserves name length when masking, so the layout does not jump', () => {
    expect(screenText('shit', 'mask').text).toHaveLength(4);
    expect(screenText('fucking', 'mask').text).toHaveLength(7);
  });

  it('handles empty and whitespace-only input', () => {
    expect(screenText('', 'mask')).toEqual({ blocked: false, text: '', reason: null });
    expect(screenText('   ', 'mask')).toEqual({ blocked: false, text: '   ', reason: null });
  });

  it('masks several different blocked terms in one string', () => {
    const verdict = screenText('shit and bitch', 'mask');
    expect(verdict.text).not.toContain('shit');
    expect(verdict.text).not.toContain('bitch');
  });
});

describe('moderation: variant expansion cannot be used as a denial-of-service', () => {
  it('caps the variant count for a maximally ambiguous string', () => {
    // Every character is ambiguous ("4" is a|u, "1" is i|l), so an uncapped expansion would be
    // 2^60 strings and hang the event loop. The cap keeps it bounded.
    const variants = foldVariants('4141414141414141414141414141414141414141');
    expect(variants.length).toBeLessThanOrEqual(32);
  });

  it('returns quickly for a 60-character ambiguous answer', () => {
    const started = Date.now();
    screenText('4'.repeat(60), 'mask');
    // A generous bound: the point is that it terminates in well under a user-visible pause.
    expect(Date.now() - started).toBeLessThan(100);
  });

  it('still expands a short ambiguous word so the term is caught', () => {
    expect(screenText('sh1t', 'mask').blocked).toBe(true);
  });

  it('does not block an innocent string that merely contains digits', () => {
    expect(screenText('order 44 shipped', 'mask').blocked).toBe(false);
  });
});

describe('moderation: masking preserves the rest of the string', () => {
  it('keeps surrounding words and spacing intact', () => {
    const masked = screenText('  hello   shit   world  ', 'mask').text;
    expect(masked).toBe('  hello   ****   world  ');
  });
});

describe('moderation: masking does not depend on the original casing', () => {
  it('masks an upper-case term', () => {
    expect(screenText('SHIT', 'mask').text).toBe('****');
  });

  it('masks a mixed-case term', () => {
    expect(screenText('ShIt', 'mask').text).toBe('****');
  });

  it('masks a leetspeak term as written', () => {
    // The mask replaces the matched word in the *original* text, so "$hit" becomes "****".
    const masked = screenText('$hit', 'mask').text;
    expect(masked).toHaveLength(4);
    expect(masked).toBe('****');
  });
});
