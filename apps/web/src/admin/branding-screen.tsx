import { TENANT_DEFAULT_COLORS, bestForeground, contrastRatio } from '@party/ui';
import { useEffect, useMemo, useState } from 'react';

import { api, ApiError, type Branding } from './api.js';
import { AdminCard, Button, ErrorBanner, Field, inputClass } from './ui.js';
import { useAsync } from './use-async.js';

/**
 * Branding settings (P9).
 *
 * The colour pickers come with a contrast checker because the requirement is accessibility, not
 * decoration: a client who picks white text on a pale yellow accent has made their own event illegible
 * for low-vision players, and would not discover it until the room was full. The checker measures the
 * pairs that actually occur in the player UI — text on background, and accent-on-colour for the
 * contrast text used on accent surfaces — and states the ratio and the AA threshold.
 */

const DEFAULT_PRIMARY = TENANT_DEFAULT_COLORS.primary;
const DEFAULT_ACCENT = TENANT_DEFAULT_COLORS.accent;
const DEFAULT_BACKGROUND = TENANT_DEFAULT_COLORS.background;

function ContrastRow({
  label,
  foreground,
  background,
  large,
}: {
  label: string;
  foreground: string;
  background: string;
  large?: boolean;
}) {
  const ratio = contrastRatio(foreground, background);
  // AA is 4.5:1 for body text and 3:1 for large text; AAA is 7:1.
  const threshold = large ? 3 : 4.5;
  const passesAA = ratio >= threshold;
  const passesAAA = ratio >= 7;
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-2 text-sm last:border-0">
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="inline-flex h-7 w-14 items-center justify-center rounded-[var(--radius-sm)] text-xs font-bold"
          style={{ backgroundColor: background, color: foreground }}
        >
          Aa
        </span>
        <span>{label}</span>
      </div>
      <div className="text-right">
        <span className="tabular-nums font-semibold">{`${String(ratio)}:1`}</span>{' '}
        <span
          className={`ml-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
            passesAA
              ? 'bg-[var(--success-soft)] text-[var(--success)]'
              : 'bg-[var(--danger-soft)] text-[var(--danger)]'
          }`}
        >
          {passesAA ? (passesAAA ? 'AAA' : 'AA') : 'Fails AA'}
        </span>
      </div>
    </div>
  );
}

export function BrandingScreen() {
  const loaded = useAsync(() => api.getBranding(), []);
  const [draft, setDraft] = useState<Branding | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loaded.state.status === 'ready' && draft === null) setDraft(loaded.state.data);
  }, [loaded.state, draft]);

  const textOnBackground = useMemo(
    () => bestForeground(draft?.backgroundColor ?? DEFAULT_BACKGROUND),
    [draft?.backgroundColor],
  );

  if (!draft) {
    return <p className="text-sm text-[var(--text-muted)]">Loading…</p>;
  }

  const set = (patch: Partial<Branding>): void => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await api.putBranding(draft);
      setDraft(saved);
      setNotice('Branding saved. New rooms will use it.');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, 'UNKNOWN', 'Could not save'));
    } finally {
      setBusy(false);
    }
  };

  const primary = draft.primaryColor ?? DEFAULT_PRIMARY;
  const accent = draft.accentColor ?? DEFAULT_ACCENT;
  const background = draft.backgroundColor ?? DEFAULT_BACKGROUND;

  return (
    <div className="max-w-3xl space-y-4">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Branding</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Colours and logo for your players&rsquo; screens. Check the contrast panel before
            saving.
          </p>
        </div>
        <Button variant="primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </header>

      {error ? (
        <ErrorBanner
          error={error}
          onDismiss={() => {
            setError(null);
          }}
        />
      ) : null}
      {notice ? (
        <p
          role="status"
          className="rounded-[var(--radius-sm)] bg-[var(--surface-sunken)] px-3 py-2 text-sm"
        >
          {notice}
        </p>
      ) : null}

      <AdminCard title="Colours">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Primary" htmlFor="primary">
            <div className="flex gap-2">
              <input
                id="primary"
                type="color"
                className="h-10 w-12 cursor-pointer rounded border border-[var(--border)]"
                value={primary}
                onChange={(event) => {
                  set({ primaryColor: event.target.value });
                }}
              />
              <input
                aria-label="Primary hex"
                className={`${inputClass} font-mono`}
                value={draft.primaryColor ?? ''}
                placeholder={DEFAULT_PRIMARY}
                onChange={(event) => {
                  set({ primaryColor: event.target.value || null });
                }}
              />
            </div>
          </Field>

          <Field label="Accent" htmlFor="accent">
            <div className="flex gap-2">
              <input
                id="accent"
                type="color"
                className="h-10 w-12 cursor-pointer rounded border border-[var(--border)]"
                value={accent}
                onChange={(event) => {
                  set({ accentColor: event.target.value });
                }}
              />
              <input
                aria-label="Accent hex"
                className={`${inputClass} font-mono`}
                value={draft.accentColor ?? ''}
                placeholder={DEFAULT_ACCENT}
                onChange={(event) => {
                  set({ accentColor: event.target.value || null });
                }}
              />
            </div>
          </Field>

          <Field label="Background" htmlFor="background">
            <div className="flex gap-2">
              <input
                id="background"
                type="color"
                className="h-10 w-12 cursor-pointer rounded border border-[var(--border)]"
                value={background}
                onChange={(event) => {
                  set({ backgroundColor: event.target.value });
                }}
              />
              <input
                aria-label="Background hex"
                className={`${inputClass} font-mono`}
                value={draft.backgroundColor ?? ''}
                placeholder={DEFAULT_BACKGROUND}
                onChange={(event) => {
                  set({ backgroundColor: event.target.value || null });
                }}
              />
            </div>
          </Field>
        </div>

        <div className="mt-4">
          <Field
            label="Logo URL"
            htmlFor="logo"
            hint="Optional. An https URL; uploaded images are not stored."
          >
            <input
              id="logo"
              className={inputClass}
              value={draft.logoUrl ?? ''}
              placeholder="https://example.com/logo.png"
              onChange={(event) => {
                set({ logoUrl: event.target.value || null });
              }}
            />
          </Field>
        </div>
      </AdminCard>

      <AdminCard title="Contrast (WCAG 2.1)">
        <div>
          <ContrastRow
            label="Body text on background"
            foreground={textOnBackground}
            background={background}
          />
          <ContrastRow
            label="Primary button text"
            foreground={bestForeground(primary)}
            background={primary}
          />
          <ContrastRow
            label="Accent button text"
            foreground={bestForeground(accent)}
            background={accent}
          />
          <ContrastRow
            label="Large headings on background"
            foreground={textOnBackground}
            background={background}
            large
          />
        </div>
        <p className="mt-3 text-xs text-[var(--text-muted)]">
          AA needs 4.5:1 for body text and 3:1 for large text. The buttons pick black or white text
          automatically to get the best result, so a failure here means the colour itself is the
          problem.
        </p>
      </AdminCard>

      <AdminCard title="Preview">
        <div
          className="space-y-3 rounded-[var(--radius-md)] p-6"
          style={{ backgroundColor: background, color: textOnBackground }}
        >
          <p className="text-2xl font-black" style={{ color: textOnBackground }}>
            Quarterly kickoff
          </p>
          <p className="text-sm opacity-80">Join with the code on the big screen.</p>
          <div className="flex gap-2">
            <span
              className="rounded-[var(--radius-sm)] px-3 py-1.5 text-sm font-bold"
              style={{ backgroundColor: primary, color: bestForeground(primary) }}
            >
              Primary action
            </span>
            <span
              className="rounded-[var(--radius-sm)] px-3 py-1.5 text-sm font-bold"
              style={{ backgroundColor: accent, color: bestForeground(accent) }}
            >
              Accent
            </span>
          </div>
        </div>
      </AdminCard>
    </div>
  );
}
