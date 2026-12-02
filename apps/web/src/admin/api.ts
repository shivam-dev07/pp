/**
 * The admin API client (P9).
 *
 * Types here mirror `apps/server/src/admin/schemas.ts`, which is where the generated OpenAPI document
 * comes from. They are written by hand rather than generated because generating them would add a build
 * step to every web build for one screen; if they drift, the server's `.strict()` validation turns the
 * mistake into a loud 400 rather than a silent no-op.
 *
 * The client owns three things a screen should not have to think about:
 *  - the access token, refreshed once on a 401 and the request replayed;
 *  - turning an error response into a typed `ApiError` with field details;
 *  - never sending a tenant id, because the server takes it from the token.
 */

export type ApiErrorDetail = { path: string; message: string; index?: number };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ApiErrorDetail[];

  constructor(status: number, code: string, message: string, details: ApiErrorDetail[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** True when the caller should send the user back to the login screen. */
  get isAuth(): boolean {
    return this.status === 401;
  }
}

export type AdminUser = {
  id: string;
  email: string;
  displayName: string;
  role: 'owner' | 'facilitator';
  tenant: { id: string; slug: string; name: string };
};

export type LoginResponse = { ok: true; user: AdminUser; accessToken: string };

export type Branding = {
  logoUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  allowEmbedding: boolean;
};

export type EventStatus = 'draft' | 'scheduled' | 'live' | 'completed' | 'archived';
export type GameId = 'trivia' | 'bluff' | 'survey' | 'draw' | 'colleague' | 'festive';

export type EventGame = {
  gameId: GameId;
  config: Record<string, unknown>;
  packId: string | null;
};

export type AdminEvent = {
  id: string;
  slug: string;
  title: string;
  scheduledAt: string;
  status: EventStatus;
  games: EventGame[];
  createdAt: string;
  updatedAt: string;
};

export type Pack = {
  id: string;
  gameId: string;
  slug: string;
  name: string;
  source: 'seed' | 'custom';
  description: string | null;
  itemCount: number;
  updatedAt: string;
};

export type PackDetail = {
  pack: Pack;
  items: { id: string; position: number; item: Record<string, unknown> }[];
};

export type Session = {
  id: string;
  eventId: string | null;
  roomCode: string;
  gameId: string;
  sequence: number;
  startedAt: string;
  finishedAt: string | null;
  playerCount: number;
};

export type ResultRow = {
  playerId: string;
  displayName: string;
  team: string | null;
  score: number;
  rank: number;
};

export type ParticipationStat = {
  gameId: string;
  sessions: number;
  players: number;
  averagePlayers: number;
  totalScore: number;
  bestScore: number;
};

export type LeaderboardRow = {
  displayName: string;
  wins: number;
  games: number;
  totalScore: number;
};

/**
 * Where the API lives.
 *
 * A Vite dev server serves the web app on 5173 and the API on 4000, so the default is an absolute
 * URL in development and empty (same origin) in a production build where the server serves the SPA.
 */
const API_BASE =
  import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:4000' : '');

const TOKEN_KEY = 'pp.admin.token';

export function readToken(): string | null {
  try {
    return globalThis.localStorage.getItem(TOKEN_KEY);
  } catch {
    // A browser with storage disabled still works, it just cannot stay signed in.
    return null;
  }
}

export function writeToken(token: string | null): void {
  try {
    if (token === null) globalThis.localStorage.removeItem(TOKEN_KEY);
    else globalThis.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Ignored on purpose; see readToken.
  }
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  /** Skip the auth header (login, refresh, forgot). */
  anonymous?: boolean;
  /** Do not attempt a refresh-and-retry on 401. */
  noRetry?: boolean;
  /** Return the raw text instead of parsed JSON (CSV downloads). */
  asText?: boolean;
};

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (!opts.anonymous) {
    const token = readToken();
    if (token) headers.authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    // The refresh cookie is httpOnly and scoped to /api/auth; without credentials it is never sent.
    credentials: 'include',
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });

  // A 401 on an authenticated call usually means the 15-minute access token expired. Refresh once,
  // then replay. A second 401 is a real sign-out, not a loop to be avoided.
  if (response.status === 401 && !opts.anonymous && !opts.noRetry) {
    const refreshed = await tryRefresh();
    if (refreshed) return request<T>(path, { ...opts, noRetry: true });
  }

  // A 204 has no body; the callers that use it declare null and never read the value.

  if (response.status === 204) return null as T;

  if (opts.asText) {
    if (!response.ok) throw await toError(response);
    return (await response.text()) as T;
  }

  const text = await response.text();
  const body: unknown = text === '' ? null : safeJson(text);

  if (!response.ok) throw await toError(response, body);
  return body as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function toError(response: Response, body?: unknown): Promise<ApiError> {
  const parsed = body ?? safeJson(await response.text().catch(() => ''));
  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    const error = (
      parsed as { error: { code?: string; message?: string; details?: ApiErrorDetail[] } }
    ).error;
    return new ApiError(
      response.status,
      error.code ?? 'UNKNOWN',
      error.message ?? 'Something went wrong',
      error.details ?? [],
    );
  }
  return new ApiError(
    response.status,
    'UNKNOWN',
    response.status >= 500 ? 'The server had a problem. Try again.' : 'Request failed',
  );
}

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Refreshes the access token, collapsing concurrent attempts.
 *
 * Refresh tokens rotate, so two parallel refreshes would have one of them replay a spent token and
 * revoke the whole family — signing the user out for being quick. One shared promise prevents that.
 */
export function tryRefresh(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        writeToken(null);
        return false;
      }
      const body = (await response.json()) as LoginResponse;
      writeToken(body.accessToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export const api = {
  // Auth
  async login(tenantSlug: string, email: string, password: string): Promise<LoginResponse> {
    const body = await request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      anonymous: true,
      noRetry: true,
      body: { tenantSlug, email, password },
    });
    writeToken(body.accessToken);
    return body;
  },
  async me(): Promise<{ user: AdminUser }> {
    return request('/api/auth/me');
  },
  async logout(): Promise<void> {
    await request('/api/auth/logout', { method: 'POST', anonymous: true, noRetry: true });
    writeToken(null);
  },
  forgot(tenantSlug: string, email: string): Promise<{ ok: true; message: string }> {
    return request('/api/auth/forgot', {
      method: 'POST',
      anonymous: true,
      noRetry: true,
      body: { tenantSlug, email },
    });
  },
  reset(tenantSlug: string, token: string, password: string): Promise<{ ok: true }> {
    return request('/api/auth/reset', {
      method: 'POST',
      anonymous: true,
      noRetry: true,
      body: { tenantSlug, token, password },
    });
  },

  // Branding
  async getBranding(): Promise<Branding> {
    const body = await request<{ branding: Branding }>('/api/admin/branding');
    return body.branding;
  },
  async putBranding(input: Partial<Branding>): Promise<Branding> {
    const body = await request<{ branding: Branding }>('/api/admin/branding', {
      method: 'PUT',
      body: input,
    });
    return body.branding;
  },

  // Events
  async listEvents(): Promise<AdminEvent[]> {
    const body = await request<{ events: AdminEvent[] }>('/api/admin/events');
    return body.events;
  },
  async getEvent(id: string): Promise<AdminEvent> {
    const body = await request<{ event: AdminEvent }>(`/api/admin/events/${id}`);
    return body.event;
  },
  async createEvent(input: {
    title: string;
    scheduledAt: string;
    games: EventGame[];
  }): Promise<AdminEvent> {
    const body = await request<{ event: AdminEvent }>('/api/admin/events', {
      method: 'POST',
      body: input,
    });
    return body.event;
  },
  async patchEvent(
    id: string,
    input: Partial<Omit<AdminEvent, 'id' | 'createdAt'>>,
  ): Promise<AdminEvent> {
    const body = await request<{ event: AdminEvent }>(`/api/admin/events/${id}`, {
      method: 'PATCH',
      body: input,
    });
    return body.event;
  },
  async removeEvent(id: string): Promise<void> {
    await request<null>(`/api/admin/events/${id}`, { method: 'DELETE' });
  },
  async gameCatalog(): Promise<{ gameId: GameId; defaultConfig: Record<string, unknown> }[]> {
    const body = await request<{
      games: { gameId: GameId; defaultConfig: Record<string, unknown> }[];
    }>('/api/admin/game-catalog');
    return body.games;
  },

  // Packs
  async listPacks(gameId?: string): Promise<Pack[]> {
    const query = gameId ? `?gameId=${encodeURIComponent(gameId)}` : '';
    const body = await request<{ packs: Pack[] }>(`/api/admin/packs${query}`);
    return body.packs;
  },
  getPack(id: string): Promise<PackDetail> {
    return request<PackDetail>(`/api/admin/packs/${id}`);
  },
  async createPack(input: {
    gameId: string;
    name: string;
    description?: string | null;
    items: unknown[];
  }): Promise<Pack> {
    const body = await request<{ pack: Pack }>('/api/admin/packs', { method: 'POST', body: input });
    return body.pack;
  },
  async replacePackItems(id: string, items: unknown[]): Promise<number> {
    const body = await request<{ ok: true; count: number }>(`/api/admin/packs/${id}/items`, {
      method: 'PUT',
      body: { items },
    });
    return body.count;
  },
  async renamePack(
    id: string,
    input: { name?: string; description?: string | null },
  ): Promise<Pack> {
    const body = await request<{ pack: Pack }>(`/api/admin/packs/${id}`, {
      method: 'PATCH',
      body: input,
    });
    return body.pack;
  },
  async removePack(id: string): Promise<void> {
    await request<null>(`/api/admin/packs/${id}`, { method: 'DELETE' });
  },
  async clonePack(id: string, name: string): Promise<Pack> {
    const body = await request<{ pack: Pack }>(`/api/admin/packs/${id}/clone`, {
      method: 'POST',
      body: { name },
    });
    return body.pack;
  },
  exportPackCsv(id: string): Promise<string> {
    return request<string>(`/api/admin/packs/${id}/export.csv`, { asText: true });
  },
  async importPackCsv(id: string, csv: string, name: string): Promise<number> {
    const body = await request<{ ok: true; count: number }>(`/api/admin/packs/${id}/import.csv`, {
      method: 'POST',
      body: { csv, name },
    });
    return body.count;
  },

  // Results
  async listSessions(eventId?: string): Promise<Session[]> {
    const query = eventId ? `?eventId=${encodeURIComponent(eventId)}` : '';
    const body = await request<{ sessions: Session[] }>(`/api/admin/sessions${query}`);
    return body.sessions;
  },
  async sessionResults(id: string): Promise<ResultRow[]> {
    const body = await request<{ results: ResultRow[] }>(`/api/admin/sessions/${id}/results`);
    return body.results;
  },
  stats(
    eventId?: string,
  ): Promise<{ participation: ParticipationStat[]; leaderboard: LeaderboardRow[] }> {
    const query = eventId ? `?eventId=${encodeURIComponent(eventId)}` : '';
    return request(`/api/admin/stats${query}`);
  },
  resultsCsv(eventId?: string): Promise<string> {
    const query = eventId ? `?eventId=${encodeURIComponent(eventId)}` : '';
    return request<string>(`/api/admin/results.csv${query}`, { asText: true });
  },
};

/** Triggers a browser download for text content the server produced (CSV exports). */
export function downloadText(filename: string, text: string, mime = 'text/csv'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Revoking immediately can cancel the download in some browsers; one tick is enough.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
