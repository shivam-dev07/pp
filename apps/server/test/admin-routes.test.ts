import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildHarness, seedEvent, seedFinishedGame, type Harness } from './admin-fixture.js';

/**
 * The admin API (P9), end to end over `inject`.
 *
 * Ordered by what would hurt most: an authorisation bypass is a data breach, a validation gap is a
 * broken show. Every route that takes a resource id gets a cross-tenant probe, because "we check the
 * tenant in the query" is exactly the kind of claim that quietly stops being true.
 */

let h: Harness;

beforeAll(async () => {
  h = await buildHarness();
});

afterAll(async () => {
  await h.close();
});

describe('auth', () => {
  it('signs an owner in and returns a usable access token', async () => {
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: h.tenantSlug, email: h.email, password: h.password },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ accessToken: string; user: { role: string } }>();
    expect(body.accessToken.length).toBeGreaterThan(20);
    expect(body.user.role).toBe('owner');

    const me = await h.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    expect(me.statusCode).toBe(200);
  });

  it('sets an http-only refresh cookie on login', async () => {
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: h.tenantSlug, email: h.email, password: h.password },
    });
    const cookie = response.headers['set-cookie'];
    const value = Array.isArray(cookie) ? cookie.join(';') : String(cookie);
    expect(value).toContain('pp_refresh=');
    expect(value.toLowerCase()).toContain('httponly');
  });

  it('rejects a wrong password as 401', async () => {
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: h.tenantSlug, email: h.email, password: 'not the password' },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });
  });

  it('answers an unknown workspace exactly as it answers a wrong password', async () => {
    const unknownWorkspace = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: 'no-such-workspace', email: h.email, password: h.password },
    });
    const wrongPassword = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: h.tenantSlug, email: h.email, password: 'nope' },
    });
    // Both must look the same, or the login form enumerates workspaces.
    expect(unknownWorkspace.statusCode).toBe(wrongPassword.statusCode);
    expect(unknownWorkspace.json()).toEqual(wrongPassword.json());
  });

  it('does not accept a token signed for another app', async () => {
    const response = await h.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: 'Bearer not.a.real.token' },
    });
    expect(response.statusCode).toBe(401);
  });

  it('rejects an authenticated request with no token', async () => {
    const response = await h.app.inject({ method: 'GET', url: '/api/admin/events' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
  });

  it('rotates the refresh token', async () => {
    const login = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: h.tenantSlug, email: h.email, password: h.password },
    });
    const raw = login.headers['set-cookie'];
    const header = Array.isArray(raw) ? raw[0] : String(raw);
    const cookie = header?.split(';')[0] ?? '';
    const refreshed = await h.app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { cookie },
    });
    expect(refreshed.statusCode).toBe(200);
    // The new refresh token must differ from the old one.
    const nextRaw = refreshed.headers['set-cookie'];
    const nextHeader = Array.isArray(nextRaw) ? nextRaw[0] : String(nextRaw);
    expect(nextHeader?.split(';')[0]).not.toBe(cookie);
  });

  it('rejects a refresh with no cookie', async () => {
    const response = await h.app.inject({ method: 'POST', url: '/api/auth/refresh' });
    expect(response.statusCode).toBe(401);
  });

  it('validates the login body strictly', async () => {
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: h.tenantSlug, email: h.email, password: h.password, extra: true },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
  });
});

describe('password reset over HTTP', () => {
  it('never says whether the account exists', async () => {
    const known = await h.app.inject({
      method: 'POST',
      url: '/api/auth/forgot',
      payload: { tenantSlug: h.tenantSlug, email: h.email },
    });
    const unknown = await h.app.inject({
      method: 'POST',
      url: '/api/auth/forgot',
      payload: { tenantSlug: h.tenantSlug, email: 'nobody@acme.test' },
    });
    const unknownWorkspace = await h.app.inject({
      method: 'POST',
      url: '/api/auth/forgot',
      payload: { tenantSlug: 'ghost-workspace', email: h.email },
    });
    expect(known.statusCode).toBe(200);
    expect(unknown.json()).toEqual(known.json());
    expect(unknownWorkspace.json()).toEqual(known.json());
  });

  it('completes a reset and refuses to reuse the link', async () => {
    const forgot = await h.app.inject({
      method: 'POST',
      url: '/api/auth/forgot',
      payload: { tenantSlug: h.tenantSlug, email: h.email },
    });
    expect(forgot.statusCode).toBe(200);
    const token = h.emails.tokenOf(h.emails.sent.length - 1);

    const first = await h.app.inject({
      method: 'POST',
      url: '/api/auth/reset',
      payload: { tenantSlug: h.tenantSlug, token, password: 'a much better password' },
    });
    expect(first.statusCode).toBe(200);

    const second = await h.app.inject({
      method: 'POST',
      url: '/api/auth/reset',
      payload: { tenantSlug: h.tenantSlug, token, password: 'another password entirely' },
    });
    expect(second.statusCode).toBe(400);

    // Put the original password back so later tests keep working.
    const token2Response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/forgot',
      payload: { tenantSlug: h.tenantSlug, email: h.email },
    });
    expect(token2Response.statusCode).toBe(200);
    const token2 = h.emails.tokenOf(h.emails.sent.length - 1);
    await h.app.inject({
      method: 'POST',
      url: '/api/auth/reset',
      payload: { tenantSlug: h.tenantSlug, token: token2, password: h.password },
    });
  });

  it('refuses a weak password at the API boundary', async () => {
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/reset',
      payload: { tenantSlug: h.tenantSlug, token: 'x', password: 'short' },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('events', () => {
  it('creates an event and lists it', async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload: {
        title: 'Launch Party',
        scheduledAt: '2026-05-01T18:00:00Z',
        games: [
          { gameId: 'trivia', config: { questionCount: 8 } },
          { gameId: 'bluff', config: { roundCount: 3 } },
        ],
      },
    });
    expect(created.statusCode).toBe(201);
    const body = created.json<{ event: { id: string; slug: string; games: unknown[] } }>();
    expect(body.event.games).toHaveLength(2);
    expect(body.event.slug).toBe('launch-party');

    const list = await h.app.inject({ method: 'GET', url: '/api/admin/events', headers: auth });
    const events = list.json<{ events: { id: string }[] }>().events;
    expect(events.some((e) => e.id === body.event.id)).toBe(true);
  });

  it('de-duplicates a slug rather than failing', async () => {
    const auth = await h.asOwner();
    const payload = { title: 'Same Title', scheduledAt: '2026-05-02T18:00:00Z', games: [] };
    const first = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload,
    });
    const second = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload,
    });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    const a = first.json<{ event: { slug: string } }>().event.slug;
    const b = second.json<{ event: { slug: string } }>().event.slug;
    expect(a).not.toBe(b);
  });

  it('rejects invalid per-game settings with a field path', async () => {
    const auth = await h.asOwner();
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload: {
        title: 'Bad Settings',
        scheduledAt: '2026-05-03T18:00:00Z',
        // questionCount has a maximum of 50.
        games: [{ gameId: 'trivia', config: { questionCount: 500 } }],
      },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json<{ error: { code: string; details: { path: string }[] } }>();
    expect(body.error.code).toBe('INVALID_GAME_CONFIG');
    expect(body.error.details[0]?.path).toContain('trivia');
  });

  it('rejects the same game twice in one event', async () => {
    const auth = await h.asOwner();
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload: {
        title: 'Twice',
        scheduledAt: '2026-05-04T18:00:00Z',
        games: [
          { gameId: 'trivia', config: {} },
          { gameId: 'trivia', config: {} },
        ],
      },
    });
    expect(response.statusCode).toBe(400);
  });

  it('rejects an unknown top-level field', async () => {
    const auth = await h.asOwner();
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload: {
        title: 'Sneaky',
        scheduledAt: '2026-05-05T18:00:00Z',
        games: [],
        tenantId: 'someone-else',
      },
    });
    expect(response.statusCode).toBe(400);
  });

  it('patches only the fields given', async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload: { title: 'Patch Me', scheduledAt: '2026-05-06T18:00:00Z', games: [] },
    });
    const id = created.json<{ event: { id: string } }>().event.id;
    const patched = await h.app.inject({
      method: 'PATCH',
      url: `/api/admin/events/${id}`,
      headers: auth,
      payload: { status: 'scheduled' },
    });
    expect(patched.statusCode).toBe(200);
    const event = patched.json<{ event: { title: string; status: string } }>().event;
    expect(event.title).toBe('Patch Me');
    expect(event.status).toBe('scheduled');
  });

  it('deletes an event', async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: auth,
      payload: { title: 'Delete Me', scheduledAt: '2026-05-07T18:00:00Z', games: [] },
    });
    const id = created.json<{ event: { id: string } }>().event.id;
    const removed = await h.app.inject({
      method: 'DELETE',
      url: `/api/admin/events/${id}`,
      headers: auth,
    });
    expect(removed.statusCode).toBe(204);
    const gone = await h.app.inject({
      method: 'GET',
      url: `/api/admin/events/${id}`,
      headers: auth,
    });
    expect(gone.statusCode).toBe(404);
  });

  it("cannot read, patch or delete another tenant's event", async () => {
    const mine = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/events',
      headers: mine,
      payload: { title: 'Private', scheduledAt: '2026-05-08T18:00:00Z', games: [] },
    });
    const id = created.json<{ event: { id: string } }>().event.id;
    const other = await h.other();

    for (const [method, url, payload] of [
      ['GET', `/api/admin/events/${id}`, undefined],
      ['PATCH', `/api/admin/events/${id}`, { title: 'Hijacked' }],
      ['DELETE', `/api/admin/events/${id}`, undefined],
    ] as const) {
      const response = await h.app.inject({
        method,
        url,
        headers: other.auth,
        ...(payload ? { payload } : {}),
      });
      // 404 rather than 403: telling a stranger that an id exists is itself a leak.
      expect(response.statusCode, `${method} ${url}`).toBe(404);
    }

    // And the event is intact.
    const stillThere = await h.app.inject({
      method: 'GET',
      url: `/api/admin/events/${id}`,
      headers: mine,
    });
    expect(stillThere.json<{ event: { title: string } }>().event.title).toBe('Private');
  });

  it("lists events only for the caller's tenant", async () => {
    const mine = await h.asOwner();
    const other = await h.other();
    const myList = await h.app.inject({ method: 'GET', url: '/api/admin/events', headers: mine });
    const theirList = await h.app.inject({
      method: 'GET',
      url: '/api/admin/events',
      headers: other.auth,
    });
    const mineIds = new Set(myList.json<{ events: { id: string }[] }>().events.map((e) => e.id));
    for (const event of theirList.json<{ events: { id: string }[] }>().events) {
      expect(mineIds.has(event.id)).toBe(false);
    }
  });

  it('serves the game catalogue with engine defaults', async () => {
    const auth = await h.asOwner();
    const response = await h.app.inject({
      method: 'GET',
      url: '/api/admin/game-catalog',
      headers: auth,
    });
    const body = response.json<{
      games: { gameId: string; defaultConfig: Record<string, unknown> }[];
    }>();
    /*
     * Six titles: the five original games plus the Christmas & Bible quiz, which is Trivia under a
     * second id. Asserted by content rather than by count, so adding a seventh game reads as a
     * deliberate decision in this diff instead of a silent number bump.
     */
    expect(body.games.map((g) => g.gameId).sort()).toEqual([
      'bluff',
      'colleague',
      'draw',
      'festive',
      'survey',
      'trivia',
    ]);
    const trivia = body.games.find((g) => g.gameId === 'trivia');
    // The defaults must come from the engine, not a second copy in the admin.
    expect(trivia?.defaultConfig.questionCount).toBe(10);

    // The festive quiz shares Trivia's rules, so it must expose the same defaults, not a second set.
    const festive = body.games.find((g) => g.gameId === 'festive');
    expect(festive?.defaultConfig).toEqual(trivia?.defaultConfig);
  });
});

describe('content packs', () => {
  const triviaItem = {
    id: 'q1',
    category: 'General',
    text: 'What colour is the sky?',
    options: ['Blue', 'Green', 'Red', 'Yellow'],
    correctIndex: 0,
  };

  it('creates, reads and exports a pack as CSV', async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/packs',
      headers: auth,
      payload: { gameId: 'trivia', name: 'Sky Pack', items: [triviaItem] },
    });
    expect(created.statusCode).toBe(201);
    const packId = created.json<{ pack: { id: string } }>().pack.id;

    const read = await h.app.inject({
      method: 'GET',
      url: `/api/admin/packs/${packId}`,
      headers: auth,
    });
    expect(read.json<{ items: unknown[] }>().items).toHaveLength(1);

    const csv = await h.app.inject({
      method: 'GET',
      url: `/api/admin/packs/${packId}/export.csv`,
      headers: auth,
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\r\n')[0]).toContain('correctIndex');
  });

  it('imports CSV over the API', async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/packs',
      headers: auth,
      payload: { gameId: 'trivia', name: 'Import Target', items: [triviaItem] },
    });
    const packId = created.json<{ pack: { id: string } }>().pack.id;
    const csv =
      'id,category,text,options,correctIndex\nq9,General,Two plus two?,"One | Two | Four | Eight",2\n';
    const imported = await h.app.inject({
      method: 'POST',
      url: `/api/admin/packs/${packId}/import.csv`,
      headers: auth,
      payload: { csv, name: 'Imported Pack' },
    });
    expect(imported.statusCode).toBe(200);
    expect(imported.json<{ count: number }>().count).toBe(1);
  });

  it('reports CSV row errors with their index', async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/packs',
      headers: auth,
      payload: { gameId: 'trivia', name: 'Bad Import', items: [triviaItem] },
    });
    const packId = created.json<{ pack: { id: string } }>().pack.id;
    // Only two options: invalid for trivia.
    const csv = 'id,category,text,options,correctIndex\nq9,General,Hi,"A | B | C",0\n';
    const imported = await h.app.inject({
      method: 'POST',
      url: `/api/admin/packs/${packId}/import.csv`,
      headers: auth,
      payload: { csv, name: 'x' },
    });
    expect(imported.statusCode).toBe(400);
    const body = imported.json<{ error: { details: { index?: number }[] } }>();
    expect(body.error.details.some((d) => d.index === 0)).toBe(true);
  });

  it('rejects invalid items on create, with the offending index', async () => {
    const auth = await h.asOwner();
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/admin/packs',
      headers: auth,
      payload: {
        gameId: 'trivia',
        name: 'Bad',
        items: [triviaItem, { ...triviaItem, id: 'q2', options: ['only one'] }],
      },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json<{ error: { code: string; details: { index?: number }[] } }>();
    expect(body.error.code).toBe('INVALID_ITEMS');
    expect(body.error.details.some((d) => d.index === 1)).toBe(true);
  });

  it('clones a pack so the copy can be edited independently', async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/packs',
      headers: auth,
      payload: { gameId: 'trivia', name: 'Original', items: [triviaItem] },
    });
    const sourceId = created.json<{ pack: { id: string } }>().pack.id;
    const clone = await h.app.inject({
      method: 'POST',
      url: `/api/admin/packs/${sourceId}/clone`,
      headers: auth,
      payload: { name: 'Copy' },
    });
    expect(clone.statusCode).toBe(201);
    const copyId = clone.json<{ pack: { id: string; itemCount: number } }>().pack.id;
    expect(copyId).not.toBe(sourceId);
    expect(clone.json<{ pack: { itemCount: number } }>().pack.itemCount).toBe(1);
  });

  it("cannot read, replace or clone another tenant's pack", async () => {
    const auth = await h.asOwner();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/packs',
      headers: auth,
      payload: { gameId: 'trivia', name: 'Mine', items: [triviaItem] },
    });
    const packId = created.json<{ pack: { id: string } }>().pack.id;
    const other = await h.other();

    for (const [method, url, payload] of [
      ['GET', `/api/admin/packs/${packId}`, undefined],
      ['GET', `/api/admin/packs/${packId}/export.csv`, undefined],
      ['PUT', `/api/admin/packs/${packId}/items`, { items: [triviaItem] }],
      ['POST', `/api/admin/packs/${packId}/clone`, { name: 'Stolen' }],
      ['PATCH', `/api/admin/packs/${packId}`, { name: 'Renamed' }],
      ['DELETE', `/api/admin/packs/${packId}`, undefined],
    ] as const) {
      const response = await h.app.inject({
        method,
        url,
        headers: other.auth,
        ...(payload ? { payload } : {}),
      });
      expect([404, 409], `${method} ${url}`).toContain(response.statusCode);
    }

    // The pack and its items are untouched.
    const read = await h.app.inject({
      method: 'GET',
      url: `/api/admin/packs/${packId}`,
      headers: auth,
    });
    expect(read.json<{ pack: { name: string } }>().pack.name).toBe('Mine');
  });

  it("does not list another tenant's packs", async () => {
    const auth = await h.asOwner();
    const other = await h.other();
    const mine = await h.app.inject({ method: 'GET', url: '/api/admin/packs', headers: auth });
    const theirs = await h.app.inject({
      method: 'GET',
      url: '/api/admin/packs',
      headers: other.auth,
    });
    const mineIds = new Set(mine.json<{ packs: { id: string }[] }>().packs.map((p) => p.id));
    for (const pack of theirs.json<{ packs: { id: string }[] }>().packs) {
      expect(mineIds.has(pack.id)).toBe(false);
    }
  });
});

describe('results and reporting', () => {
  it('returns participation stats and a leaderboard', async () => {
    const auth = await h.asOwner();
    await seedFinishedGame(h, { gameId: 'trivia', scores: [300, 200, 100] });
    const response = await h.app.inject({
      method: 'GET',
      url: '/api/admin/stats',
      headers: auth,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{
      participation: { gameId: string; sessions: number; players: number }[];
      leaderboard: { displayName: string; wins: number }[];
    }>();
    const trivia = body.participation.find((p) => p.gameId === 'trivia');
    expect(trivia?.players).toBeGreaterThanOrEqual(3);
    expect(body.leaderboard[0]?.wins).toBeGreaterThanOrEqual(1);
  });

  it('lists sessions and their results', async () => {
    const auth = await h.asOwner();
    const sessionId = await seedFinishedGame(h, { gameId: 'bluff', scores: [50, 40] });
    const sessions = await h.app.inject({
      method: 'GET',
      url: '/api/admin/sessions',
      headers: auth,
    });
    expect(
      sessions.json<{ sessions: { id: string }[] }>().sessions.some((s) => s.id === sessionId),
    ).toBe(true);

    const results = await h.app.inject({
      method: 'GET',
      url: `/api/admin/sessions/${sessionId}/results`,
      headers: auth,
    });
    expect(results.json<{ results: unknown[] }>().results).toHaveLength(2);
  });

  it('exports results as CSV with a header row', async () => {
    const auth = await h.asOwner();
    await seedFinishedGame(h, { gameId: 'draw', scores: [10, 5] });
    const response = await h.app.inject({
      method: 'GET',
      url: '/api/admin/results.csv',
      headers: auth,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    const lines = response.body.split('\r\n');
    expect(lines[0]).toBe('session,game,rank,player,team,score');
    expect(lines.length).toBeGreaterThan(1);
  });

  it("does not leak another tenant's results", async () => {
    const sessionId = await seedFinishedGame(h, { gameId: 'trivia', scores: [999] });
    const other = await h.other();
    const results = await h.app.inject({
      method: 'GET',
      url: `/api/admin/sessions/${sessionId}/results`,
      headers: other.auth,
    });
    // A foreign session and a nonexistent one must be indistinguishable.
    expect(results.statusCode).toBe(404);
    // An empty list was the old expectation, and it is the wrong one: it confirms the session exists
    // while withholding its contents. A foreign session and a nonexistent one must look identical.
    const missing = await h.app.inject({
      method: 'GET',
      url: '/api/admin/sessions/00000000-0000-4000-8000-000000000000/results',
      headers: other.auth,
    });
    expect(missing.statusCode).toBe(results.statusCode);
    expect(missing.json()).toEqual(results.json());
  });

  it('scopes stats by event', async () => {
    const auth = await h.asOwner();
    const eventId = await seedEvent(h);
    await seedFinishedGame(h, { gameId: 'trivia', scores: [7], eventId });
    const response = await h.app.inject({
      method: 'GET',
      url: `/api/admin/stats?eventId=${eventId}`,
      headers: auth,
    });
    const body = response.json<{ participation: { gameId: string; sessions: number }[] }>();
    expect(body.participation.find((p) => p.gameId === 'trivia')?.sessions).toBe(1);
  });
});

describe('branding', () => {
  it('reads defaults and updates colours', async () => {
    const auth = await h.asOwner();
    const before = await h.app.inject({
      method: 'GET',
      url: '/api/admin/branding',
      headers: auth,
    });
    expect(before.statusCode).toBe(200);

    const updated = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding',
      headers: auth,
      payload: { primaryColor: '#1a2b3c' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json<{ branding: { primaryColor: string } }>().branding.primaryColor).toBe(
      '#1a2b3c',
    );
  });

  it('rejects a malformed colour', async () => {
    const auth = await h.asOwner();
    const response = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding',
      headers: auth,
      payload: { primaryColor: 'blue' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('keeps branding per tenant', async () => {
    const auth = await h.asOwner();
    await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding',
      headers: auth,
      payload: { primaryColor: '#123456' },
    });
    const other = await h.other();
    const theirs = await h.app.inject({
      method: 'GET',
      url: '/api/admin/branding',
      headers: other.auth,
    });
    expect(
      theirs.json<{ branding: { primaryColor: string | null } }>().branding.primaryColor,
    ).not.toBe('#123456');
  });
});

describe('openapi', () => {
  it('serves a document the admin UI could generate types from', async () => {
    const response = await h.app.inject({ method: 'GET', url: '/api/openapi.json' });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ openapi?: string; paths?: Record<string, unknown> }>();
    expect(body).toHaveProperty('paths');
  });
});
