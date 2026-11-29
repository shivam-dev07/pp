import { Badge, Button, Card, Input } from '@party/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';

import { resolveApiBase } from '../net/socket-service';

/**
 * Colleague submission (P8).
 *
 * The one page every colleague sees, so it is designed for the worst case: a phone, one hand, someone
 * typing about themselves while a meeting waits. Two rules shaped everything here.
 *
 * 1. **Nothing is uploaded until consent is given.** The file input is disabled until the consent box
 *    is ticked, so a photo cannot be attached and then "hidden" — there is no path where the bytes
 *    leave the phone without permission. Unticking removes the preview and the file.
 * 2. **The photo is shrunk in the browser.** A phone photo is 3-8 MB; the server keeps 1024 px. Doing
 *    the downscale here means the upload is a few hundred KB on conference wifi, and it means the
 *    server's limits are a backstop rather than the everyday path.
 */

const MAX_FACTS = 3;
const FACT_MAX = 100;
const TARGET_EDGE = 1600;

type Props = { tokenFromRoute?: string };

/** Downscales and re-encodes in the browser, then hands back base64 (no data-URL prefix). */
async function preparePhoto(file: File): Promise<{ base64: string; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, TARGET_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot resize images.');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return { base64, preview: dataUrl };
}

type Status =
  { kind: 'idle' } | { kind: 'sending' } | { kind: 'done' } | { kind: 'error'; message: string };

export function SubmitPage({ tokenFromRoute }: Props) {
  const params = useParams<{ token?: string }>();
  const token = tokenFromRoute ?? params.token ?? '';

  const [name, setName] = useState('');
  const [facts, setFacts] = useState<string[]>(['']);
  const [consent, setConsent] = useState(false);
  const [photo, setPhoto] = useState<{ base64: string; preview: string } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [linkOk, setLinkOk] = useState<boolean | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Check the link before someone types three facts into a form that will only tell them at the end
  // that it expired.
  useEffect(() => {
    // Aborted on unmount so a late response cannot set state on a gone component.
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`${resolveApiBase()}/api/submit/${encodeURIComponent(token)}`, {
          signal: controller.signal,
        });
        setLinkOk(res.ok);
        if (res.ok) {
          const body = (await res.json()) as { expiresAt?: number };
          setExpiresAt(body.expiresAt ?? null);
        }
      } catch {
        if (!controller.signal.aborted) setLinkOk(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [token]);

  const onPick = useCallback(async (file: File | undefined) => {
    if (!file) {
      setPhoto(null);
      return;
    }
    setPhotoBusy(true);
    try {
      setPhoto(await preparePhoto(file));
    } catch {
      setPhoto(null);
      setStatus({ kind: 'error', message: 'That photo could not be read. Try another one.' });
    } finally {
      setPhotoBusy(false);
    }
  }, []);

  // Unticking consent removes the photo rather than leaving it attached and invisible.
  useEffect(() => {
    if (!consent) {
      setPhoto(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }, [consent]);

  const submit = useCallback(async () => {
    setStatus({ kind: 'sending' });
    try {
      const res = await fetch(`${resolveApiBase()}/api/submit/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          facts: facts.map((f) => f.trim()).filter((f) => f.length > 0),
          photoConsent: consent,
          ...(consent && photo ? { photoBase64: photo.base64 } : {}),
        }),
      });
      const body = (await res.json()) as { ok?: boolean; message?: string };
      if (!res.ok || body.ok !== true) {
        setStatus({
          kind: 'error',
          message: body.message ?? 'Something went wrong. Please try again.',
        });
        return;
      }
      setStatus({ kind: 'done' });
    } catch {
      setStatus({ kind: 'error', message: 'Could not reach the server. Check your connection.' });
    }
  }, [consent, facts, name, photo, token]);

  if (linkOk === false) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 p-6">
        <h1 className="text-h1 font-bold">This link is not available</h1>
        <p className="text-body text-text-muted">
          The link may have expired, or it was copied incompletely. Ask the organiser for a fresh
          one.
        </p>
      </main>
    );
  }

  if (status.kind === 'done') {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 p-6">
        <h1 className="text-h1 font-bold">Thank you</h1>
        <p className="text-body text-text-muted">
          Your fun facts are with the organiser. They can add them to the next game.
        </p>
        <p className="text-body text-text-muted">
          You can close this tab, or use the link again later if you think of a better fact.
        </p>
      </main>
    );
  }

  const canSubmit =
    status.kind !== 'sending' &&
    name.trim().length > 0 &&
    facts.some((f) => f.trim().length > 0) &&
    !photoBusy;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col gap-5 p-5">
      <header className="flex flex-col gap-2">
        <h1 className="text-h1 font-bold">Guess the Colleague</h1>
        <p className="text-body text-text-muted">
          Share a fun fact or two about yourself. Everyone will try to guess who it belongs to.
        </p>
        {expiresAt !== null ? (
          <Badge tone="neutral">Open until {new Date(expiresAt).toLocaleDateString()}</Badge>
        ) : null}
      </header>

      <Card className="flex flex-col gap-4 p-4">
        <Input
          label="Your first name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          autoComplete="given-name"
          maxLength={40}
          required
          hint="This is what appears on the name buttons."
        />

        <fieldset className="flex flex-col gap-3">
          <legend className="text-label font-semibold">Your fun facts</legend>
          {facts.map((fact, index) => (
            <div key={`fact-${String(index)}`} className="flex items-end gap-2">
              <Input
                label={`Fact ${String(index + 1)}`}
                value={fact}
                onChange={(event) => {
                  const next = [...facts];
                  next[index] = event.target.value;
                  setFacts(next);
                }}
                maxLength={FACT_MAX}
                wrapperClassName="flex-1"
              />
              {facts.length > 1 ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setFacts(facts.filter((_, i) => i !== index));
                  }}
                  aria-label={`Remove fact ${String(index + 1)}`}
                >
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
          {facts.length < MAX_FACTS ? (
            <Button
              variant="secondary"
              onClick={() => {
                setFacts([...facts, '']);
              }}
            >
              Add another fact
            </Button>
          ) : null}
          <p className="text-label text-text-muted">
            Interesting beats impressive. Two facts is plenty.
          </p>
        </fieldset>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex items-start gap-3">
          <input
            id="photo-consent"
            type="checkbox"
            checked={consent}
            onChange={(event) => {
              setConsent(event.target.checked);
            }}
            className="mt-1 h-5 w-5"
          />
          <label htmlFor="photo-consent" className="text-body">
            Add a photo of me to the game (optional)
          </label>
        </div>
        <p className="text-label text-text-muted">
          Only the organiser and players in this game will see it. Without your permission no photo
          is uploaded at all. Location and other hidden data are removed.
        </p>

        {consent ? (
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png"
              capture="user"
              disabled={!consent}
              onChange={(event) => {
                void onPick(event.target.files?.[0]);
              }}
              aria-label="Choose a photo"
              className="text-body"
            />
            {photoBusy ? <p className="text-label text-text-muted">Preparing your photo…</p> : null}
            {photo ? (
              <img
                src={photo.preview}
                alt="Your photo, as it will appear"
                className="max-h-48 w-full rounded-lg border border-border object-cover"
              />
            ) : null}
          </>
        ) : null}
      </Card>

      {status.kind === 'error' ? (
        <p role="alert" className="text-body font-semibold text-danger">
          {status.message}
        </p>
      ) : null}

      <Button
        size="lg"
        onClick={() => {
          void submit();
        }}
        disabled={!canSubmit}
      >
        {status.kind === 'sending' ? 'Sending…' : 'Send my facts'}
      </Button>
    </main>
  );
}
