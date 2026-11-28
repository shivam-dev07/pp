/**
 * Motion presets (design-system/MASTER.md §4).
 *
 * These are plain numbers/objects so they work with framer-motion, but nothing here imports
 * framer-motion — the UI package must stay usable without it. Consumers spread them into
 * `<motion.div {...springSnappy}>`.
 */

export type SpringPreset = { type: 'spring'; stiffness: number; damping: number; mass: number };

export const springSnappy: SpringPreset = {
  type: 'spring',
  stiffness: 420,
  damping: 32,
  mass: 0.9,
};
export const springSoft: SpringPreset = { type: 'spring', stiffness: 220, damping: 26, mass: 1 };

export const DURATION = { fast: 0.12, base: 0.2, slow: 0.32 } as const;

export const fadeUp = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: springSoft,
} as const;

export const popIn = {
  initial: { opacity: 0, scale: 0.92 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.96 },
  transition: springSnappy,
} as const;

/** Stagger helper for lists (players joining, leaderboard rows). */
export function stagger(index: number, base = 0.04, max = 0.4): number {
  return Math.min(index * base, max);
}

/** True when the device asks for reduced motion. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Celebration parameters. Callers must check `prefersReducedMotion()` first and render a static
 * celebration instead; the design system never animates confetti for users who opted out.
 */
export const celebration = {
  confettiColors: [
    'var(--brand)',
    'var(--accent)',
    'var(--answer-a)',
    'var(--answer-c)',
    'var(--warning)',
  ],
  particleCount: 60,
  durationMs: 1600,
} as const;
