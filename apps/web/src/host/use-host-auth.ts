import { useCallback, useState } from 'react';

import { clearHostSession, readHostSession } from './credentials';

/**
 * The facilitator's sign-in state for this tab.
 *
 * Read lazily from `sessionStorage` on first render so a host who reloads mid-event lands straight back
 * in the console instead of being asked to sign in again with a room full of people waiting.
 */
export function useHostAuth(): {
  user: string | null;
  signIn: (user: string) => void;
  signOut: () => void;
} {
  const [user, setUser] = useState<string | null>(() => readHostSession()?.user ?? null);

  const signIn = useCallback((next: string) => {
    setUser(next);
  }, []);

  const signOut = useCallback(() => {
    clearHostSession();
    setUser(null);
  }, []);

  return { user, signIn, signOut };
}
