import { Badge, Button, Card, EmptyState } from '@party/ui';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';

import { resolveApiBase } from '../net/socket-service';

/**
 * Colleague submissions — host review panel (P8).
 *
 * The host is the one person who can see everyone's facts before the game, so this is where the
 * privacy promises are kept:
 *
 *  - photos are fetched with the host's session token and rendered only here, never embedded in a
 *    public page;
 *  - approving is an explicit per-person action, because a fact that was meant as a joke to the
 *    organiser should not silently become a question;
 *  - the link is shown once and can be copied, since it is the only thing colleagues need.
 */

type Submission = {
  id: string;
  name: string;
  facts: string[];
  status: 'pending' | 'approved';
  hasPhoto: boolean;
  photoUrl: string | null;
  createdAt: number;
};

type Props = {
  roomCode: string;
  sessionToken: string;
};

function timeAgo(ms: number): string {
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  return `${String(Math.round(hours / 24))} d ago`;
}

/**
 * Fetches a colleague's photo with the host's session attached.
 *
 * A bare <img src> cannot send the x-session-token header the endpoint requires, and putting the
 * token in the URL would leak it into history and referrers. So the blob is fetched with headers and
 * handed to the <img> as an object URL, revoked when it unmounts.
 */
function HostPhoto({ url, alt }: { url: string; alt: string }) {
  const { sessionToken, roomCode } = useHostCredentials();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    // AbortController rather than a `cancelled` flag: the fetch is genuinely cancelled on unmount,
    // and the object URL is owned by state so exactly one cleanup revokes it.
    const controller = new AbortController();
    let created: string | null = null;

    void (async () => {
      try {
        const res = await fetch(resolveApiBase() + url, {
          headers: { 'x-session-token': sessionToken, 'x-room-code': roomCode },
          signal: controller.signal,
        });
        if (!res.ok) return;
        const blob = await res.blob();
        created = URL.createObjectURL(blob);
        setSrc(created);
      } catch {
        // A missing or aborted photo is not worth an error banner: the submission text is the point.
      }
    })();

    return () => {
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [roomCode, sessionToken, url]);

  if (!src) {
    return (
      <div className="h-16 w-16 animate-pulse rounded-md bg-surface-raised" aria-hidden="true" />
    );
  }
  return (
    <img src={src} alt={alt} className="h-16 w-16 rounded-md border border-border object-cover" />
  );
}

/** Tiny context shim so the photo component does not need the credentials threaded through props. */
const HostCredentials = createContext<{ roomCode: string; sessionToken: string } | null>(null);

function useHostCredentials(): { roomCode: string; sessionToken: string } {
  const value = useContext(HostCredentials);
  if (!value) throw new Error('HostCredentials provider is missing.');
  return value;
}

export function ColleagueSubmissions({ roomCode, sessionToken }: Props) {
  return (
    <HostCredentials.Provider value={{ roomCode, sessionToken }}>
      <ColleagueSubmissionsInner roomCode={roomCode} sessionToken={sessionToken} />
    </HostCredentials.Provider>
  );
}

function ColleagueSubmissionsInner({ roomCode, sessionToken }: Props) {
  const [items, setItems] = useState<Submission[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${resolveApiBase()}/api/rooms/${roomCode}/colleague/submissions`, {
        headers: { 'x-session-token': sessionToken },
      });
      if (!res.ok) {
        setError('Could not load submissions.');
        return;
      }
      const body = (await res.json()) as { submissions?: Submission[] };
      setItems(body.submissions ?? []);
      setError(null);
    } catch {
      setError('Could not reach the server.');
    }
  }, [roomCode, sessionToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const mintLink = useCallback(async () => {
    try {
      const res = await fetch(`${resolveApiBase()}/api/rooms/${roomCode}/colleague/link`, {
        method: 'POST',
        headers: { 'x-session-token': sessionToken },
      });
      if (!res.ok) {
        setError('Could not create the submission link.');
        return;
      }
      const body = (await res.json()) as { path?: string; token?: string };
      const url = `${window.location.origin}${body.path ?? `/submit/${body.token ?? ''}`}`;
      setLink(url);
      // Copy on creation: the common case is "make a link, paste it in the group chat".
      // Optional in practice: insecure origins do not expose the clipboard API.
      await navigator.clipboard.writeText(url).catch(() => undefined);
    } catch {
      setError('Could not create the submission link.');
    }
  }, [roomCode, sessionToken]);

  const act = useCallback(
    async (id: string, action: 'approve' | 'remove') => {
      setBusyId(id);
      try {
        const res = await fetch(
          `${resolveApiBase()}/api/rooms/${roomCode}/colleague/submissions/${id}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-session-token': sessionToken },
            body: JSON.stringify({ action }),
          },
        );
        if (res.ok) await load();
        else setError('That did not work. Try again.');
      } finally {
        setBusyId(null);
      }
    },
    [load, roomCode, sessionToken],
  );

  const pending = items?.filter((i) => i.status === 'pending').length ?? 0;

  return (
    <Card padding="md" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-h2 font-bold">Colleague submissions</h2>
          <p className="text-label text-text-muted">
            {items === null
              ? 'Loading…'
              : pending > 0
                ? `${String(pending)} waiting for your review.`
                : 'Everyone is approved and ready to play.'}
          </p>
        </div>
        <Button variant="secondary" onClick={() => void mintLink()}>
          {link ? 'New link' : 'Create submission link'}
        </Button>
      </div>

      {link ? (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-raised p-3">
          <p className="text-label font-semibold">Share this link with colleagues</p>
          <code className="break-all text-body">{link}</code>
          <p className="text-label text-text-muted">
            Anyone with the link can submit facts for this event. Create a new one if it leaks; the
            old link stops working.
          </p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-body font-semibold text-danger">
          {error}
        </p>
      ) : null}

      {items !== null && items.length === 0 ? (
        <EmptyState
          title="No submissions yet"
          description="Create a link and share it with the people who will be in the game."
        />
      ) : null}

      <ul className="flex flex-col gap-3">
        {(items ?? []).map((item) => (
          <li key={item.id}>
            <Card padding="sm" className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <span className="text-body font-semibold">{item.name}</span>
                    <Badge tone={item.status === 'approved' ? 'accent' : 'neutral'}>
                      {item.status === 'approved' ? 'Approved' : 'Pending'}
                    </Badge>
                    {item.hasPhoto ? <Badge tone="neutral">Photo</Badge> : null}
                  </div>
                  <span className="text-label text-text-muted">{timeAgo(item.createdAt)}</span>
                </div>
                {item.photoUrl ? (
                  <HostPhoto url={item.photoUrl} alt={`Photo of ${item.name}`} />
                ) : null}
              </div>

              <ul className="flex flex-col gap-1">
                {item.facts.map((fact, index) => (
                  <li key={`${item.id}-${String(index)}`} className="text-body">
                    “{fact}”
                  </li>
                ))}
              </ul>

              <div className="flex gap-2">
                {item.status === 'pending' ? (
                  <Button
                    onClick={() => void act(item.id, 'approve')}
                    disabled={busyId === item.id}
                  >
                    Approve
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  onClick={() => void act(item.id, 'remove')}
                  disabled={busyId === item.id}
                >
                  Remove
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </Card>
  );
}
