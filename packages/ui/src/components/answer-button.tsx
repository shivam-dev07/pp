import type { ButtonHTMLAttributes } from 'react';

import { cn } from '../class-names.js';

export type AnswerSlot = 'a' | 'b' | 'c' | 'd';
export type AnswerState = 'idle' | 'selected' | 'correct' | 'wrong' | 'dimmed' | 'disabled';

export interface AnswerButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  slot: AnswerSlot;
  label: string;
  state?: AnswerState;
  /** Optional count of players who chose this answer (host view). */
  tally?: number;
  size?: 'md' | 'lg';
}

const SLOT: Record<AnswerSlot, { letter: string; fill: string; soft: string; ink: string }> = {
  a: {
    letter: 'A',
    fill: 'var(--answer-a)',
    soft: 'var(--answer-a-soft)',
    ink: 'var(--answer-a-ink)',
  },
  b: {
    letter: 'B',
    fill: 'var(--answer-b)',
    soft: 'var(--answer-b-soft)',
    ink: 'var(--answer-b-ink)',
  },
  c: {
    letter: 'C',
    fill: 'var(--answer-c)',
    soft: 'var(--answer-c-soft)',
    ink: 'var(--answer-c-ink)',
  },
  d: {
    letter: 'D',
    fill: 'var(--answer-d)',
    soft: 'var(--answer-d-soft)',
    ink: 'var(--answer-d-ink)',
  },
};

/**
 * An answer choice.
 *
 * Information is carried by **colour + shape + letter**, never colour alone (WCAG 1.4.1), so the
 * button stays usable for colour-blind players and on a washed-out projector. The shape is drawn
 * as a masked inline SVG so it scales with the type.
 */
export function AnswerButton({
  slot,
  label,
  state = 'idle',
  tally,
  size = 'md',
  className,
  disabled,
  ...rest
}: AnswerButtonProps) {
  const tone = SLOT[slot];
  const isSelected = state === 'selected';
  const isCorrect = state === 'correct';
  const isWrong = state === 'wrong';
  const dimmed = state === 'dimmed' || state === 'disabled';

  return (
    <button
      type="button"
      disabled={disabled === true || state === 'disabled'}
      aria-pressed={isSelected || undefined}
      className={cn(
        'group relative flex w-full items-center gap-3 overflow-hidden rounded-lg border-2 text-left font-semibold',
        'transition-[transform,background-color,border-color,opacity] duration-fast ease-out',
        'active:scale-[0.98] motion-reduce:active:scale-100',
        size === 'lg' ? 'min-h-[4.5rem] px-5 py-4 text-h2' : 'min-h-tap px-4 py-3 text-body',
        dimmed && 'opacity-40',
        isWrong && 'line-through decoration-2',
        className,
      )}
      style={{
        borderColor:
          isSelected || isCorrect ? tone.fill : isWrong ? 'var(--danger)' : 'var(--border)',
        backgroundColor: isSelected || isCorrect ? tone.soft : 'var(--surface)',
        color: 'var(--text)',
      }}
      {...rest}
    >
      <span
        className="grid size-9 shrink-0 place-items-center rounded-md"
        style={{ backgroundColor: tone.fill, color: 'var(--surface)' }}
      >
        <ShapeGlyph slot={slot} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
      </span>
      {typeof tally === 'number' ? (
        <span className="shrink-0 font-mono text-label tabular-nums" style={{ color: tone.ink }}>
          {tally}
        </span>
      ) : null}
      <span className="shrink-0 font-mono text-label opacity-60" aria-hidden="true">
        {tone.letter}
      </span>
    </button>
  );
}

/** The shape half of the "colour + shape + letter" triple. Decorative: the letter is beside it. */
export function ShapeGlyph({ slot }: { slot: AnswerSlot }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true" fill="currentColor">
      {slot === 'a' ? <path d="M8 2.5 14 13H2L8 2.5Z" /> : null}
      {slot === 'b' ? <circle cx="8" cy="8" r="6" /> : null}
      {slot === 'c' ? <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" /> : null}
      {slot === 'd' ? <path d="M8 1.8 14.2 8 8 14.2 1.8 8 8 1.8Z" /> : null}
    </svg>
  );
}
