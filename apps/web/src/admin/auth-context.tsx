import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { api, readToken, tryRefresh, writeToken, type AdminUser } from './api.js';

/**
 * Admin session state (P9).
 *
 * On mount the provider tries, in order: an existing token through `/me`, then a silent refresh from
 * the httpOnly cookie. That is what makes a page reload keep the session without ever putting the
 * refresh token where JavaScript can read it.
 */

type AuthState =
  | { status: 'loading' }
  | { status: 'signed-out'; reason?: 'expired' | 'none' }
  | { status: 'signed-in'; user: AdminUser };

type AuthContextValue = {
  state: AuthState;
  signIn: (tenantSlug: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    const restore = async (): Promise<void> => {
      if (readToken()) {
        try {
          const { user } = await api.me();
          if (!cancelled) setState({ status: 'signed-in', user });
          return;
        } catch {
          // Fall through to a cookie refresh.
        }
      }
      const refreshed = await tryRefresh();
      if (!refreshed) {
        if (!cancelled) setState({ status: 'signed-out', reason: 'none' });
        return;
      }
      try {
        const { user } = await api.me();
        if (!cancelled) setState({ status: 'signed-in', user });
      } catch {
        if (!cancelled) setState({ status: 'signed-out', reason: 'expired' });
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = useCallback(async (tenantSlug: string, email: string, password: string) => {
    const body = await api.login(tenantSlug, email, password);
    setState({ status: 'signed-in', user: body.user });
  }, []);

  const signOut = useCallback(async () => {
    await api.logout().catch(() => undefined);
    writeToken(null);
    setState({ status: 'signed-out', reason: 'none' });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ state, signIn, signOut }),
    [state, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

/** The signed-in user, for screens that only render inside the authenticated layout. */
export function useAdminUser(): AdminUser {
  const { state } = useAuth();
  if (state.status !== 'signed-in') throw new Error('no signed-in user in this tree');
  return state.user;
}
