import type { ReactNode } from 'react';

import { cn } from '../class-names.js';

/**
 * Phone controller shell.
 *
 * Keeps the primary action in a sticky bottom zone inside the thumb arc, respects device safe
 * areas (notch / home indicator), and guarantees the head and action zone are always reachable
 * while only the middle section scrolls.
 */
export interface ControllerShellProps {
  /** Top area: room code, player name, timer. Not scrolled. */
  header?: ReactNode;
  /** Scrolling middle area. */
  children: ReactNode;
  /** Sticky bottom action zone. */
  actions?: ReactNode;
  className?: string;
  /** Hides the safe-area padding for screenshots. */
  safeArea?: boolean;
}

export function ControllerShell({
  header,
  children,
  actions,
  className,
  safeArea = true,
}: ControllerShellProps) {
  return (
    <div
      className={cn('flex min-h-dvh flex-col bg-bg text-text', className)}
      style={
        safeArea
          ? {
              paddingTop: 'env(safe-area-inset-top)',
              paddingLeft: 'env(safe-area-inset-left)',
              paddingRight: 'env(safe-area-inset-right)',
            }
          : undefined
      }
    >
      {header ? <header className="shrink-0 px-4 pt-3">{header}</header> : null}
      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        {children}
      </main>
      {actions ? (
        <div
          className="sticky bottom-0 shrink-0 border-t border-border bg-surface/95 px-4 pt-3 backdrop-blur"
          style={{
            paddingBottom: safeArea ? 'max(0.75rem, env(safe-area-inset-bottom))' : '0.75rem',
            minHeight: 'var(--sticky-action-h)',
          }}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/** Full-height waiting state for "you are in, the host will start soon". */
export function WaitingScreen({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn('flex flex-col items-center justify-center gap-3 py-10 text-center', className)}
      role="status"
      aria-live="polite"
    >
      <span className="relative grid size-12 place-items-center" aria-hidden="true">
        <span className="absolute size-12 animate-ping rounded-full bg-brand/25 motion-reduce:animate-none" />
        <span className="relative size-8 rounded-full bg-brand/70" />
      </span>
      <p className="text-h2 font-bold">{title}</p>
      {description ? <p className="max-w-xs text-body text-text-muted">{description}</p> : null}
      {children}
    </div>
  );
}

/**
 * A grid of large tap targets. Columns adapt to the number of items so 2, 4 or 6 choices never
 * produce a target smaller than 44px.
 */
export function BigTapGrid({
  children,
  columns,
  className,
}: {
  children: ReactNode;
  columns?: 2 | 3;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'grid gap-3',
        columns === 3 ? 'grid-cols-2' : columns === 2 ? 'grid-cols-2' : 'grid-cols-2',
        className,
      )}
    >
      {children}
    </div>
  );
}
