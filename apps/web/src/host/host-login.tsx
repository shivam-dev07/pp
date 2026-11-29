import { Button, Card, Input } from '@party/ui';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { checkHostCredentials, writeHostSession } from '../host/credentials';

/**
 * Sign-in for the facilitator console.
 *
 * Deliberately plain and fast: this is the screen a host opens thirty seconds before a room fills up,
 * on an unfamiliar laptop, sometimes on a phone. One field for the user, one for the password, one
 * button. No password reset, no "remember me" - this credential is fixed per deployment, so there is
 * nothing to recover.
 */
export function HostLoginScreen({ onSignedIn }: { onSignedIn: (user: string) => void }) {
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    // Yielding a frame before the check keeps the button's pressed state from being skipped on a fast
    // device, and stops a double-tap from firing the handler twice.
    window.setTimeout(() => {
      if (checkHostCredentials(user, password)) {
        writeHostSession(user.trim());
        onSignedIn(user.trim());
        return;
      }
      setBusy(false);
      setError('Those details do not match. Check the host username and password and try again.');
      setPassword('');
    }, 150);
  };

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-surface p-5">
      {/* Soft brand wash, so the sign-in does not read as a corporate IT lock screen. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,color-mix(in_oklab,var(--brand)_22%,transparent),transparent_70%)]"
      />
      <div className="relative flex w-full max-w-sm flex-col gap-5">
        <Link to="/" className="flex items-center gap-2 self-center text-label text-text-muted">
          <span aria-hidden className="text-h3">
            🎉
          </span>
          <span>{import.meta.env.VITE_PRODUCT_NAME ?? 'Party Platform'}</span>
        </Link>

        <Card padding="lg">
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            <header className="flex flex-col gap-1">
              <h1 className="text-h1 font-extrabold">Host sign-in</h1>
              <p className="text-body text-text-muted">
                Sign in to create a room and run the games.
              </p>
            </header>

            <Input
              label="Host username"
              autoComplete="username"
              autoFocus
              value={user}
              onChange={(e) => {
                setUser(e.target.value);
                setError(null);
              }}
              size="lg"
            />
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
              error={error}
              size="lg"
            />

            <Button type="submit" size="lg" fullWidth loading={busy}>
              Sign in
            </Button>
          </form>
        </Card>

        <div className="flex flex-col items-center gap-2 text-center">
          <p className="text-label text-text-muted">
            Playing rather than hosting?{' '}
            <Link className="text-brand underline" to="/play">
              Join a room
            </Link>
          </p>
          <p className="text-label text-text-subtle">
            Host credentials are set per deployment. Ask whoever set up the event.
          </p>
        </div>
      </div>
    </main>
  );
}
