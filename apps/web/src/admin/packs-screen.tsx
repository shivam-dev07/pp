import { useMemo, useRef, useState } from 'react';

import { api, ApiError, downloadText, type Pack, type PackDetail } from './api.js';
import {
  AdminCard,
  Button,
  DataTable,
  ErrorBanner,
  Field,
  formatWhen,
  inputClass,
  type Column,
} from './ui.js';
import { useAsync } from './use-async.js';

/**
 * The content pack editor (P9).
 *
 * Two levels, as the phase asks: a list of packs, and an editor per pack. The editor edits items as
 * JSON text and validates through the server on save — the server owns per-game validation, so a second
 * implementation here would be a second thing to keep in sync, and the one that matters (the schema the
 * game enforces) is already there. The errors that come back carry an item index, which is what makes
 * them useful: the editor highlights the offending row rather than saying "something is wrong".
 *
 * Bulk import is CSV paste or file. Paste is the important one: it is how someone hands over a
 * spreadsheet.
 */

const GAME_LABELS: Record<string, string> = {
  trivia: 'Trivia Blitz',
  bluff: 'Bluff',
  survey: 'Survey Showdown',
  draw: 'Draw & Guess',
};

export function PacksScreen() {
  const [gameFilter, setGameFilter] = useState('');
  const packs = useAsync(() => api.listPacks(gameFilter || undefined), [gameFilter]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const columns: Column<Pack>[] = [
    {
      key: 'name',
      header: 'Pack',
      render: (row) => (
        <button
          type="button"
          className="font-medium hover:underline"
          onClick={() => {
            setSelectedId(row.id);
          }}
        >
          {row.name}
        </button>
      ),
    },
    { key: 'game', header: 'Game', render: (row) => GAME_LABELS[row.gameId] ?? row.gameId },
    { key: 'items', header: 'Items', numeric: true, render: (row) => String(row.itemCount) },
    {
      key: 'source',
      header: 'Source',
      render: (row) => (
        <span className="text-xs text-[var(--text-muted)]">
          {row.source === 'seed' ? 'built in' : 'custom'}
        </span>
      ),
    },
    { key: 'updated', header: 'Updated', render: (row) => formatWhen(row.updatedAt) },
  ];

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Content</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Questions, prompts and words the games deal from. Import from a spreadsheet or edit
            directly.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className={`${inputClass} w-auto`}
            aria-label="Filter by game"
            value={gameFilter}
            onChange={(event) => {
              setGameFilter(event.target.value);
            }}
          >
            <option value="">All games</option>
            {Object.entries(GAME_LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <Button
            variant="primary"
            onClick={() => {
              setCreating(true);
            }}
          >
            New pack
          </Button>
        </div>
      </header>

      {packs.state.status === 'error' ? (
        <ErrorBanner error={packs.state.error} onDismiss={packs.reload} />
      ) : null}

      {creating ? (
        <NewPackForm
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(pack) => {
            setCreating(false);
            packs.reload();
            setSelectedId(pack.id);
          }}
        />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <AdminCard title="Packs">
          {packs.state.status === 'ready' ? (
            <DataTable
              caption="Content packs"
              columns={columns}
              rows={packs.state.data}
              rowKey={(row) => row.id}
              empty="No packs yet."
            />
          ) : (
            <p className="py-8 text-center text-sm text-[var(--text-muted)]">Loading…</p>
          )}
        </AdminCard>

        {selectedId ? (
          <PackEditor
            packId={selectedId}
            onChanged={packs.reload}
            onDeleted={() => {
              setSelectedId(null);
              packs.reload();
            }}
          />
        ) : (
          <AdminCard title="Editor">
            <p className="py-8 text-center text-sm text-[var(--text-muted)]">
              Choose a pack to edit, or create one.
            </p>
          </AdminCard>
        )}
      </div>
    </div>
  );
}

function NewPackForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (pack: Pack) => void;
}) {
  const [name, setName] = useState('');
  const [gameId, setGameId] = useState('trivia');
  const [items, setItems] = useState('[]');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const parsed: unknown = JSON.parse(items);
      if (!Array.isArray(parsed))
        throw new ApiError(0, 'INVALID_ITEMS', 'Items must be a JSON array');
      const pack = await api.createPack({ gameId, name: name.trim(), items: parsed });
      onCreated(pack);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught
          : new ApiError(
              0,
              'INVALID_ITEMS',
              caught instanceof SyntaxError
                ? 'That is not valid JSON'
                : 'Could not create the pack',
            ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminCard title="New pack">
      <div className="space-y-3">
        {error ? <ErrorBanner error={error} /> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="pack-name">
            <input
              id="pack-name"
              className={inputClass}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
          <Field label="Game" htmlFor="pack-game">
            <select
              id="pack-game"
              className={inputClass}
              value={gameId}
              onChange={(event) => {
                setGameId(event.target.value);
              }}
            >
              {Object.entries(GAME_LABELS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field
          label="Items (JSON array)"
          hint="Create the pack with one item, then import the rest by CSV."
        >
          <textarea
            className={`${inputClass} h-32 font-mono text-xs`}
            value={items}
            onChange={(event) => {
              setItems(event.target.value);
            }}
          />
        </Field>
        <div className="flex gap-2">
          <Button
            variant="primary"
            onClick={() => void create()}
            disabled={busy || name.trim() === ''}
          >
            Create
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </AdminCard>
  );
}

function PackEditor({
  packId,
  onChanged,
  onDeleted,
}: {
  packId: string;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const detail = useAsync(() => api.getPack(packId), [packId]);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [csvText, setCsvText] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);

  const loaded: PackDetail | null = detail.state.status === 'ready' ? detail.state.data : null;
  const text =
    draft ??
    (loaded
      ? JSON.stringify(
          loaded.items.map((row) => row.item),
          null,
          2,
        )
      : '');

  /** Which item indices the server complained about, so the editor can say where to look. */
  const badIndices = useMemo(
    () =>
      new Set(
        (error?.details ?? []).map((d) => d.index).filter((i): i is number => i !== undefined),
      ),
    [error],
  );

  const save = async (): Promise<void> => {
    if (!loaded) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsed: unknown = JSON.parse(text);
      if (!Array.isArray(parsed))
        throw new ApiError(0, 'INVALID_ITEMS', 'Items must be a JSON array');
      const count = await api.replacePackItems(packId, parsed);
      setNotice(`Saved ${String(count)} items.`);
      setDraft(null);
      detail.reload();
      onChanged();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught
          : new ApiError(
              0,
              'INVALID_ITEMS',
              caught instanceof SyntaxError ? 'That is not valid JSON' : 'Could not save',
            ),
      );
    } finally {
      setBusy(false);
    }
  };

  const importCsv = async (): Promise<void> => {
    if (!loaded) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const count = await api.importPackCsv(packId, csvText, loaded.pack.name);
      setNotice(`Imported ${String(count)} items.`);
      setCsvText('');
      setDraft(null);
      detail.reload();
      onChanged();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, 'UNKNOWN', 'Import failed'));
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async (): Promise<void> => {
    if (!loaded) return;
    try {
      const csv = await api.exportPackCsv(packId);
      downloadText(`${loaded.pack.slug}.csv`, csv);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, 'UNKNOWN', 'Export failed'));
    }
  };

  if (!loaded) {
    return (
      <AdminCard title="Editor">
        <p className="py-8 text-center text-sm text-[var(--text-muted)]">
          {detail.state.status === 'error' ? detail.state.error.message : 'Loading…'}
        </p>
      </AdminCard>
    );
  }

  return (
    <AdminCard
      title={loaded.pack.name}
      actions={
        <>
          <Button onClick={() => void exportCsv()}>Export CSV</Button>
          {loaded.pack.source === 'custom' ? (
            <Button
              variant="danger"
              onClick={() => {
                if (window.confirm(`Delete "${loaded.pack.name}"? This cannot be undone.`)) {
                  void api.removePack(packId).then(onDeleted, (caught: unknown) => {
                    setError(
                      caught instanceof ApiError
                        ? caught
                        : new ApiError(0, 'UNKNOWN', 'Delete failed'),
                    );
                  });
                }
              }}
            >
              Delete
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-4">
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
        {badIndices.size > 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            Problem items: {[...badIndices].map((i) => `#${String(i + 1)}`).join(', ')}
          </p>
        ) : null}

        <Field
          label={`Items (${String(loaded.pack.itemCount)})`}
          hint="Edit the JSON and save. Validation runs on the server against this game's rules."
        >
          <textarea
            className={`${inputClass} h-72 font-mono text-xs`}
            value={text}
            spellCheck={false}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
          />
        </Field>
        <Button variant="primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save items'}
        </Button>

        <details className="rounded-[var(--radius-sm)] border border-[var(--border)] p-3">
          <summary className="cursor-pointer text-sm font-semibold">Bulk import (CSV)</summary>
          <div className="mt-3 space-y-3">
            <p className="text-xs text-[var(--text-muted)]">
              Paste a spreadsheet or choose a file. The first row must be the column headers; export
              an existing pack to see the right ones. Importing replaces every item.
            </p>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,text/csv"
              className="text-sm"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                void file.text().then((content) => {
                  setCsvText(content);
                });
              }}
            />
            <textarea
              className={`${inputClass} h-32 font-mono text-xs`}
              placeholder={
                'id,category,text,options,correctIndex\nq1,General,Two plus two?,"One | Two | Three | Four",3'
              }
              value={csvText}
              onChange={(event) => {
                setCsvText(event.target.value);
              }}
            />
            <Button
              variant="primary"
              onClick={() => void importCsv()}
              disabled={busy || csvText.trim() === ''}
            >
              Import and replace
            </Button>
          </div>
        </details>
      </div>
    </AdminCard>
  );
}
