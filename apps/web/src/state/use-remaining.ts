import { useEffect, useState } from 'react';

/**
 * Milliseconds remaining until a server deadline, ticking ten times a second.
 *
 * The server owns the clock (Section 3.5); this only renders it. A `null` deadline means "no timer",
 * which renders as 0 rather than as an infinite bar. Every game needs this, so it lives in one place
 * rather than being copied per controller.
 */
export function useRemaining(deadline: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deadline === null) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 100);
    return () => {
      clearInterval(id);
    };
  }, [deadline]);

  if (deadline === null) return 0;
  return Math.max(0, deadline - now);
}
