import { cn } from '../class-names.js';

export interface ProgressStepsProps {
  steps: { id: string; label: string }[];
  /** Zero-based index of the current step. */
  current: number;
  className?: string;
}

/**
 * Round/turn progress. The current step is marked with `aria-current="step"` and a filled bar, and
 * completed steps show a check so the state is not conveyed by colour alone.
 */
export function ProgressSteps({ steps, current, className }: ProgressStepsProps) {
  return (
    <ol className={cn('flex items-center gap-2', className)} aria-label="Progress">
      {steps.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={step.id} className="flex flex-1 items-center gap-2">
            <span
              className={cn(
                'grid size-7 shrink-0 place-items-center rounded-full border-2 font-mono text-[11px] font-bold',
                done && 'border-brand bg-brand text-brand-contrast',
                active && 'border-brand bg-brand-soft text-brand-ink',
                !done && !active && 'border-border bg-surface text-text-muted',
              )}
              aria-current={active ? 'step' : undefined}
            >
              {done ? (
                <svg
                  viewBox="0 0 16 16"
                  className="size-3.5"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M13.7 4.3a1 1 0 0 1 0 1.4l-6.5 6.5a1 1 0 0 1-1.4 0L2.3 8.7a1 1 0 0 1 1.4-1.4l2.8 2.8 5.8-5.8a1 1 0 0 1 1.4 0Z" />
                </svg>
              ) : (
                index + 1
              )}
            </span>
            <span
              className={cn(
                'truncate text-label',
                active ? 'font-semibold text-text' : 'text-text-muted',
                'hidden sm:inline',
              )}
            >
              {step.label}
              {done ? <span className="sr-only"> (completed)</span> : null}
            </span>
            {index < steps.length - 1 ? (
              <span
                className={cn('h-0.5 flex-1 rounded-full', done ? 'bg-brand' : 'bg-border')}
                aria-hidden="true"
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
