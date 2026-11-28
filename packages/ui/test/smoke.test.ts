import { describe, expect, it } from 'vitest';

import { cn, cx } from '../src/class-names.js';
import { initialsOf, nameHash } from '../src/components/avatar.js';
import {
  DEFAULT_TENANT,
  bestForeground,
  contrastRatio,
  ensureContrastOnWhite,
  inkOn,
  mix,
  parseHex,
  relativeLuminance,
  resolveTenantTheme,
  type TenantTheme,
} from '../src/theme.js';

describe('class names', () => {
  it('joins and drops falsy values', () => {
    expect(cx('a', false, 'b', null, undefined, 'c')).toBe('a b c');
    expect(cn()).toBe('');
  });
});

describe('colour maths', () => {
  it('parses 3/4/6/8-digit hex and rejects junk', () => {
    expect(parseHex('#fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHex('#000000')).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseHex('#4f2bff')).toEqual({ r: 79, g: 43, b: 255 });
    expect(parseHex('4f2bff')).toEqual({ r: 79, g: 43, b: 255 });
    expect(parseHex('#4f2bff80')).toEqual({ r: 79, g: 43, b: 255 });
    expect(parseHex('#ggg')).toBeNull();
    expect(parseHex('rebeccapurple')).toBeNull();
  });

  it('computes WCAG luminance and contrast', () => {
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 5);
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBeCloseTo(0, 5);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    // Symmetric regardless of argument order.
    expect(contrastRatio('#4f2bff', '#ffffff')).toBeCloseTo(contrastRatio('#ffffff', '#4f2bff'), 5);
  });

  it('mixes towards a target colour', () => {
    expect(mix('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mix('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('picks a readable foreground', () => {
    expect(bestForeground('#ffffff')).toBe('#000000');
    expect(bestForeground('#000000')).toBe('#ffffff');
    expect(bestForeground('#4f2bff')).toBe('#ffffff');
  });

  it('darkens until white text passes AA', () => {
    const bright = '#ffe500';
    expect(contrastRatio(bright, '#ffffff')).toBeLessThan(4.5);
    const fixed = ensureContrastOnWhite(bright);
    expect(contrastRatio(fixed, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('tenant theming', () => {
  const themes: TenantTheme[] = [
    DEFAULT_TENANT,
    { slug: 'acme', name: 'Acme Corp', primaryColor: '#ffd400' }, // bright yellow
    { slug: 'ocean', name: 'Ocean Bank', primaryColor: '#003366' }, // dark navy
    { slug: 'white', name: 'Bare', primaryColor: '#ffffff' }, // worst case
    { slug: 'bad', name: 'Broken', primaryColor: 'not-a-colour' }, // invalid input
  ];

  for (const theme of themes) {
    for (const mode of ['light', 'dark'] as const) {
      it(`${theme.slug} (${mode}) keeps brand text readable`, () => {
        const vars = resolveTenantTheme(theme, mode);
        const bg = mode === 'light' ? '#ffffff' : '#0b0f1a';
        // The button label on the brand fill must pass AA.
        expect(contrastRatio(vars['--brand'], vars['--brand-contrast'])).toBeGreaterThanOrEqual(
          4.5,
        );
        // And the brand itself must be distinguishable from the page.
        expect(contrastRatio(vars['--brand'], bg)).toBeGreaterThanOrEqual(3);
        // Small text on the soft tint (badges, chips) must also pass AA.
        expect(contrastRatio(vars['--brand-ink'], vars['--brand-soft'])).toBeGreaterThanOrEqual(
          4.5,
        );
      });
    }
  }

  it('never trusts an invalid colour', () => {
    const vars = resolveTenantTheme(
      { slug: 'bad', name: 'Bad', primaryColor: 'javascript:alert(1)' },
      'light',
    );
    expect(vars['--brand']).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('applies a font override when given', () => {
    const vars = resolveTenantTheme(
      { slug: 'f', name: 'F', primaryColor: '#4f2bff', fontFamily: 'Roboto, sans-serif' },
      'light',
    );
    expect(vars['--font-ui']).toBe('Roboto, sans-serif');
    expect(vars['--font-display']).toBe('Roboto, sans-serif');
  });

  it('inkOn always reaches AA, even from a hopeless starting colour', () => {
    const pairs: [string, string][] = [
      ['#ece8ff', '#ece8ff'], // identical
      ['#ffffff', '#ffffff'],
      ['#ffe500', '#fffbe0'],
      ['#000000', '#1e1a3d'],
      ['#4f2bff', '#ece8ff'],
    ];
    for (const [base, on] of pairs) {
      expect(contrastRatio(inkOn(base, on), on)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('every ported brand colour keeps its badge text readable in both modes', () => {
    // Sweep a wide gamut of tenant colours: these are the ones that broke real components in P2.
    const colours = [
      '#4f2bff',
      '#ffd400',
      '#003366',
      '#ffffff',
      '#000000',
      '#00ff00',
      '#ff0000',
      '#808080',
      '#1a9e8f',
      '#c2185b',
      '#7c3aed',
      '#f97316',
      '#0ea5e9',
      '#e11d48',
    ];
    for (const primaryColor of colours) {
      for (const mode of ['light', 'dark'] as const) {
        const vars = resolveTenantTheme({ slug: 's', name: 'S', primaryColor }, mode);
        const label = `${primaryColor} (${mode})`;
        expect(
          contrastRatio(vars['--brand'], vars['--brand-contrast']),
          label,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(vars['--brand-ink'], vars['--brand-soft']),
          label,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(vars['--accent'], vars['--accent-contrast']),
          label,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('avatar', () => {
  it('derives stable initials, including Devanagari', () => {
    expect(initialsOf('Rahul Sharma')).toBe('RS');
    expect(initialsOf('madonna')).toBe('M');
    expect(initialsOf('  ')).toBe('?');
    // Grapheme clusters: the matra belongs to the consonant, so 'राहुल' yields one unit ('रा').
    expect(initialsOf('राहुल शर्मा')).toBe('राश');
    // Emoji names must not be split into surrogate halves.
    expect(initialsOf('🎉 Party')).toBe('🎉P');
    expect(initialsOf('Ana Paula de Souza')).toBe('AS');
  });

  it('hashes names deterministically', () => {
    expect(nameHash('Rahul')).toBe(nameHash('Rahul'));
    expect(nameHash('Rahul')).not.toBe(nameHash('Rahul '));
    expect(nameHash('राहुल')).toBeGreaterThanOrEqual(0);
  });
});
