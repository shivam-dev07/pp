import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { cn } from '../class-names.js';

import { Spinner } from './button.js';

export type IconButtonVariant = 'solid' | 'soft' | 'ghost' | 'danger';
export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: an icon-only control must have an accessible name (WCAG 4.1.2). */
  'aria-label': string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  loading?: boolean;
  children: ReactNode;
}

const VARIANT: Record<IconButtonVariant, string> = {
  solid: 'bg-brand text-brand-contrast hover:brightness-110',
  soft: 'bg-surface-sunken text-text hover:bg-border',
  ghost: 'bg-transparent text-text-muted hover:bg-surface-sunken hover:text-text',
  danger: 'bg-danger-soft text-danger hover:brightness-95',
};

// Square, and never smaller than the 44px touch target at md/lg.
const SIZE: Record<IconButtonSize, string> = {
  sm: 'size-9 rounded-md [&_svg]:size-4',
  md: 'size-11 rounded-md [&_svg]:size-5',
  lg: 'size-14 rounded-lg [&_svg]:size-6',
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    variant = 'ghost',
    size = 'md',
    loading = false,
    className,
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  const isDisabled = disabled === true || loading;
  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'inline-grid place-items-center transition-[transform,background-color,color,filter]',
        'duration-fast ease-out active:scale-[0.94] motion-reduce:active:scale-100',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100',
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner label="Working" /> : children}
    </button>
  );
});
