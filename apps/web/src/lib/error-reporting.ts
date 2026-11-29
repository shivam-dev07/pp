/**
 * Client-side error reporting (P10).
 *
 * ## Why a hook rather than a dependency
 *
 * Sentry, Datadog and friends are all reasonable, and none of them should be wired into a platform
 * whose default deployment is somebody's office party: an off-by-default reporter that a self-hoster
 * can switch on is honest about what leaves the building, whereas a bundled SDK that ships "off" but
 * 40 kB heavier is not.
 *
 * ## What is reported
 *
 * The message, the stack, the route, and the component stack. **Not** the player's name, room code,
 * session token or any game content: a crash report from a party game should not contain who played
 * it. The hook receives a plain object and decides what to do; the default is to do nothing.
 */

export type ClientErrorReport = {
  /** Where it happened: `window.error`, `unhandledrejection`, or `boundary`. */
  source: 'window.error' | 'unhandledrejection' | 'boundary';
  message: string;
  stack?: string;
  /** The route at the time, without query string or hash. */
  route: string;
  /** React's component stack, for boundary reports. */
  componentStack?: string;
};

export type ErrorReporter = (report: ClientErrorReport) => void;

let reporter: ErrorReporter | null = null;

/**
 * Installs a reporter. Passing `null` turns reporting off, which is the default.
 *
 * Not an analytics call: this is deliberately a single assignable slot so there is no plugin chain to
 * reason about and no way for a reporter to be duplicated across hot reloads.
 */
export function setErrorReporter(next: ErrorReporter | null): void {
  reporter = next;
}

/** The current route as the browser sees it, stripping anything that could identify a session. */
function currentRoute(): string {
  if (typeof window === 'undefined') return '';
  // Query strings carry invite tokens and session ids; the path alone is what is safe to transmit.
  return window.location.pathname;
}

/** Installs the default (no-op) reporters plus window-level handlers. Returns a teardown. */
export function installGlobalErrorHandlers(): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const onError = (event: ErrorEvent): void => {
    reporter?.({
      source: 'window.error',
      message: event.message || 'Unknown error',
      stack: event.error instanceof Error ? event.error.stack : undefined,
      route: currentRoute(),
    });
  };

  const onRejection = (event: PromiseRejectionEvent): void => {
    const reason: unknown = event.reason;
    reporter?.({
      source: 'unhandledrejection',
      message: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack : undefined,
      route: currentRoute(),
    });
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}

/** Reports from an error boundary. Exported so the boundary does not reach into module state. */
export function reportBoundaryError(error: unknown, componentStack?: string): void {
  const err = error instanceof Error ? error : new Error(String(error));
  reporter?.({
    source: 'boundary',
    message: err.message,
    stack: err.stack,
    route: currentRoute(),
    ...(componentStack ? { componentStack } : {}),
  });
}
