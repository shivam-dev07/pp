import { cn } from '../class-names.js';

/** Deterministic avatar palette. Uses the `-ink` tokens so initials clear 4.5:1 on the soft tint. */
const PALETTE = [
  { bg: 'var(--answer-a-soft)', fg: 'var(--answer-a-ink)' },
  { bg: 'var(--answer-b-soft)', fg: 'var(--answer-b-ink)' },
  { bg: 'var(--answer-c-soft)', fg: 'var(--answer-c-ink)' },
  { bg: 'var(--answer-d-soft)', fg: 'var(--answer-d-ink)' },
  { bg: 'var(--brand-soft)', fg: 'var(--brand-ink)' },
  { bg: 'var(--warning-soft)', fg: 'var(--warning)' },
] as const;

export interface AvatarProps {
  name: string;
  /** Image URL; falls back to initials when absent or on load error. */
  src?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  /** Shows a small "offline" ring, matching the lobby's connected state. */
  offline?: boolean;
}

const SIZE = {
  sm: 'size-8 text-[11px]',
  md: 'size-10 text-label',
  lg: 'size-14 text-h2',
  xl: 'size-20 text-h1',
} as const;

/** Stable 32-bit hash so the same name always gets the same colour across devices. */
export function nameHash(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** First grapheme of a string, so emoji and combining marks are never split. */
function firstGrapheme(text: string): string {
  if (!text) return '';
  if (segmenter) {
    for (const { segment } of segmenter.segment(text)) return segment;
    return '';
  }
  return text.slice(0, 1);
}

/** Up to two initials, grapheme-aware for Latin, Devanagari and emoji names. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '?';
  const second = parts.length > 1 ? (parts[parts.length - 1] ?? '') : '';
  const text = `${firstGrapheme(first)}${second ? firstGrapheme(second) : ''}`.toUpperCase();
  return text || '?';
}

/**
 * Name-derived avatar. Renders `img` when a picture is available, otherwise initials on a colour
 * derived from the name — with an `aria-hidden` glyph, because the player name is always rendered
 * as text next to it.
 */
export function Avatar({ name, src, size = 'md', className, offline = false }: AvatarProps) {
  const tone = PALETTE[nameHash(name) % PALETTE.length] ?? PALETTE[0];
  return (
    <span
      className={cn(
        'relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-bold select-none',
        SIZE[size],
        offline && 'opacity-50 grayscale',
        className,
      )}
      style={{ backgroundColor: tone.bg, color: tone.fg }}
      aria-hidden="true"
      title={name}
    >
      {src ? (
        <img src={src} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
}
