import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { api, ApiError, type EventGame, type GameId, type Pack } from './api.js';
import { AdminCard, Button, ErrorBanner, Field, inputClass } from './ui.js';
import { useAsync } from './use-async.js';

/**
 * The event wizard (P9).
 *
 * One screen rather than a multi-step flow, because the whole event is small enough to see at once and
 * a wizard that hides the running order until step 3 makes "the games are in the wrong order" — the
 * most common edit — need a back-and-forth.
 *
 * Per-game settings are validated live against the engine's own bounds, which are mirrored here for
 * instant feedback only. The server validates again with the real schema and is the authority: this
 * copy exists so the user sees the problem while typing rather than after a round trip, and the worst
 * case if it drifts is a server 400 shown in the same place.
 */

type FieldSpec = {
  key: string;
  label: string;
  min: number;
  max: number;
  step?: number;
  hint?: string;
};

/** Bounds mirror `packages/game-engine/src/<game>/config.ts`. See the note above. */
const GAME_FIELDS: Record<GameId, FieldSpec[]> = {
  trivia: [
    { key: 'questionCount', label: 'Questions', min: 1, max: 50 },
    { key: 'questionTimerSec', label: 'Seconds per question', min: 5, max: 60 },
    { key: 'pointsBase', label: 'Base points', min: 1, max: 100_000, step: 50 },
  ],
  // Same rules and the same config schema as Trivia; only the question bank differs.
  festive: [
    { key: 'questionCount', label: 'Questions', min: 1, max: 50 },
    { key: 'questionTimerSec', label: 'Seconds per question', min: 5, max: 60 },
    { key: 'pointsBase', label: 'Base points', min: 1, max: 100_000, step: 50 },
  ],
  bluff: [
    { key: 'roundCount', label: 'Rounds', min: 1, max: 10 },
    { key: 'writeTimerSec', label: 'Seconds to write', min: 15, max: 180 },
    { key: 'voteTimerSec', label: 'Seconds to vote', min: 10, max: 120 },
    { key: 'pointsForTruth', label: 'Points for the truth', min: 1, max: 100_000, step: 50 },
  ],
  survey: [
    { key: 'roundCount', label: 'Rounds', min: 1, max: 20 },
    { key: 'faceoffMs', label: 'Face-off time (ms)', min: 3_000, max: 60_000, step: 500 },
    { key: 'guessMs', label: 'Guess time (ms)', min: 10_000, max: 180_000, step: 1_000 },
    { key: 'strikes', label: 'Strikes allowed', min: 1, max: 5 },
  ],
  draw: [
    { key: 'roundCount', label: 'Rounds', min: 1, max: 30 },
    { key: 'drawMs', label: 'Drawing time (ms)', min: 15_000, max: 240_000, step: 1_000 },
    { key: 'wordChoices', label: 'Word choices offered', min: 1, max: 5 },
  ],
  colleague: [
    { key: 'roundCount', label: 'Colleagues shown', min: 1, max: 60 },
    { key: 'revealMs', label: 'Reveal time (ms)', min: 5_000, max: 120_000, step: 500 },
    { key: 'answerMs', label: 'Answer time (ms)', min: 5_000, max: 60_000, step: 500 },
    { key: 'basePoints', label: 'Points for the first fact', min: 100, max: 5_000, step: 50 },
    { key: 'floorPoints', label: 'Points for the last fact', min: 10, max: 1_000, step: 10 },
  ],
};

const GAME_LABELS: Record<GameId, string> = {
  trivia: 'Trivia Blitz',
  bluff: 'Bluff',
  survey: 'Survey Showdown',
  draw: 'Draw & Guess',
  colleague: 'Guess the Colleague',
  festive: 'Christmas & Bible Quiz',
};

const ALL_GAMES = Object.keys(GAME_LABELS) as GameId[];

type Draft = {
  title: string;
  /** `datetime-local` value; converted to an ISO instant on save. */
  when: string;
  games: EventGame[];
};

/** A config value as an input's string, tolerating the unknown shape of a server-supplied config. */
function asInputValue(raw: unknown): string {
  if (typeof raw === 'number' || typeof raw === 'string') return String(raw);
  return '';
}

function defaultWhen(): string {
  const date = new Date(Date.now() + 86_400_000);
  date.setMinutes(0, 0, 0);
  // `datetime-local` wants a local, offset-free string.
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function numberError(spec: FieldSpec, raw: unknown): string | null {
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value)) return 'Enter a number';
  if (!Number.isInteger(value)) return 'Use a whole number';
  if (value < spec.min) return `At least ${String(spec.min)}`;
  if (value > spec.max) return `At most ${String(spec.max)}`;
  return null;
}

export function EventWizardScreen({ eventId }: { eventId?: string }) {
  const isEdit = eventId !== undefined;
  const catalog = useAsync(() => api.gameCatalog(), []);
  const packs = useAsync(() => api.listPacks(), []);
  const existing = useAsync(
    async () => (eventId ? api.getEvent(eventId) : null),
    [eventId ?? 'new'],
  );

  // The draft is seeded once from the loaded event; editing it must not fight the server copy.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [initialisedFor, setInitialisedFor] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const serverEvent = existing.state.status === 'ready' ? existing.state.data : null;
  const seedKey = `${eventId ?? 'new'}:${existing.state.status}`;
  if (
    initialisedFor !== seedKey &&
    (isEdit ? serverEvent !== null : existing.state.status === 'ready')
  ) {
    setInitialisedFor(seedKey);
    setDraft(
      serverEvent
        ? {
            title: serverEvent.title,
            when: toLocalInput(serverEvent.scheduledAt),
            games: serverEvent.games,
          }
        : { title: '', when: defaultWhen(), games: [] },
    );
  }

  const defaults = useMemo(() => {
    const map = new Map<GameId, Record<string, unknown>>();
    if (catalog.state.status === 'ready') {
      for (const entry of catalog.state.data) map.set(entry.gameId, entry.defaultConfig);
    }
    return map;
  }, [catalog.state]);

  const packsByGame = useMemo(() => {
    const map = new Map<string, Pack[]>();
    if (packs.state.status === 'ready') {
      for (const pack of packs.state.data) {
        map.set(pack.gameId, [...(map.get(pack.gameId) ?? []), pack]);
      }
    }
    return map;
  }, [packs.state]);

  if (!draft) {
    return <p className="text-sm text-[var(--text-muted)]">Loading…</p>;
  }

  const titleError = draft.title.trim() === '' ? 'Give the event a title' : null;
  const whenError = draft.when === '' ? 'Pick a date and time' : null;
  const fieldErrors = new Map<string, string>();
  for (const game of draft.games) {
    for (const spec of GAME_FIELDS[game.gameId]) {
      const raw = game.config[spec.key];
      if (raw === undefined) continue;
      const message = numberError(spec, raw);
      if (message) fieldErrors.set(`${game.gameId}.${spec.key}`, message);
    }
    if (
      game.gameId === 'colleague' &&
      Number(game.config.floorPoints ?? 0) >= Number(game.config.basePoints ?? 1)
    ) {
      fieldErrors.set('colleague.floorPoints', 'Must be below the first-fact points');
    }
  }

  const canSave =
    titleError === null && whenError === null && fieldErrors.size === 0 && draft.games.length > 0;

  const update = (next: Partial<Draft>): void => {
    setDraft((current) => (current ? { ...current, ...next } : current));
  };

  const addGame = (gameId: GameId): void => {
    setDraft((current) =>
      current && !current.games.some((g) => g.gameId === gameId)
        ? {
            ...current,
            games: [
              ...current.games,
              { gameId, config: { ...(defaults.get(gameId) ?? {}) }, packId: null },
            ],
          }
        : current,
    );
  };

  const removeGame = (gameId: GameId): void => {
    setDraft((current) =>
      current ? { ...current, games: current.games.filter((g) => g.gameId !== gameId) } : current,
    );
  };

  const moveGame = (index: number, delta: number): void => {
    setDraft((current) => {
      if (!current) return current;
      const target = index + delta;
      if (target < 0 || target >= current.games.length) return current;
      const games = [...current.games];
      const [moved] = games.splice(index, 1);
      if (moved) games.splice(target, 0, moved);
      return { ...current, games };
    });
  };

  const setConfig = (gameId: GameId, key: string, value: number | string): void => {
    setDraft((current) =>
      current
        ? {
            ...current,
            games: current.games.map((game) =>
              game.gameId === gameId ? { ...game, config: { ...game.config, [key]: value } } : game,
            ),
          }
        : current,
    );
  };

  const setPack = (gameId: GameId, packId: string): void => {
    setDraft((current) =>
      current
        ? {
            ...current,
            games: current.games.map((game) =>
              game.gameId === gameId ? { ...game, packId: packId === '' ? null : packId } : game,
            ),
          }
        : current,
    );
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setSaveError(null);
    try {
      // `datetime-local` is a local wall-clock value; `new Date(...)` on it gives the right instant.
      const scheduledAt = new Date(draft.when).toISOString();
      if (isEdit && eventId) {
        await api.patchEvent(eventId, {
          title: draft.title.trim(),
          scheduledAt,
          games: draft.games,
        });
      } else {
        await api.createEvent({ title: draft.title.trim(), scheduledAt, games: draft.games });
      }
      navigate('/admin/events');
    } catch (caught) {
      setSaveError(
        caught instanceof ApiError
          ? caught
          : new ApiError(0, 'UNKNOWN', 'Could not reach the server.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const available = ALL_GAMES.filter((id) => !draft.games.some((g) => g.gameId === id));

  return (
    <div className="max-w-3xl space-y-4">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-bold">{isEdit ? 'Edit event' : 'New event'}</h1>
        <div className="flex gap-2">
          <Button
            onClick={() => {
              navigate('/admin/events');
            }}
          >
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={!canSave || busy}>
            {busy ? 'Saving…' : 'Save event'}
          </Button>
        </div>
      </header>

      {saveError ? (
        <ErrorBanner
          error={saveError}
          onDismiss={() => {
            setSaveError(null);
          }}
        />
      ) : null}

      <AdminCard title="Details">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" htmlFor="title" error={titleError ?? undefined}>
            <input
              id="title"
              className={inputClass}
              value={draft.title}
              onChange={(event) => {
                update({ title: event.target.value });
              }}
              placeholder="Quarterly kickoff"
            />
          </Field>
          <Field label="Date and time" htmlFor="when" error={whenError ?? undefined}>
            <input
              id="when"
              type="datetime-local"
              className={inputClass}
              value={draft.when}
              onChange={(event) => {
                update({ when: event.target.value });
              }}
            />
          </Field>
        </div>
      </AdminCard>

      <AdminCard
        title={`Games (${String(draft.games.length)})`}
        actions={
          available.length > 0 ? (
            <select
              className={`${inputClass} w-auto`}
              value=""
              aria-label="Add a game"
              onChange={(event) => {
                const value = event.target.value;
                if (value) addGame(value as GameId);
              }}
            >
              <option value="">Add a game…</option>
              {available.map((id) => (
                <option key={id} value={id}>
                  {GAME_LABELS[id]}
                </option>
              ))}
            </select>
          ) : null
        }
      >
        {draft.games.length === 0 ? (
          <p className="py-6 text-center text-sm text-[var(--text-muted)]">
            Add at least one game. They play in the order shown.
          </p>
        ) : (
          <ol className="space-y-3">
            {draft.games.map((game, index) => (
              <li
                key={game.gameId}
                className="rounded-[var(--radius-sm)] border border-[var(--border)] p-3"
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold">
                    <span className="mr-2 text-[var(--text-muted)]">{String(index + 1)}.</span>
                    {GAME_LABELS[game.gameId]}
                  </h3>
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        moveGame(index, -1);
                      }}
                      disabled={index === 0}
                      title="Move earlier"
                    >
                      ↑
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        moveGame(index, 1);
                      }}
                      disabled={index === draft.games.length - 1}
                      title="Move later"
                    >
                      ↓
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        removeGame(game.gameId);
                      }}
                      title="Remove"
                    >
                      Remove
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {GAME_FIELDS[game.gameId].map((spec) => (
                    <Field
                      key={spec.key}
                      label={spec.label}
                      htmlFor={`${game.gameId}-${spec.key}`}
                      error={fieldErrors.get(`${game.gameId}.${spec.key}`)}
                    >
                      <input
                        id={`${game.gameId}-${spec.key}`}
                        type="number"
                        min={spec.min}
                        max={spec.max}
                        step={spec.step ?? 1}
                        className={inputClass}
                        value={asInputValue(game.config[spec.key])}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setConfig(game.gameId, spec.key, raw === '' ? '' : Number(raw));
                        }}
                      />
                    </Field>
                  ))}
                </div>

                <div className="mt-3">
                  <Field
                    label="Content pack"
                    hint={
                      game.gameId === 'colleague'
                        ? 'This game uses colleagues submitted by players, so there is no pack to choose.'
                        : 'Optional. Without a pack the host picks content at start time.'
                    }
                  >
                    <select
                      className={inputClass}
                      aria-label={`Content pack for ${GAME_LABELS[game.gameId]}`}
                      value={game.packId ?? ''}
                      disabled={game.gameId === 'colleague'}
                      onChange={(event) => {
                        setPack(game.gameId, event.target.value);
                      }}
                    >
                      <option value="">No pack</option>
                      {(packsByGame.get(game.gameId) ?? []).map((pack) => (
                        <option key={pack.id} value={pack.id}>
                          {pack.name} ({String(pack.itemCount)} items)
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </li>
            ))}
          </ol>
        )}
      </AdminCard>
    </div>
  );
}

/** An ISO instant as a `datetime-local` value in the browser's zone. */
function toLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
