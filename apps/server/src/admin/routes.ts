import { z } from 'zod';

import type { ResetService } from '../auth/reset.js';
import { refreshCookieOptions, REFRESH_COOKIE } from '../auth/service.js';
import type { Db } from '../db/db.js';
import {
  createEvent,
  deleteEvent,
  findEvent,
  findEventBySlug,
  listEvents,
  updateEvent,
  type EventRow,
} from '../db/events.js';
import { exportPackCsv, importPackCsv } from '../db/pack-csv.js';
import {
  clonePack,
  createPack,
  deletePack,
  findPack,
  listPackItems,
  listPacks,
  renamePack,
  replacePackItems,
} from '../db/packs.js';
import {
  findSession,
  lifetimeLeaderboard,
  listResults,
  listSessions,
  participationStats,
  resultsToCsv,
} from '../db/results.js';
import {
  asTenantId,
  findTenantById,
  findTenantBySlug,
  getBranding,
  setBranding,
} from '../db/tenants.js';
import { listUsers } from '../db/users.js';

import { withAuth, type AdminContext, type GuardRequest } from './auth-guard.js';
import { defaultConfigFor, validateEventGames, EVENT_GAME_IDS } from './game-config.js';
import {
  brandingBodySchema,
  eventBodySchema,
  eventPatchSchema,
  forgotBodySchema,
  importCsvBodySchema,
  loginBodySchema,
  packBodySchema,
  packItemsBodySchema,
  packRenameBodySchema,
  resultsQuerySchema,
  resetBodySchema,
} from './schemas.js';
import type { AdminApp } from './types.js';

/**
 * The admin REST API (P9).
 *
 * Every authenticated route gets its tenant from the *principal*, never from the request. That is
 * the single most important line in this file: a tenant id read from a body or a query string is an
 * authorisation bypass waiting for someone to send the wrong one.
 *
 * Bodies are Zod-validated with `.strict()`, so an unknown field is a 400 rather than a silent
 * no-op — a client that thinks it is setting `status` should be told it is not.
 */

export type AdminContextWithReset = AdminContext & {
  reset: ResetService;
  /** Whether to mark the refresh cookie `secure`. False in development over http. */
  secureCookies: boolean;
  /** Version string, surfaced by /api/health-ish endpoints. */
  version: string;
};

function validationError(reply: Parameters<typeof sendError>[0], error: z.ZodError): void {
  reply.code(400).send({
    error: {
      code: 'INVALID_REQUEST',
      message: 'The request was not valid',
      details: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    },
  });
}

type Replier = { code: (status: number) => { send: (body: unknown) => unknown } };

function sendError(
  reply: Replier,
  status: number,
  code: string,
  message: string,
  details?: { path: string; message: string; index?: number }[],
): void {
  reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } });
}

function toEventResponse(row: EventRow): Record<string, unknown> {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    scheduledAt: row.scheduledAt.toISOString(),
    status: row.status,
    games: row.games.map((g) => ({ gameId: g.gameId, config: g.config, packId: g.packId })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Reads a cookie without the cookie plugin's declaration, for the two routes that need it. */
function cookieValue(
  request: GuardRequest & { headers: Record<string, unknown> },
  name: string,
): string | undefined {
  const raw = request.headers.cookie;
  const header = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.join('; ') : '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.split('=');
    if (key?.trim() === name) return decodeURIComponent(rest.join('=').trim());
  }
  return undefined;
}

export function registerAdminRoutes(app: AdminApp, ctx: AdminContextWithReset): void {
  const { db, auth, reset } = ctx;

  // -------------------------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------------------------

  app.post('/api/auth/login', {}, async (request, reply) => {
    const body = loginBodySchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error);

    const tenant = await findTenantBySlug(db, body.data.tenantSlug);
    if (!tenant) {
      // Indistinguishable from a wrong password: an unknown workspace must not be discoverable.
      sendError(reply, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      return;
    }
    const result = await auth.login(asTenantId(tenant.id), body.data.email, body.data.password);
    if (!result.ok) {
      if (result.reason === 'locked') {
        reply.header('retry-after', String(Math.ceil(result.retryAfterMs / 1000)));
        sendError(reply, 429, 'LOCKED', 'Too many failed attempts. Try again in a few minutes.');
        return;
      }
      sendError(reply, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      return;
    }
    const { session } = result;
    reply.setCookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions(ctx.secureCookies));
    reply.send({
      ok: true,
      user: {
        id: session.principal.userId,
        email: session.principal.email,
        displayName: session.principal.displayName,
        role: session.principal.role,
        tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
      },
      accessToken: session.accessToken,
    });
  });

  app.post('/api/auth/refresh', {}, async (request, reply) => {
    const token = cookieValue(request, REFRESH_COOKIE);
    const result = await auth.refresh(token);
    if (!result.ok) {
      // Clear the cookie on any failure, including reuse: leaving a dead token in the browser makes
      // the client retry a request that can never succeed.
      reply.clearCookie(REFRESH_COOKIE, refreshCookieOptions(ctx.secureCookies));
      sendError(reply, 401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
      return;
    }
    const { session } = result;
    const tenant = await findTenantById(db, session.principal.tenantId);
    reply.setCookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions(ctx.secureCookies));
    reply.send({
      ok: true,
      user: {
        id: session.principal.userId,
        email: session.principal.email,
        displayName: session.principal.displayName,
        role: session.principal.role,
        tenant: { id: tenant?.id ?? '', slug: tenant?.slug ?? '', name: tenant?.name ?? '' },
      },
      accessToken: session.accessToken,
    });
  });

  app.post('/api/auth/logout', {}, async (request, reply) => {
    await auth.logout(cookieValue(request, REFRESH_COOKIE));
    reply.clearCookie(REFRESH_COOKIE, refreshCookieOptions(ctx.secureCookies));
    reply.send({ ok: true });
  });

  app.get(
    '/api/auth/me',
    {},
    withAuth(ctx, async (_request, reply, principal) => {
      const tenant = await findTenantById(db, principal.tenantId);
      reply.send({
        user: {
          id: principal.userId,
          email: principal.email,
          displayName: principal.displayName,
          role: principal.role,
          tenant: { id: tenant?.id ?? '', slug: tenant?.slug ?? '', name: tenant?.name ?? '' },
        },
      });
    }),
  );

  app.post('/api/auth/forgot', {}, async (request, reply) => {
    const body = forgotBodySchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error);
    const tenant = await findTenantBySlug(db, body.data.tenantSlug);
    if (tenant) {
      await reset.requestReset(asTenantId(tenant.id), body.data.email);
    } else {
      // Same answer, and comparable latency, for an unknown workspace.
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    // Always 200 with the same body: this endpoint must not enumerate accounts or workspaces.
    reply.send({ ok: true, message: 'If that account exists, a reset link is on its way.' });
  });

  app.post('/api/auth/reset', {}, async (request, reply) => {
    const body = resetBodySchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error);
    const tenant = await findTenantBySlug(db, body.data.tenantSlug);
    if (!tenant) {
      sendError(reply, 400, 'INVALID_RESET', 'This reset link is not valid');
      return;
    }
    const result = await reset.completeReset(
      asTenantId(tenant.id),
      body.data.token,
      body.data.password,
    );
    if (!result.ok) {
      sendError(reply, 400, 'INVALID_RESET', 'This reset link has expired or was already used');
      return;
    }
    reply.send({ ok: true });
  });

  // -------------------------------------------------------------------------------------------
  // Tenant and branding
  // -------------------------------------------------------------------------------------------

  app.get(
    '/api/admin/branding',
    {},
    withAuth(ctx, async (_request, reply, principal) => {
      const branding = await getBranding(db, principal.tenantId);
      reply.send({ branding });
    }),
  );

  app.put(
    '/api/admin/branding',
    {},
    withAuth(ctx, async (request, reply, principal) => {
      const body = brandingBodySchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);
      const branding = await setBranding(db, principal.tenantId, body.data);
      reply.send({ branding });
    }),
  );

  app.get(
    '/api/admin/users',
    {},
    withAuth(ctx, async (_request, reply, principal) => {
      const users = await listUsers(db, principal.tenantId);
      reply.send({
        users: users.map((u) => ({
          id: u.id,
          email: u.email,
          displayName: u.displayName,
          role: u.role,
          createdAt: u.createdAt.toISOString(),
        })),
      });
    }),
  );

  // -------------------------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------------------------

  app.get(
    '/api/admin/events',
    {},
    withAuth(ctx, async (_request, reply, principal) => {
      const events = await listEvents(db, principal.tenantId);
      reply.send({ events: events.map(toEventResponse) });
    }),
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/events/:id',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const event = await findEvent(db, principal.tenantId, request.params.id);
      if (!event) {
        sendError(reply, 404, 'NOT_FOUND', 'Event not found');
        return;
      }
      reply.send({ event: toEventResponse(event) });
    }),
  );

  app.post(
    '/api/admin/events',
    {},
    withAuth(ctx, async (request, reply, principal) => {
      const body = eventBodySchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);

      const games = validateEventGames(body.data.games);
      if (!games.ok) {
        // Per-game settings are checked against the engine's own schemas, so an event cannot be saved
        // in a shape its games would later reject in front of a room.
        sendError(
          reply,
          400,
          'INVALID_GAME_CONFIG',
          'One or more games have invalid settings',
          games.errors.map((e) => ({ path: `${e.gameId}.${e.path}`, message: e.message })),
        );
        return;
      }

      const slug = await uniqueSlug(db, principal.tenantId, body.data.slug ?? body.data.title);
      const event = await createEvent(db, principal.tenantId, {
        slug,
        title: body.data.title,
        scheduledAt: new Date(body.data.scheduledAt),
        games: games.games,
        createdBy: principal.userId,
      });
      reply.code(201).send({ event: toEventResponse(event) });
    }),
  );

  app.patch<{ Params: { id: string } }>(
    '/api/admin/events/:id',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const body = eventPatchSchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);

      let games: ReturnType<typeof validateEventGames> | null = null;
      if (body.data.games) {
        games = validateEventGames(body.data.games);
        if (!games.ok) {
          sendError(
            reply,
            400,
            'INVALID_GAME_CONFIG',
            'One or more games have invalid settings',
            games.errors.map((e) => ({ path: `${e.gameId}.${e.path}`, message: e.message })),
          );
          return;
        }
      }

      const updated = await updateEvent(db, principal.tenantId, request.params.id, {
        ...(body.data.title === undefined ? {} : { title: body.data.title }),
        ...(body.data.scheduledAt === undefined
          ? {}
          : { scheduledAt: new Date(body.data.scheduledAt) }),
        ...(games?.ok ? { games: games.games } : {}),
        ...(body.data.status === undefined ? {} : { status: body.data.status }),
      });
      if (!updated) {
        sendError(reply, 404, 'NOT_FOUND', 'Event not found');
        return;
      }
      reply.send({ event: toEventResponse(updated) });
    }),
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/events/:id',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const removed = await deleteEvent(db, principal.tenantId, request.params.id);
      if (!removed) {
        sendError(reply, 404, 'NOT_FOUND', 'Event not found');
        return;
      }
      reply.code(204).send();
    }),
  );

  /** The games an event can contain, with their default settings, for the wizard. */
  app.get(
    '/api/admin/game-catalog',
    {},
    withAuth(ctx, async (_request, reply) => {
      reply.send({
        games: EVENT_GAME_IDS.map((gameId) => ({
          gameId,
          defaultConfig: defaultConfigFor(gameId),
        })),
      });
    }),
  );

  // -------------------------------------------------------------------------------------------
  // Content packs
  // -------------------------------------------------------------------------------------------

  app.get<{ Querystring: { gameId?: string } }>(
    '/api/admin/packs',
    {},
    withAuth<{ Querystring: { gameId?: string } }>(ctx, async (request, reply, principal) => {
      const gameId = request.query.gameId;
      if (gameId !== undefined && !(EVENT_GAME_IDS as readonly string[]).includes(gameId)) {
        sendError(reply, 400, 'INVALID_REQUEST', 'Unknown game');
        return;
      }
      const packs = await listPacks(db, principal.tenantId, gameId === undefined ? {} : { gameId });
      reply.send({ packs: packs.map(toPackResponse) });
    }),
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/packs/:id',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const pack = await findPack(db, principal.tenantId, request.params.id);
      if (!pack) {
        sendError(reply, 404, 'NOT_FOUND', 'Pack not found');
        return;
      }
      const items = await listPackItems(db, principal.tenantId, request.params.id);
      reply.send({
        pack: toPackResponse(pack),
        items: items.map((i) => ({ id: i.id, position: i.position, item: i.item })),
      });
    }),
  );

  app.post(
    '/api/admin/packs',
    {},
    withAuth(ctx, async (request, reply, principal) => {
      const body = packBodySchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);
      const slug = body.data.slug ?? `${slugifyName(body.data.name)}-${String(Date.now())}`;
      const result = await createPack(db, principal.tenantId, {
        gameId: body.data.gameId,
        slug,
        name: body.data.name,
        description: body.data.description ?? null,
        items: body.data.items,
      });
      if (!result.ok) {
        sendError(
          reply,
          400,
          'INVALID_ITEMS',
          'Some items are not valid for this game',
          result.errors.map((e) => ({ path: e.path, message: e.message, index: e.index })),
        );
        return;
      }
      reply.code(201).send({ pack: toPackResponse(result.pack) });
    }),
  );

  app.put<{ Params: { id: string } }>(
    '/api/admin/packs/:id/items',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const body = packItemsBodySchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);
      const result = await replacePackItems(
        db,
        principal.tenantId,
        request.params.id,
        body.data.items,
      );
      if (!result.ok) {
        const notFound = result.errors.some((e) => e.path === 'packId');
        if (notFound) {
          sendError(reply, 404, 'NOT_FOUND', 'Pack not found');
          return;
        }
        sendError(
          reply,
          400,
          'INVALID_ITEMS',
          'Some items are not valid for this game',
          result.errors.map((e) => ({ path: e.path, message: e.message, index: e.index })),
        );
        return;
      }
      reply.send({ ok: true, count: result.count });
    }),
  );

  app.patch<{ Params: { id: string } }>(
    '/api/admin/packs/:id',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const body = packRenameBodySchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);
      const pack = await renamePack(db, principal.tenantId, request.params.id, body.data);
      if (!pack) {
        sendError(reply, 404, 'NOT_FOUND', 'Pack not found');
        return;
      }
      reply.send({ pack: toPackResponse(pack) });
    }),
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/packs/:id',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const removed = await deletePack(db, principal.tenantId, request.params.id);
      if (!removed) {
        // Either it does not exist or it is a seed pack; 409 tells the client which is plausible.
        sendError(reply, 409, 'NOT_DELETABLE', 'Pack not found, or it is a built-in pack');
        return;
      }
      reply.code(204).send();
    }),
  );

  app.post<{ Params: { id: string } }>(
    '/api/admin/packs/:id/clone',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const body = z
        .object({ name: z.string().trim().min(1).max(120) })
        .strict()
        .safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);
      const result = await clonePack(db, principal.tenantId, request.params.id, {
        slug: `${slugifyName(body.data.name)}-${String(Date.now())}`,
        name: body.data.name,
      });
      if (!result.ok) {
        sendError(reply, 404, 'NOT_FOUND', 'Pack not found');
        return;
      }
      reply.code(201).send({ pack: toPackResponse(result.pack) });
    }),
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/packs/:id/export.csv',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const pack = await findPack(db, principal.tenantId, request.params.id);
      if (!pack) {
        sendError(reply, 404, 'NOT_FOUND', 'Pack not found');
        return;
      }
      const items = await listPackItems(db, principal.tenantId, request.params.id);
      let csv: string;
      try {
        csv = exportPackCsv(
          pack.gameId,
          items.map((i) => i.item),
        );
      } catch {
        // The colleague game has no CSV format, because its content is submissions, not a pack.
        sendError(reply, 400, 'NO_CSV_FORMAT', 'This game has no spreadsheet format');
        return;
      }
      reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${pack.slug}.csv"`)
        .send(csv);
    }),
  );

  app.post<{ Params: { id: string } }>(
    '/api/admin/packs/:id/import.csv',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      const body = importCsvBodySchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);
      const pack = await findPack(db, principal.tenantId, request.params.id);
      if (!pack) {
        sendError(reply, 404, 'NOT_FOUND', 'Pack not found');
        return;
      }
      const parsed = importPackCsv(pack.gameId, body.data.csv);
      if (!parsed.ok) {
        sendError(
          reply,
          400,
          'INVALID_CSV',
          'The file has problems',
          parsed.errors.map((e) => ({ path: e.path, message: e.message, index: e.index })),
        );
        return;
      }
      const result = await replacePackItems(db, principal.tenantId, pack.id, parsed.items);
      if (!result.ok) {
        sendError(
          reply,
          400,
          'INVALID_ITEMS',
          'The imported items are not valid',
          result.errors.map((e) => ({ path: e.path, message: e.message, index: e.index })),
        );
        return;
      }
      reply.send({ ok: true, count: result.count });
    }),
  );

  // -------------------------------------------------------------------------------------------
  // Results and monitoring
  // -------------------------------------------------------------------------------------------

  app.get(
    '/api/admin/sessions',
    {},
    withAuth(ctx, async (request, reply, principal) => {
      const query = resultsQuerySchema.safeParse(request.query);
      if (!query.success) return validationError(reply, query.error);
      const sessions = await listSessions(db, principal.tenantId, {
        eventId: query.data.eventId,
        limit: query.data.limit,
      });
      reply.send({
        sessions: sessions.map((s) => ({
          id: s.id,
          eventId: s.eventId,
          roomCode: s.roomCode,
          gameId: s.gameId,
          sequence: s.sequence,
          startedAt: s.startedAt.toISOString(),
          finishedAt: s.finishedAt?.toISOString() ?? null,
          playerCount: s.playerCount,
        })),
      });
    }),
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/sessions/:id/results',
    {},
    withAuth<{ Params: { id: string } }>(ctx, async (request, reply, principal) => {
      // An unknown id and another tenant's id must answer identically. Filtering results by tenant
      // already prevents data leaking, but a 200 with an empty list would still tell the caller that
      // the session exists somewhere — an existence oracle across the tenant boundary.
      const session = await findSession(db, principal.tenantId, request.params.id);
      if (!session) return sendError(reply, 404, 'NOT_FOUND', 'That session does not exist.');
      const results = await listResults(db, principal.tenantId, request.params.id);
      reply.send({ results });
    }),
  );

  app.get(
    '/api/admin/stats',
    {},
    withAuth(ctx, async (request, reply, principal) => {
      const query = resultsQuerySchema.safeParse(request.query);
      if (!query.success) return validationError(reply, query.error);
      const [participation, leaderboard] = await Promise.all([
        participationStats(db, principal.tenantId, { eventId: query.data.eventId }),
        lifetimeLeaderboard(db, principal.tenantId, { eventId: query.data.eventId }),
      ]);
      reply.send({ participation, leaderboard });
    }),
  );

  app.get(
    '/api/admin/results.csv',
    {},
    withAuth(ctx, async (request, reply, principal) => {
      const query = resultsQuerySchema.safeParse(request.query);
      if (!query.success) return validationError(reply, query.error);
      const sessions = await listSessions(db, principal.tenantId, {
        eventId: query.data.eventId,
        limit: 200,
      });
      const rows: {
        sessionId: string;
        gameId: string;
        playerId: string;
        rank: number;
        displayName: string;
        team: string | null;
        score: number;
      }[] = [];
      for (const session of sessions) {
        const results = await listResults(db, principal.tenantId, session.id);
        for (const r of results) {
          rows.push({
            sessionId: session.id,
            gameId: session.gameId,
            playerId: r.playerId,
            rank: r.rank,
            displayName: r.displayName,
            team: r.team,
            score: r.score,
          });
        }
      }
      reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="results.csv"')
        .send(resultsToCsv(rows));
    }),
  );

  /**
   * The generated OpenAPI document, so the admin UI derives its types from one source.
   *
   * `@fastify/swagger` v9 only builds the document, having dropped the route it used to serve. Reading
   * it per request keeps it truthful for a long-running process where plugins can add routes after
   * boot.
   */
  app.get('/api/openapi.json', {}, async (_request, reply) => {
    const document = (app as unknown as { swagger?: () => Record<string, unknown> }).swagger?.();
    reply
      .header('cache-control', 'public, max-age=60')
      .send(document ?? { openapi: '3.1.0', info: {}, paths: {} });
  });
}

function toPackResponse(pack: {
  id: string;
  gameId: string;
  slug: string;
  name: string;
  source: string;
  description: string | null;
  itemCount: number;
  updatedAt: Date;
}): Record<string, unknown> {
  return {
    id: pack.id,
    gameId: pack.gameId,
    slug: pack.slug,
    name: pack.name,
    source: pack.source,
    description: pack.description,
    itemCount: pack.itemCount,
    updatedAt: pack.updatedAt.toISOString(),
  };
}

function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/gu, '')
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 48) || 'pack'
  );
}

/** Appends `-2`, `-3`, … until the slug is free within the tenant. */
async function uniqueSlug(
  db: Db,
  tenantId: Parameters<typeof findEventBySlug>[1],
  base: string,
): Promise<string> {
  const root = slugifyName(base);
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = attempt === 0 ? root : `${root}-${String(attempt + 1)}`;
    if (!(await findEventBySlug(db, tenantId, candidate))) return candidate;
  }
  return `${root}-${String(Date.now())}`;
}
