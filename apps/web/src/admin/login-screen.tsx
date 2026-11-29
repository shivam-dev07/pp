import { useState, type FormEvent } from 'react';

import { ApiError } from './api.js';
import { useAuth } from './auth-context.js';
import { Button, ErrorBanner, Field, inputClass } from './ui.js';

/**
 * Admin sign-in (P9).
 *
 * Three fields: workspace, email, password. The workspace is part of the credential rather than
 * derived from the email, because the same address can exist in two tenants and a login that guessed
 * would authenticate the wrong account (the server documents the same reasoning).
 *
 * Failure messaging is deliberately uniform: "Email or password is incorrect" for a wrong password, an
 * unknown email and an unknown workspace alike. Saying which was wrong would let this form enumerate
 * staff addresses and customer workspaces.
 */
export function LoginScreen() {
  const { signIn } = useAuth();
  const [tenantSlug, setTenantSlug] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(tenantSlug.trim(), email.trim(), password);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught
          : new ApiError(0, 'UNKNOWN', 'Could not reach the server. Check your connection.'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--surface-sunken)] p-6">
      <div className="w-full max-w-sm space-y-6">
        <header className="space-y-1">
          <h1 className="text-2xl font-bold">Admin sign in</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Manage events, content and results for your workspace.
          </p>
        </header>

        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <Field label="Workspace" htmlFor="workspace" hint="The slug from your invite link.">
            <input
              id="workspace"
              name="workspace"
              className={inputClass}
              value={tenantSlug}
              onChange={(event) => {
                setTenantSlug(event.target.value);
              }}
              autoComplete="organization"
              required
              autoFocus
            />
          </Field>

          <Field label="Email" htmlFor="email">
            <input
              id="email"
              name="email"
              type="email"
              className={inputClass}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              autoComplete="username"
              required
            />
          </Field>

          <Field label="Password" htmlFor="password">
            <input
              id="password"
              name="password"
              type="password"
              className={inputClass}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              autoComplete="current-password"
              required
            />
          </Field>

          {error ? (
            <ErrorBanner
              error={{
                message:
                  error.status === 429
                    ? 'Too many attempts. Wait a few minutes and try again.'
                    : error.message,
              }}
            />
          ) : null}

          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>

        <p className="text-xs text-[var(--text-muted)]">
          Forgotten your password? Ask a workspace owner to send you a reset link. Reset links are
          single-use and expire after an hour.
        </p>
      </div>
    </main>
  );
}
