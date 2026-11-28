import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';

import { cn } from '../class-names.js';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  /** Helper text shown under the field. */
  hint?: string;
  /** Error message; also switches the field to its error state (icon + colour + text). */
  error?: string | null;
  size?: 'sm' | 'md' | 'lg';
  /** Element rendered inside the field at the start (e.g. an icon). */
  leading?: ReactNode;
  trailing?: ReactNode;
  wrapperClassName?: string;
}

const SIZE = {
  sm: 'min-h-tap px-3 text-body',
  md: 'min-h-tap px-4 text-body',
  lg: 'min-h-[3.5rem] px-5 text-h2',
} as const;

/**
 * Text input with a visible label, hint and error state.
 *
 * The label is always visible (never a placeholder-only field) and is wired with `htmlFor`; the
 * error is announced via `aria-describedby` + `aria-invalid`, and carries an icon so the message
 * does not rely on red alone.
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, size = 'md', leading, trailing, className, wrapperClassName, id, ...rest },
  ref,
) {
  const generated = useId();
  const inputId = id ?? `input-${generated}`;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('flex flex-col gap-1.5', wrapperClassName)}>
      <label htmlFor={inputId} className="text-label font-semibold text-text">
        {label}
      </label>
      <div className="relative flex items-center">
        {leading ? (
          <span className="pointer-events-none absolute left-3 text-text-muted">{leading}</span>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            'w-full rounded-md border bg-surface text-text placeholder:text-text-muted/70',
            'transition-colors duration-fast',
            'disabled:cursor-not-allowed disabled:opacity-50',
            SIZE[size],
            leading ? 'pl-10' : undefined,
            trailing ? 'pr-10' : undefined,
            error
              ? 'border-danger focus-visible:border-danger'
              : 'border-border hover:border-text-muted/50',
            className,
          )}
          {...rest}
        />
        {trailing ? <span className="absolute right-3 text-text-muted">{trailing}</span> : null}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="flex items-center gap-1.5 text-label text-danger">
          <WarningIcon />
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-label text-text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

function WarningIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-hidden="true" fill="currentColor">
      <path d="M8 1.5a1 1 0 0 1 .87.5l6 10.4A1 1 0 0 1 14 14H2a1 1 0 0 1-.87-1.5l6-10.4A1 1 0 0 1 8 1.5Zm0 3.7a.85.85 0 0 0-.85.9l.2 3.3a.65.65 0 0 0 1.3 0l.2-3.3A.85.85 0 0 0 8 5.2Zm0 6.1a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Z" />
    </svg>
  );
}
