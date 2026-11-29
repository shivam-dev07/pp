import { useCallback, useEffect, useState } from 'react';

import { ApiError } from './api.js';

/**
 * A minimal async-data hook for the admin screens (P9).
 *
 * React Query is already a dependency, but the admin needs so little of it — fetch, show loading, show
 * error, refetch after a mutation — that a 40-line hook is easier to reason about than configuring
 * query keys and invalidation for eight screens. It does one thing the naive version does not: it
 * ignores a response that arrives after the component unmounted or after a newer request started,
 * which is the usual source of "stale data flashes back" bugs.
 */
export type AsyncState<T> =
  { status: 'loading' } | { status: 'error'; error: ApiError } | { status: 'ready'; data: T };

export function useAsync<T>(
  load: () => Promise<T>,
  deps: readonly unknown[],
): { state: AsyncState<T>; reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);

  // The loader is recreated every render by callers; depending on it directly would loop forever.
  // Callers pass the values it closes over as `deps` instead.
  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    load().then(
      (data) => {
        if (!cancelled) setState({ status: 'ready', data });
      },
      (caught: unknown) => {
        if (cancelled) return;
        setState({
          status: 'error',
          error:
            caught instanceof ApiError
              ? caught
              : new ApiError(0, 'UNKNOWN', 'Could not reach the server.'),
        });
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see the comment above.
  }, [...deps, nonce]);

  const reload = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  return { state, reload };
}
