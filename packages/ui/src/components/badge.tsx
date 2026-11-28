import type { HTMLAttributes, ReactNode } from 'react';

import { cn } from '../class-names.js';

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'danger' | 'warning' | 'accent';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** Optional leading dot or icon; keeps status readable without relying on colour. */
  icon?: ReactNode;
  size?: 'sm' | 'md';
}

const TONE: Record<BadgeTone, string> = {
  neutral: 'bg-surface-sunken text-text-muted border-border',
  brand: 'bg-brand-soft text-brand-ink border-transparent',
  success: 'bg-success-soft text-success border-transparent',
  danger: 'bg-danger-soft text-danger border-transparent',
  warning: 'bg-warning-soft text-warning border-transparent',
  accent: 'bg-accent/10 text-accent-ink border-transparent',
};

const SIZE = { sm: 'px-2 py-0.5 text-[11px]', md: 'px-2.5 py-1 text-label' } as const;

/** Small status label. Always renders text (never a bare coloured dot). */
export function Badge({
  tone = 'neutral',
  icon,
  size = 'md',
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border font-semibold whitespace-nowrap',
        TONE[tone],
        SIZE[size],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </span>
  );
}
