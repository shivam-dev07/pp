import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  installGlobalErrorHandlers,
  reportBoundaryError,
  setErrorReporter,
  type ClientErrorReport,
} from '../src/lib/error-reporting.js';

/**
 * These run without a DOM, which is deliberate: the module is written so that its reporting decisions
 * are testable in Node, and only the two `window.addEventListener` calls need a browser. The tests
 * install a minimal `window` to exercise those two paths rather than skipping them.
 */

afterEach(() => {
  setErrorReporter(null);
  vi.unstubAllGlobals();
});

/** A window stub that records listeners so the test can dispatch through them. */
function fakeWindow() {
  const listeners = new Map<string, (event: unknown) => void>();
  return {
    location: { pathname: '/play' },
    addEventListener: (name: string, handler: (event: unknown) => void) => {
      listeners.set(name, handler);
    },
    removeEventListener: (name: string, handler: (event: unknown) => void) => {
      if (listeners.get(name) === handler) listeners.delete(name);
    },
    dispatch: (name: string, event: unknown) => listeners.get(name)?.(event),
    has: (name: string) => listeners.has(name),
  };
}

describe('client error reporting', () => {
  it('reports nothing when no reporter is installed', () => {
    // The default is off: no reporting function means no call, no network, nothing leaving the browser.
    expect(() => {
      reportBoundaryError(new Error('boom'));
    }).not.toThrow();
  });

  it('reports a boundary error with source and message', () => {
    const reports: ClientErrorReport[] = [];
    setErrorReporter((report) => reports.push(report));

    reportBoundaryError(new Error('render exploded'), 'at Foo\nat Bar');

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ source: 'boundary', message: 'render exploded' });
    expect(reports[0]?.componentStack).toContain('at Foo');
  });

  it('coerces a non-Error boundary value into a message', () => {
    const reports: ClientErrorReport[] = [];
    setErrorReporter((report) => reports.push(report));

    reportBoundaryError('a string was thrown');

    expect(reports[0]?.message).toBe('a string was thrown');
  });

  it('captures window errors', () => {
    const win = fakeWindow();
    vi.stubGlobal('window', win);
    const reports: ClientErrorReport[] = [];
    setErrorReporter((report) => reports.push(report));

    const teardown = installGlobalErrorHandlers();
    win.dispatch('error', { message: 'script error', error: new Error('script error') });

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ source: 'window.error', route: '/play' });
    teardown();
  });

  it('captures unhandled rejections, including non-Error reasons', () => {
    const win = fakeWindow();
    vi.stubGlobal('window', win);
    const reports: ClientErrorReport[] = [];
    setErrorReporter((report) => reports.push(report));

    const teardown = installGlobalErrorHandlers();
    win.dispatch('unhandledrejection', { reason: new Error('async boom') });
    win.dispatch('unhandledrejection', { reason: 'plain string' });

    expect(reports).toHaveLength(2);
    expect(reports[0]?.message).toBe('async boom');
    expect(reports[1]?.message).toBe('plain string');
    teardown();
  });

  it('never includes the query string or hash in the reported route', () => {
    const win = fakeWindow();
    win.location = { pathname: '/play' };
    // A real browser's location has search and hash; the reporter must only pass the path.
    Object.assign(win.location, { search: '?token=secret-session-token', hash: '#secret' });
    vi.stubGlobal('window', win);
    const reports: ClientErrorReport[] = [];
    setErrorReporter((report) => reports.push(report));

    const teardown = installGlobalErrorHandlers();
    win.dispatch('error', { message: 'boom', error: new Error('boom') });

    expect(reports[0]?.route).toBe('/play');
    expect(JSON.stringify(reports)).not.toContain('secret');
    teardown();
  });

  it('removes its listeners on teardown', () => {
    const win = fakeWindow();
    vi.stubGlobal('window', win);
    const teardown = installGlobalErrorHandlers();
    expect(win.has('error')).toBe(true);
    expect(win.has('unhandledrejection')).toBe(true);
    teardown();
    expect(win.has('error')).toBe(false);
    expect(win.has('unhandledrejection')).toBe(false);
  });

  it('can replace and then clear a reporter', () => {
    const first = vi.fn();
    const second = vi.fn();
    setErrorReporter(first);
    setErrorReporter(second);
    reportBoundaryError(new Error('x'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    setErrorReporter(null);
    reportBoundaryError(new Error('y'));
    expect(second).toHaveBeenCalledTimes(1);
  });
});
