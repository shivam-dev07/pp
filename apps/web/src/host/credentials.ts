/**
 * Host sign-in.
 *
 * ## Why this exists
 *
 * The host tab used to open straight onto "create a room", with the whole facilitator console - room
 * code, game queue, submission links, leaderboard - visible to anyone who typed `/host`. At an office
 * party that is the projector machine: the person who wanders up to the laptop could queue a game,
 * read the colleague submissions, or end the room mid-round.
 *
 * So room creation sits behind a login with fixed credentials, and the console only renders once
 * someone has signed in.
 *
 * ## What this is, and is not
 *
 * This is a **door, not a vault**. The credentials are compiled into the web bundle, so anyone who
 * reads the JavaScript can read them; and the room API is unchanged, so a client that speaks the
 * socket protocol directly is not stopped. It stops the realistic problem - a passer-by picking up the
 * projector laptop - and it is honest about that rather than implying more security than it has.
 *
 * Real per-facilitator accounts belong to the admin application, which has a server-verified session
 * (`AuthProvider`, `LoginScreen`, the admin API) and is the right place for them. This gate is
 * deliberately local-only because a party host must be able to start a game when the venue wifi drops
 * to the point that the login endpoint times out.
 *
 * ## Changing the credentials
 *
 * Set `VITE_HOST_USER` / `VITE_HOST_PASSWORD` at build time. Unset, the defaults below apply, which is
 * what the deployed demo uses. Keep them out of anything customer-facing unless the customer sets
 * their own - they are in the bundle either way.
 *
 * The session is kept in `sessionStorage`, not `localStorage`: closing the tab signs the host out, so
 * a shared machine does not stay unlocked for the next person.
 */

const DEFAULT_USER = 'host';
const DEFAULT_PASSWORD = 'party2026';

const STORAGE_KEY = 'party.host.auth.v1';

/** The credentials this build accepts. Vite inlines these at build time. */
export const HOST_CREDENTIALS = {
  user: (import.meta.env.VITE_HOST_USER as string | undefined) ?? DEFAULT_USER,
  password: (import.meta.env.VITE_HOST_PASSWORD as string | undefined) ?? DEFAULT_PASSWORD,
} as const;

/**
 * Whether a sign-in attempt is accepted.
 *
 * Comparison is case-insensitive on the username and exact on the password, and both are trimmed of
 * surrounding whitespace because an on-screen keyboard adds a trailing space far more often than a
 * password legitimately starts or ends with one.
 */
export function checkHostCredentials(user: string, password: string): boolean {
  const userOk = user.trim().toLowerCase() === HOST_CREDENTIALS.user.trim().toLowerCase();
  const passwordOk = password.trim() === HOST_CREDENTIALS.password;
  return userOk && passwordOk;
}

/** Reads the stored sign-in, or null. Survives a reload within the same tab, not a new tab. */
export function readHostSession(): { user: string } | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'user' in parsed &&
      typeof parsed.user === 'string'
    ) {
      return { user: (parsed as { user: string }).user };
    }
    return null;
  } catch {
    // Private-mode browsers throw on sessionStorage access. A host should still be able to play.
    return null;
  }
}

export function writeHostSession(user: string): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ user }));
  } catch {
    // Ignored: the in-memory sign-in still works for this page load.
  }
}

export function clearHostSession(): void {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignored.
  }
}
