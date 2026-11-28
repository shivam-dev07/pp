import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { cn } from '../class-names.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'outline';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Optional leading icon; hidden while loading so the spinner takes its place. */
  icon?: ReactNode;
  fullWidth?: boolean;
}

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    'bg-brand text-brand-contrast shadow-sm hover:shadow-md active:bg-brand/90 disabled:shadow-none',
  secondary:
    'bg-surface text-text border border-border shadow-sm hover:bg-surface-sunken active:bg-surface-sunken',
  ghost: 'bg-transparent text-text hover:bg-surface-sunken active:bg-surface-sunken',
  danger: 'bg-danger text-white shadow-sm hover:brightness-110 active:brightness-95',
  success: 'bg-success text-white shadow-sm hover:brightness-110 active:brightness-95',
  outline:
    'bg-transparent text-brand border-2 border-brand hover:bg-brand-soft active:bg-brand-soft',
};

const SIZE: Record<ButtonSize, string> = {
  // min-h/min-w guarantee the 44px touch target from the design system.
  sm: 'min-h-tap px-3 py-2 text-label rounded-md gap-1.5',
  md: 'min-h-tap px-4 py-2.5 text-body rounded-md gap-2',
  lg: 'min-h-[3.25rem] px-6 py-3 text-h2 rounded-lg gap-2.5',
  xl: 'min-h-[4rem] px-8 py-4 text-h1 rounded-xl gap-3',
};

/**
 * The primary action control.
 *
 * States: default · hover · focus-visible (global ring) · active (scale) · disabled · loading.
 * While `loading` the button keeps its width (label stays), sets `aria-busy`, and ignores clicks.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    fullWidth = false,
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
        'relative inline-flex select-none items-center justify-center font-ui font-semibold',
        'transition-[transform,background-color,box-shadow,filter] duration-fast ease-out',
        'active:scale-[0.97] motion-reduce:active:scale-100',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100',
        VARIANT[variant],
        SIZE[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? (
        <>
          <Spinner />
          {/* Label stays mounted so the button cannot change width mid-press. */}
          <span className="opacity-70">{children}</span>
        </>
      ) : (
        <>
          {icon ? <span className="shrink-0">{icon}</span> : null}
          {children}
        </>
      )}
    </button>
  );
});

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <svg
      className="size-5 shrink-0 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
      role="status"
      aria-label={label}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
