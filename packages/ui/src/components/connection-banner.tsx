import { cn } from '../class-names.js';

export type ConnectionState = 'connected' | 'reconnecting' | 'offline' | 'degraded';

export interface ConnectionBannerProps {
  state: ConnectionState;
  /** Seconds until the next retry, if known. */
  retryInSeconds?: number;
  className?: string;
}

const COPY: Record<ConnectionState, { title: string; detail: string }> = {
  connected: { title: 'Connected', detail: 'You are in the game.' },
  reconnecting: { title: 'Reconnecting…', detail: 'Hold tight, we are getting you back in.' },
  offline: { title: 'You are offline', detail: 'Check your connection — your seat is saved.' },
  degraded: { title: 'Slow connection', detail: 'Some updates may arrive late.' },
};

/**
 * Connectivity banner. Renders nothing when connected (no persistent chrome), and is a polite live
 * region so a screen-reader user hears the change without losing their place.
 */
export function ConnectionBanner({ state, retryInSeconds, className }: ConnectionBannerProps) {
  if (state === 'connected') return null;
  const copy = COPY[state];
  const tone =
    state === 'offline'
      ? 'bg-danger-soft text-danger border-danger/30'
      : state === 'reconnecting'
        ? 'bg-warning-soft text-warning border-warning/30'
        : 'bg-warning-soft text-warning border-warning/30';

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex items-center gap-2 border-b px-4 py-2 text-label font-semibold',
        tone,
        className,
      )}
    >
      <span className="relative flex size-2.5 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60 motion-reduce:animate-none" />
        <span className="relative inline-flex size-2.5 rounded-full bg-current" />
      </span>
      <span>{copy.title}</span>
      <span className="font-normal opacity-80">
        {retryInSeconds !== undefined && state === 'reconnecting'
          ? `Retrying in ${String(Math.max(0, Math.ceil(retryInSeconds)))}s`
          : copy.detail}
      </span>
    </div>
  );
}
