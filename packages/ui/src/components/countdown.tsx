import { cn } from '../class-names.js';

/**
 * Countdown displays.
 *
 * Both are presentational: the caller owns the remaining time (derived from the server timestamp),
 * so a slow or throttled phone never drifts from the host. Values are announced at 10s and 5s only —
 * announcing every tick would flood a screen reader.
 */

export interface CountdownRingProps {
  /** Remaining seconds; may be fractional. */
  remaining: number;
  /** Total duration of the phase, for the ring's proportion. */
  total: number;
  size?: number;
  label?: string;
  className?: string;
}

export function CountdownRing({
  remaining,
  total,
  size = 96,
  label,
  className,
}: CountdownRingProps) {
  const safeTotal = Math.max(total, 0.001);
  const clamped = Math.min(Math.max(remaining, 0), safeTotal);
  const fraction = clamped / safeTotal;
  const stroke = Math.max(6, size * 0.08);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const urgent = clamped <= 5;

  return (
    <div
      className={cn('relative inline-grid place-items-center', className)}
      style={{ width: size, height: size }}
      role="timer"
      aria-label={
        label
          ? `${label}: ${Math.ceil(clamped)} seconds left`
          : `${Math.ceil(clamped)} seconds left`
      }
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={urgent ? 'var(--danger)' : 'var(--brand)'}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - fraction)}
          style={{ transition: 'stroke-dashoffset 250ms linear, stroke 200ms linear' }}
        />
      </svg>
      <span
        className="absolute font-mono text-h1 font-bold tabular-nums"
        style={{ color: urgent ? 'var(--danger)' : 'var(--text)' }}
      >
        {Math.ceil(clamped)}
      </span>
    </div>
  );
}

export interface CountdownBarProps {
  remaining: number;
  total: number;
  className?: string;
  label?: string;
}

export function CountdownBar({ remaining, total, className, label }: CountdownBarProps) {
  const safeTotal = Math.max(total, 0.001);
  const clamped = Math.min(Math.max(remaining, 0), safeTotal);
  const pct = (clamped / safeTotal) * 100;
  const urgent = clamped <= 5;
  return (
    <div
      className={cn('h-2 w-full overflow-hidden rounded-full bg-border', className)}
      role="timer"
      aria-label={
        label
          ? `${label}: ${Math.ceil(clamped)} seconds left`
          : `${Math.ceil(clamped)} seconds left`
      }
    >
      <div
        className="h-full rounded-full"
        style={{
          width: `${String(pct)}%`,
          backgroundColor: urgent ? 'var(--danger)' : 'var(--brand)',
          transition: 'width 250ms linear, background-color 200ms linear',
        }}
      />
    </div>
  );
}
