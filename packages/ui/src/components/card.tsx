import type { HTMLAttributes, ReactNode } from 'react';

import { cn } from '../class-names.js';

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  padding?: 'none' | 'sm' | 'md' | 'lg';
  elevation?: 'none' | 'sm' | 'md' | 'lg';
  /** Renders a heading slot with consistent spacing. */
  title?: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
}

const PADDING = { none: '', sm: 'p-3', md: 'p-4 sm:p-6', lg: 'p-6 sm:p-8' } as const;
const ELEVATION = { none: '', sm: 'shadow-sm', md: 'shadow-md', lg: 'shadow-lg' } as const;

export function Card({
  padding = 'md',
  elevation = 'sm',
  title,
  description,
  footer,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-surface text-text',
        ELEVATION[elevation],
        PADDING[padding],
        className,
      )}
      {...rest}
    >
      {title ? <h2 className="text-h2 font-bold tracking-tight">{title}</h2> : null}
      {description ? <p className="mt-1 text-body text-text-muted">{description}</p> : null}
      {children ? (
        <div className={cn(title || description ? 'mt-4' : undefined)}>{children}</div>
      ) : null}
      {footer ? <div className="mt-4 border-t border-border pt-4">{footer}</div> : null}
    </div>
  );
}
