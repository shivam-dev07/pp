import type { Config } from 'tailwindcss';

/**
 * Tailwind preset for the party platform design system.
 *
 * Every colour maps to a CSS variable defined in `packages/ui/src/tokens.css`, so a tenant theme
 * (or light/dark switch) only has to change variables at runtime — no rebuild, no class swaps.
 * See `design-system/MASTER.md`.
 */
const preset: Omit<Config, 'content'> = {
  darkMode: ['class', '.dark'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        surface: {
          DEFAULT: 'var(--surface)',
          raised: 'var(--surface-raised)',
          sunken: 'var(--surface-sunken)',
        },
        text: {
          DEFAULT: 'var(--text)',
          muted: 'var(--text-muted)',
          /*
           * A third, dimmer tier for labels that sit under a value (a `dt` above a `dd`, a footer
           * line). It maps to the muted colour *with a reduced opacity* rather than its own hex, so a
           * tenant theme only has to move `--text-muted` and this follows - which is the point of
           * routing colour through variables.
           */
          subtle: 'color-mix(in oklab, var(--text-muted) 78%, transparent)',
        },
        border: 'var(--border)',
        brand: {
          DEFAULT: 'var(--brand)',
          contrast: 'var(--brand-contrast)',
          soft: 'var(--brand-soft)',
          ink: 'var(--brand-ink)',
        },
        accent: {
          DEFAULT: 'var(--accent)',
          contrast: 'var(--accent-contrast)',
          ink: 'var(--accent-ink)',
        },
        success: { DEFAULT: 'var(--success)', soft: 'var(--success-soft)' },
        danger: { DEFAULT: 'var(--danger)', soft: 'var(--danger-soft)' },
        warning: { DEFAULT: 'var(--warning)', soft: 'var(--warning-soft)' },
        answer: {
          a: 'var(--answer-a)',
          'a-soft': 'var(--answer-a-soft)',
          'a-ink': 'var(--answer-a-ink)',
          b: 'var(--answer-b)',
          'b-soft': 'var(--answer-b-soft)',
          'b-ink': 'var(--answer-b-ink)',
          c: 'var(--answer-c)',
          'c-soft': 'var(--answer-c-soft)',
          'c-ink': 'var(--answer-c-ink)',
          d: 'var(--answer-d)',
          'd-soft': 'var(--answer-d-soft)',
          'd-ink': 'var(--answer-d-ink)',
        },
        ring: 'var(--ring)',
        'ring-offset': 'var(--ring-offset)',
      },
      fontFamily: {
        display: 'var(--font-display)',
        ui: 'var(--font-ui)',
        mono: 'var(--font-mono)',
      },
      // Type scale expressed in rem against `--stage-scale`, so the host stage can grow type with
      // the viewport without touching component code.
      fontSize: {
        display: [
          'calc(3.5rem * var(--stage-scale))',
          { lineHeight: '1', letterSpacing: '-0.03em', fontWeight: '800' },
        ],
        h1: [
          'calc(2rem * var(--stage-scale))',
          { lineHeight: '1.1', letterSpacing: '-0.02em', fontWeight: '800' },
        ],
        h2: [
          'calc(1.375rem * var(--stage-scale))',
          { lineHeight: '1.2', letterSpacing: '-0.01em', fontWeight: '700' },
        ],
        /*
         * `h3` and `lead` were referenced by the landing page but never defined here, so those
         * classes silently produced no style at all - the game titles and the hero paragraph were
         * rendering at inherited size. Defined now, and at the sizes the layout actually wants.
         */
        h3: [
          'calc(1.0625rem * var(--stage-scale))',
          { lineHeight: '1.3', letterSpacing: '-0.01em', fontWeight: '700' },
        ],
        lead: ['calc(1.125rem * var(--stage-scale))', { lineHeight: '1.6' }],
        body: ['calc(1rem * var(--stage-scale))', { lineHeight: '1.5' }],
        label: [
          'calc(0.8125rem * var(--stage-scale))',
          { lineHeight: '1.4', letterSpacing: '0.01em', fontWeight: '600' },
        ],
        code: [
          'calc(2.5rem * var(--stage-scale))',
          { lineHeight: '1.1', letterSpacing: '0.18em', fontWeight: '700' },
        ],
      },
      spacing: {
        1: 'var(--space-1)',
        2: 'var(--space-2)',
        3: 'var(--space-3)',
        4: 'var(--space-4)',
        6: 'var(--space-6)',
        8: 'var(--space-8)',
        12: 'var(--space-12)',
        16: 'var(--space-16)',
        24: 'var(--space-24)',
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        full: 'var(--radius-full)',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
      },
      transitionDuration: {
        fast: 'var(--dur-fast)',
        base: 'var(--dur-base)',
        slow: 'var(--dur-slow)',
      },
      transitionTimingFunction: {
        out: 'var(--ease-out)',
        in: 'var(--ease-in)',
        spring: 'var(--ease-spring)',
      },
      screens: {
        // Controller-first sizing for touch devices.
        coarse: { raw: '(pointer: coarse)' },
        // Wide, short displays (big screens / projectors).
        host: { raw: '(min-aspect-ratio: 16/10)' },
      },
      minHeight: {
        tap: '44px',
      },
      minWidth: {
        tap: '44px',
      },
      keyframes: {
        'pop-in': {
          '0%': { opacity: '0', transform: 'scale(0.92)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        'slide-up': {
          '0%': { opacity: '0', transform: 'translateY(12px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        'rank-up': {
          '0%': { transform: 'translateY(8px)' },
          '100%': { transform: 'translateY(0)' },
        },
      },
      animation: {
        'pop-in': 'pop-in var(--dur-base) var(--ease-spring) both',
        'slide-up': 'slide-up var(--dur-base) var(--ease-out) both',
        shimmer: 'shimmer 1.4s linear infinite',
        'rank-up': 'rank-up var(--dur-slow) var(--ease-spring) both',
      },
    },
  },
  plugins: [
    // Reduced-motion escape hatch: every animation and transition collapses to a 1ms fade.
    ({
      addBase,
    }: {
      addBase: (css: Record<string, Record<string, Record<string, string>>>) => void;
    }) => {
      addBase({
        '@media (prefers-reduced-motion: reduce)': {
          '*': {
            'animation-duration': '1ms !important',
            'animation-iteration-count': '1 !important',
            'transition-duration': '1ms !important',
            'scroll-behavior': 'auto !important',
          },
        },
      });
    },
  ],
};

export default preset;
