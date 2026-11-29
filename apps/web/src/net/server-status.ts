import { useEffect, useState } from 'react';

import { resolveApiBase } from '../net/socket-service';

/**
 * Server degradation notice (P10).
 *
 * The server reports, in `/api/public/config`, whether it is running without something it wanted —
 * today that means Redis, so snapshots are in memory and a restart loses live rooms. A facilitator
 * planning a 200-person event in that state deserves to know *before* the party, not when the server
 * is recycled halfway through it.
 *
 * Polled rather than pushed: the host screen already holds a socket, but putting operational status on
 * the game protocol would leak infrastructure concerns into a protocol that clients must implement
 * exactly. One small fetch every 30 s from one screen costs nothing.
 */

export type ServerStatus = {
  /** Non-null when degraded, e.g. `redis_unavailable`. */
  reason: string | null;
  /** False until the first successful probe. */
  checked: boolean;
};

const POLL_MS = 30_000;

export function useServerStatus(): ServerStatus {
  const [status, setStatus] = useState<ServerStatus>({ reason: null, checked: false });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const probe = async (): Promise<void> => {
      try {
        const response = await fetch(`${resolveApiBase()}/api/public/config`, {
          credentials: 'omit',
        });
        if (!response.ok) throw new Error(String(response.status));
        const body: unknown = await response.json();
        const degraded =
          typeof body === 'object' && body !== null
            ? (body as { degraded?: unknown }).degraded
            : null;
        if (!cancelled) {
          setStatus({ reason: typeof degraded === 'string' ? degraded : null, checked: true });
        }
      } catch {
        // A failed probe is not itself a degradation: the network may simply be down for a moment, and
        // the socket's own reconnect indicator already covers that. Leave the previous answer alone.
        if (!cancelled) setStatus((prev) => ({ ...prev, checked: true }));
      } finally {
        if (!cancelled) timer = setTimeout(() => void probe(), POLL_MS);
      }
    };

    void probe();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  return status;
}

/** Plain-language explanation for each reason the server can report. */
const REASON_TEXT: Record<string, string> = {
  redis_unavailable:
    'Live rooms are being kept in memory because the server could not reach Redis. Games work normally, but if the server restarts during the event, everyone will need to rejoin.',
};

export function degradationMessage(reason: string | null): string | null {
  if (!reason) return null;
  return (
    REASON_TEXT[reason] ?? 'The server is running in a reduced mode; some features may not persist.'
  );
}
