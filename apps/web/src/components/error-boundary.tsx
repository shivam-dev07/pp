import { Component, type ErrorInfo, type ReactNode } from 'react';

import { reportBoundaryError } from '../lib/error-reporting';

type Props = {
  children: ReactNode;
  /** Shown in the heading, e.g. the route name. Omit for the generic message. */
  label?: string;
  /** Optional extra recovery action, rendered after the standard ones. */
  onReset?: () => void;
};

type State = { error: Error | null };

/**
 * Error boundary (P10).
 *
 * ## What it is for
 *
 * A thrown render error in React unmounts the whole tree, which for this app means a black screen
 * mid-game with no explanation. A boundary per route keeps the failure local: the navigation, the
 * language switcher and the room code stay usable, and the player is told what happened and offered a
 * way out.
 *
 * ## Recovery actions, and why these three
 *
 * - **Try again** re-renders the same subtree. Correct for a transient failure (a race on a game view,
 *   a bad parse of a frame that will be replaced).
 * - **Reload** is the honest fallback. The client re-fetches a snapshot on connect, so a reload
 *   mid-game recovers the current state rather than replaying from the start — that is the whole
 *   point of snapshots being first-class.
 * - **Back to home** for the case where the route itself is broken and neither of the above helps.
 *
 * The error text is shown rather than hidden because the person most likely to see this screen in
 * development is the person who can fix it.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    reportBoundaryError(error, info.componentStack ?? undefined);
  }

  private readonly reset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <main
        role="alert"
        className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-5 p-6 text-center"
      >
        <div className="flex flex-col gap-2">
          <h1 className="text-h2 font-bold">Something went wrong</h1>
          <p className="text-body text-text-muted">
            {this.props.label
              ? `The ${this.props.label} screen hit an error.`
              : 'This screen hit an error.'}{' '}
            The game is still running — you can rejoin from the same link.
          </p>
        </div>

        <details className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-sunken)] p-3 text-left">
          <summary className="cursor-pointer text-sm font-semibold">Technical details</summary>
          <pre className="mt-2 overflow-auto text-xs whitespace-pre-wrap text-text-muted">
            {error.message}
            {error.stack ? `\n\n${error.stack}` : ''}
          </pre>
        </details>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={this.reset}
            className="rounded-[var(--radius-md)] bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-[var(--brand-contrast)]"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => {
              window.location.reload();
            }}
            className="rounded-[var(--radius-md)] border border-[var(--border)] px-4 py-2 text-sm font-semibold"
          >
            Reload
          </button>
          <a
            href="/"
            className="rounded-[var(--radius-md)] border border-[var(--border)] px-4 py-2 text-sm font-semibold"
          >
            Back to home
          </a>
        </div>
      </main>
    );
  }
}
