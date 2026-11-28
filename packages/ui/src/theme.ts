/**
 * Tenant theming (design-system/MASTER.md §8).
 *
 * A tenant gives us a primary colour; we derive everything else. The important part is that a
 * light brand colour (white, yellow, lime) must not produce an unreadable button, so the
 * foreground is computed from the WCAG relative luminance of the brand colour — and if neither
 * black nor white reaches 4.5:1 we darken the brand itself.
 */

export type TenantTheme = {
  slug: string;
  name: string;
  /** Brand colour, any CSS hex (#rgb or #rrggbb). */
  primaryColor: string;
  /** Optional accent used for celebration moments. */
  accentColor?: string;
  logoUrl?: string | null;
  /** Optional font override; must already be loaded by the tenant stylesheet. */
  fontFamily?: string;
};

export type ResolvedTheme = {
  '--brand': string;
  '--brand-contrast': string;
  '--brand-soft': string;
  '--brand-ink': string;
  '--accent': string;
  '--accent-contrast': string;
  '--accent-ink': string;
  '--font-ui'?: string;
  '--font-display'?: string;
};

/** Parses `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` into 0–255 channels. */
export function parseHex(input: string): { r: number; g: number; b: number } | null {
  const hex = input.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
  const expand = (h: string) => parseInt(h.length === 1 ? h + h : h, 16);
  if (hex.length === 3 || hex.length === 4) {
    const r = expand(hex.charAt(0));
    const g = expand(hex.charAt(1));
    const b = expand(hex.charAt(2));
    return { r, g, b };
  }
  if (hex.length === 6 || hex.length === 8) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }
  return null;
}

const channelLuminance = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};

/** WCAG 2.1 relative luminance. */
export function relativeLuminance(color: { r: number; g: number; b: number }): number {
  return (
    0.2126 * channelLuminance(color.r) +
    0.7152 * channelLuminance(color.g) +
    0.0722 * channelLuminance(color.b)
  );
}

/** WCAG contrast ratio between two colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return 1;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Mixes two colours; `amount` is how much of `b` to include (0–1). */
export function mix(a: string, b: string, amount: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  const t = Math.min(1, Math.max(0, amount));
  const to = (x: number, y: number) => Math.round(x + (y - x) * t);
  return rgbToHex(to(ca.r, cb.r), to(ca.g, cb.g), to(ca.b, cb.b));
}

export function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) =>
    Math.round(Math.min(255, Math.max(0, n)))
      .toString(16)
      .padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Darkens a colour in small steps until it reaches `target` contrast against white. */
export function ensureContrastOnWhite(color: string, target = 4.5): string {
  let candidate = color;
  for (let i = 0; i < 24; i++) {
    if (contrastRatio(candidate, '#ffffff') >= target) return candidate;
    candidate = mix(candidate, '#000000', 0.12);
  }
  return candidate;
}

/**
 * Picks the readable foreground for a background colour: pure black or white, whichever has the
 * higher contrast (both are guaranteed to exceed 4.5:1 once the background is dark enough).
 */
export function bestForeground(background: string): string {
  const white = contrastRatio(background, '#ffffff');
  const black = contrastRatio(background, '#000000');
  return white >= black ? '#ffffff' : '#000000';
}

/**
 * Resolves a tenant theme into CSS variables.
 *
 * Light mode uses the tenant colour as-is when it is dark enough for white text; otherwise it is
 * darkened so the button text passes AA. Dark mode gets a lightened variant so the brand reads on
 * a near-black surface (and the foreground flips to near-black).
 */
export function resolveTenantTheme(theme: TenantTheme, mode: 'light' | 'dark'): ResolvedTheme {
  const parsed = parseHex(theme.primaryColor);
  const primary = parsed ? theme.primaryColor.trim() : '#4f2bff';

  const accentInput = theme.accentColor ?? primary;

  if (mode === 'light') {
    // Keep the brand hue but make sure white-on-brand text is legible.
    const brand = ensureContrastOnWhite(primary, 4.5);
    const accent = ensureContrastOnWhite(accentInput, 4.5);
    const brandSoft = mix(brand, '#ffffff', 0.9);
    return {
      '--brand': brand,
      '--brand-contrast': bestForeground(brand),
      '--brand-soft': brandSoft,
      // Small text on `--brand-soft` needs a darker ink than the brand itself.
      '--brand-ink': inkOn(brand, brandSoft),
      '--accent': accent,
      '--accent-contrast': bestForeground(accent),
      '--accent-ink': inkOn(accent, '#ffffff'),
      ...(theme.fontFamily
        ? { '--font-ui': theme.fontFamily, '--font-display': theme.fontFamily }
        : {}),
    };
  }

  // Dark mode: lift the brand toward white so it is visible on #0b0f1a.
  let lifted = mix(primary, '#ffffff', 0.35);
  for (let i = 0; i < 20 && contrastRatio(lifted, '#0b0f1a') < 4.5; i++) {
    lifted = mix(lifted, '#ffffff', 0.1);
  }
  const accentLifted = mix(accentInput, '#ffffff', 0.4);
  const brandSoft = mix(lifted, '#0b0f1a', 0.78);
  return {
    '--brand': lifted,
    '--brand-contrast': bestForeground(lifted),
    '--brand-soft': brandSoft,
    // On a dark surface the soft tint is already light enough for the lifted brand itself.
    '--brand-ink': contrastRatio(lifted, brandSoft) >= 4.5 ? lifted : mix(lifted, '#ffffff', 0.35),
    '--accent': accentLifted,
    '--accent-contrast': bestForeground(accentLifted),
    '--accent-ink': accentLifted,
    ...(theme.fontFamily
      ? { '--font-ui': theme.fontFamily, '--font-display': theme.fontFamily }
      : {}),
  };
}

/**
 * Produces a colour that reaches 4.5:1 against `on` while staying as close to `base` as possible.
 * Nudges toward black if `on` is light, toward white if it is dark.
 */
export function inkOn(base: string, on: string): string {
  if (contrastRatio(base, on) >= 4.5) return base;
  const target =
    relativeLuminance(parseHex(on) ?? { r: 255, g: 255, b: 255 }) > 0.4 ? '#000000' : '#ffffff';
  let candidate = base;
  for (let i = 0; i < 24; i++) {
    candidate = mix(candidate, target, 0.14);
    if (contrastRatio(candidate, on) >= 4.5) return candidate;
  }
  return target;
}

/** Applies the resolved variables to a root element (the web app or the styleguide preview). */
export function applyTenantTheme(
  theme: TenantTheme | null,
  mode: 'light' | 'dark',
  root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null,
): void {
  if (!root) return;
  const vars = theme ? resolveTenantTheme(theme, mode) : resolveTenantTheme(DEFAULT_TENANT, mode);
  for (const [key, value] of Object.entries(vars)) {
    if (typeof value === 'string') root.style.setProperty(key, value);
  }
}

export const DEFAULT_TENANT: TenantTheme = {
  slug: 'default',
  name: 'Party Platform',
  primaryColor: '#4f2bff',
  accentColor: '#ff3d7f',
  logoUrl: null,
};

/**
 * Sample tenants used by `/styleguide` and screenshot tests. These are *tenant input data*, not
 * design tokens: a real tenant supplies an arbitrary brand colour, and the theme layer derives
 * safe foregrounds from it (see `resolveTenantTheme`).
 */
export const SAMPLE_TENANTS: TenantTheme[] = [
  DEFAULT_TENANT,
  { slug: 'acme', name: 'Acme Corp (yellow)', primaryColor: '#ffd400', accentColor: '#ff7a00' },
  { slug: 'ocean', name: 'Ocean Bank (navy)', primaryColor: '#003366', accentColor: '#00b3a4' },
];
