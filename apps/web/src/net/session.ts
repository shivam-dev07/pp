/**
 * Session persistence.
 *
 * A player's seat is identified by `{ roomCode, playerId, sessionToken }`. Keeping it in
 * `sessionStorage` means a refresh resumes the same seat (a core requirement) while closing the tab
 * ends the session, and two tabs can hold two different seats without clobbering each other.
 */

export type StoredSession = {
  roomCode: string;
  playerId: string;
  sessionToken: string;
  role: 'host' | 'facilitator' | 'player' | 'spectator';
  name: string;
  /** Facilitator PIN, host only. Never sent to other clients. */
  facilitatorPin?: string;
};

const KEY = 'party.session';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    // Private browsing can throw on access.
    return null;
  }
}

export function loadSession(): StoredSession | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof parsed.roomCode !== 'string' ||
      typeof parsed.playerId !== 'string' ||
      typeof parsed.sessionToken !== 'string' ||
      typeof parsed.name !== 'string'
    ) {
      return null;
    }
    return {
      roomCode: parsed.roomCode,
      playerId: parsed.playerId,
      sessionToken: parsed.sessionToken,
      role: parsed.role ?? 'player',
      name: parsed.name,
      ...(parsed.facilitatorPin ? { facilitatorPin: parsed.facilitatorPin } : {}),
    };
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(session));
  } catch {
    // Quota or private mode — the live session still works, only refresh-resume is lost.
  }
}

export function clearSession(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Remembers the last display name so returning players do not retype it. */
const NAME_KEY = 'party.name';

export function loadName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    // ignore
  }
}
