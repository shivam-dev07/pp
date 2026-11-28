import type { ReactNode } from 'react';

import { cn } from '../class-names.js';

/**
 * Host stage: the big-screen surface.
 *
 * It fixes a 16:9 area, keeps a 5% safe margin (projectors overscan), and exposes `--stage-scale`
 * derived from the viewport so type authored in `em`/`text-*` grows with the display and stays
 * readable from the back of a room.
 */
export interface HostStageProps {
  children: ReactNode;
  /** Content pinned to the bottom bar (usually the room code + QR). */
  footer?: ReactNode;
  className?: string;
  /** Background treatment; `plain` is used by screenshots and print. */
  variant?: 'default' | 'plain';
}

export function HostStage({ children, footer, className, variant = 'default' }: HostStageProps) {
  return (
    <div
      className={cn('relative isolate min-h-dvh w-full overflow-hidden bg-bg text-text', className)}
      style={{ ['--stage-scale' as string]: '1' }}
    >
      {variant === 'default' ? <StageBackdrop /> : null}
      <div className="relative mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col px-[5%] py-[4%]">
        <main className="flex min-h-0 flex-1 flex-col justify-center">{children}</main>
        {footer ? <footer className="mt-6 shrink-0">{footer}</footer> : null}
      </div>
    </div>
  );
}

/** Soft block-based backdrop: two large colour fields and a grid, all from tokens. */
function StageBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden="true">
      <div className="absolute -top-1/3 left-1/2 size-[60rem] -translate-x-1/2 rounded-full bg-brand/10 blur-3xl" />
      <div className="absolute -bottom-1/2 right-0 size-[44rem] rounded-full bg-accent/10 blur-3xl" />
      <div
        className="absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage:
            'linear-gradient(var(--text) 1px, transparent 1px), linear-gradient(90deg, var(--text) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
        }}
      />
    </div>
  );
}

/**
 * The join card: room code + QR, sized for someone standing three metres away.
 * The code is grouped in monospace with wide tracking so `O/0` and `I/1` are distinguishable.
 */
export interface QRCardProps {
  roomCode: string;
  joinUrl: string;
  /** Rendered QR (pass a `qrcode.react` node so this package stays renderer-agnostic). */
  qr: ReactNode;
  label?: string;
  className?: string;
}

export function QRCard({ roomCode, joinUrl, qr, label = 'Join at', className }: QRCardProps) {
  return (
    <div
      className={cn(
        // Stacks on narrow screens (360px) and sits side-by-side on a host stage.
        'flex flex-col items-center gap-4 rounded-xl border border-border bg-surface p-4 text-center shadow-lg',
        'sm:flex-row sm:items-center sm:gap-5 sm:text-left',
        className,
      )}
    >
      <div className="shrink-0 rounded-md bg-white p-2">{qr}</div>
      <div className="w-full min-w-0 sm:w-auto">
        <p className="text-label font-semibold tracking-wide text-text-muted uppercase">{label}</p>
        <p className="truncate font-mono text-label font-semibold text-text-muted" title={joinUrl}>
          {joinUrl.replace(/^https?:\/\//, '')}
        </p>
        <p
          className="mt-1 font-mono text-h1 leading-none text-brand-ink"
          aria-label={`Room code ${roomCode}`}
        >
          {roomCode}
        </p>
      </div>
    </div>
  );
}

/** Animated chip for each player as they join the lobby. */
export interface PlayerChipsProps {
  players: { id: string; name: string; isFacilitator?: boolean; offline?: boolean }[];
  className?: string;
  max?: number;
}

export function PlayerChips({ players, className, max = 60 }: PlayerChipsProps) {
  const shown = players.slice(0, max);
  const overflow = players.length - shown.length;
  return (
    <ul
      className={cn('flex flex-wrap gap-2', className)}
      aria-label={`${String(players.length)} players`}
    >
      {shown.map((p) => (
        <li
          key={p.id}
          className={cn(
            'animate-pop-in rounded-full border px-3 py-1.5 text-label font-semibold',
            p.offline
              ? 'border-border bg-surface-sunken text-text-muted'
              : 'border-brand/30 bg-brand-soft text-brand-ink',
          )}
        >
          {p.name}
          {p.isFacilitator ? (
            <span className="ml-1 text-[10px] uppercase opacity-70">host</span>
          ) : null}
        </li>
      ))}
      {overflow > 0 ? (
        <li className="rounded-full border border-border px-3 py-1.5 text-label font-semibold text-text-muted">
          +{overflow} more
        </li>
      ) : null}
    </ul>
  );
}

/** Scoreboard panel for the host screen. */
export function ScoreboardPanel({
  title = 'Scoreboard',
  children,
  className,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'flex min-h-0 flex-col rounded-xl border border-border bg-surface p-4',
        className,
      )}
      aria-labelledby="scoreboard-title"
    >
      <h2 id="scoreboard-title" className="mb-3 text-h2 font-bold">
        {title}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  );
}
