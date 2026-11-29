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
    /*
     * Two elements: the page, and the column inside it.
     *
     * The outer element carries `overflow-x-clip`, not `overflow-x-hidden`. The difference matters:
     * `hidden` makes the element a scroll container, which breaks `position: sticky` in the children
     * *and* still lets an absolutely-positioned descendant widen the scrollable area. `clip` paints
     * outside the box away without creating a scroll container, so the decorative circles cannot
     * extend the document and the footer keeps working.
     */
    <div
      className={cn('relative isolate min-h-dvh w-full overflow-x-clip bg-bg text-text', className)}
      style={{ ['--stage-scale' as string]: '1' }}
    >
      {variant === 'default' ? <StageBackdrop /> : null}
      {/*
       * One join card, moved with CSS `order` rather than rendered twice.
       *
       * On a projector (`lg` and up) the footer sits at the bottom of a fixed-height stage, exactly as
       * the big screen has always shown it.
       *
       * On a phone, a footer at the bottom of the flow put the join QR below the fold - the host has to
       * scroll to find the one thing they need to show the room - and making it sticky instead painted
       * it *over* the submissions panel and leaderboard, which is the overlap this was reported for.
       * So below `lg` the column becomes a row-less flex where the footer is ordered first: it is the
       * first thing on screen and cannot overlap anything.
       *
       * `order` is why there is a single copy. Rendering the footer twice and hiding one with `hidden`
       * also works visually, but it puts two room codes and two QR SVGs in the DOM, where a screen
       * reader announces both and an `aria-label` selector matches an invisible element.
       */}
      <div
        className={cn(
          'relative mx-auto flex w-full max-w-[1600px] flex-col px-[5%] py-[4%]',
          /*
           * `h-dvh`, not `min-h-dvh`, from `lg` up. The desktop stage is a projector screen: it should
           * be exactly one viewport tall so `main` absorbs the slack and the footer - the join QR -
           * always lands on screen. With `min-h-dvh` a larger QR pushed the footer ~250px below the
           * fold, which is the one place it must never be.
           *
           * On phones the stage is a normal scrolling document instead, so `min-h-dvh` stays.
           */
          'lg:h-dvh lg:min-h-0',
        )}
      >
        {footer ? (
          <footer className="order-first mb-4 shrink-0 lg:order-none lg:mt-6 lg:mb-0">
            {footer}
          </footer>
        ) : null}
        <main className="flex min-h-0 flex-1 flex-col justify-center">{children}</main>
      </div>
    </div>
  );
}

/** Soft block-based backdrop: two large colour fields and a grid, all from tokens. */
function StageBackdrop() {
  return (
    /*
     * `overflow-hidden` belongs here, on the backdrop, not on the stage.
     *
     * These two circles are 60rem and 44rem wide and deliberately off-centre, so they extend past the
     * viewport on purpose. The stage used to clip them; moving the clip to the stage container is what
     * broke the sticky footer, and removing it entirely let the circles widen the document - on a 390px
     * phone the page became 675px wide and scrolled sideways. Clipping at the wrapper that owns them
     * keeps both properties: the decoration is invisible outside the viewport, and nothing else in the
     * stage is affected.
     */
    <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden="true">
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
        /*
         * Side by side at every width, not stacked below `sm`.
         *
         * It used to be `flex-col` until 640px, which is wrong for this card specifically: on a phone
         * the card is full-width, so stacking put the 120px QR *above* the code in a 242px column and
         * pushed the host lobby's footer to ~300px - the join code ended up a full screen below the
         * fold. A QR next to its code is only ~100px tall and fits beside the text at 320px.
         */
        'flex flex-row items-center gap-3 rounded-xl border border-border bg-surface p-3 text-left shadow-lg sm:gap-5 sm:p-4',
        /*
         * From `lg` up this card is the thing a room of people scans from a few metres away, so it
         * gets much more room: a 104px QR is scanable from an arm's length, not across a room. The
         * QR itself is sized by the `.qr-code` rule below rather than by a prop, so the two stay in
         * step and the card grows around whatever size the QR ends up.
         */
        'lg:gap-7 lg:p-6',
        className,
      )}
    >
      <div className="shrink-0 rounded-lg bg-white p-1.5 sm:p-2 lg:p-3">{qr}</div>
      <div className="w-full min-w-0">
        <p className="text-label font-semibold tracking-wide text-text-muted uppercase">{label}</p>
        <p className="truncate font-mono text-label font-semibold text-text-muted" title={joinUrl}>
          {joinUrl.replace(/^https?:\/\//, '')}
        </p>
        <p
          className="mt-1 font-mono text-h2 leading-none text-brand-ink lg:text-display"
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
