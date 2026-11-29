import { randomBytes, randomUUID } from 'node:crypto';

import { colleague } from '@party/game-engine';
import type {
  FastifyReply,
  FastifyRequest,
  RouteGenericInterface,
  RouteShorthandOptions,
} from 'fastify';

import type { ApprovedCache } from './approved-cache.js';
import { IMAGE_LIMITS, ImageError, processImage } from './image.js';
import type { Submission, SubmissionStore } from './submission-store.js';
import type { SubmissionScope } from './tokens.js';
import { DEFAULT_TOKEN_TTL_MS, hashToken, verifyToken } from './tokens.js';

/**
 * Submission REST surface for Guess the Colleague (P8).
 *
 * Three audiences, three levels of trust:
 *
 *  - **The submission form** (`/api/submit/:token`). Reachable by anyone holding the link, no
 *    session. Everything it sends is hostile input: the token is the only credential, and the body
 *    is untrusted text plus an untrusted file.
 *  - **The host** (`/api/rooms/:code/colleague/...`). Authenticated with the room session token and
 *    restricted to seat 0.
 *  - **The photo blob** (`/api/colleague/photo/:key`). Served back only to a caller that proves
 *    membership in the owning room, because the photos are of real colleagues.
 */

/**
 * The slice of Fastify these routes touch.
 *
 * `buildApp` builds its instance with a pino `Logger` type parameter, and Fastify's `RouteShorthand*
 * generics are invariant in that parameter, so no structural narrowing of the real instance will
 * assign to the base-logger version. The two methods are therefore declared with their own minimal
 * generics: the routes only use the route path, the generics, and the handler, and `buildApp` passes
 * a real instance through a single cast at the call site.
 */
export type ColleagueApp = {
  get: <T extends RouteGenericInterface>(
    path: string,
    opts: RouteShorthandOptions,
    handler: (request: FastifyRequest<T>, reply: FastifyReply) => unknown,
  ) => unknown;
  post: <T extends RouteGenericInterface>(
    path: string,
    opts: RouteShorthandOptions,
    handler: (request: FastifyRequest<T>, reply: FastifyReply) => unknown,
  ) => unknown;
};

export type ColleagueRouteOptions = {
  store: SubmissionStore;
  /** Kept warm by every mutation so the game adapter can read synchronously at deal time. */
  cache: ApprovedCache;
  /** Resolves the room a code refers to, or null. */
  findRoom: (
    code: string,
  ) => { code: string; tenantSlug: string | null; eventId: string | null } | null;
  /** Verifies a `x-session-token` and returns the member, or null. */
  seatedMember: (
    request: { headers: Record<string, string | string[] | undefined> },
    roomCode: string,
  ) => { id: string; seat: number } | null;
  now?: () => number;
  log: { warn: (obj: object, msg: string) => void };
};

/** The JSON body the submission form posts. */
type SubmitBody = {
  name: string;
  facts: string[];
  photoConsent?: boolean;
  /** A data URL (`data:image/jpeg;base64,...`) or bare base64. The mime type is not trusted. */
  photoBase64?: string;
};

/**
 * Strips a `data:` prefix if present. A client that sends a bare base64 string is accepted too, so a
 * curl-based test does not have to know the browser's exact format.
 */
export function stripDataUrl(value: string): string {
  const comma = value.indexOf(',');
  if (value.startsWith('data:') && comma > 0) return value.slice(comma + 1);
  return value;
}
/** A submission token is bound to the room's tenant + event. A room without an event gets its own. */
export function scopeOfRoom(room: {
  code: string;
  tenantSlug: string | null;
  eventId: string | null;
}): SubmissionScope {
  return {
    tenantId: room.tenantSlug ?? 'default',
    eventId: room.eventId ?? `room-${room.code}`,
  };
}

function header(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** The key layout embeds the scope so a blob can be tied back to its owner without a lookup. */
export function photoKeyFor(scope: SubmissionScope, ext = 'jpg'): string {
  return `${scope.tenantId}/${scope.eventId}/${randomUUID()}.${ext}`;
}

/** Reads a photo key back into its scope; returns null for a malformed key. */
export function scopeOfPhotoKey(key: string): SubmissionScope | null {
  const parts = key.split('/');
  if (parts.length !== 3) return null;
  const [tenantId, eventId, file] = parts;
  if (!tenantId || !eventId || !file) return null;
  // A key is only ever `<tenant>/<event>/<uuid>.<ext>`; anything with traversal segments is refused
  // before it can reach a filesystem path.
  if (parts.some((p) => p === '..' || p === '.' || p.includes('\\'))) return null;
  if (!/^[0-9a-f-]{36}\.[a-z]{3,4}$/u.test(file)) return null;
  return { tenantId, eventId };
}

/**
 * Registers the colleague routes on any Fastify instance.
 *
 * The logger type parameter uses the base logger because the app is built with a pino Logger type
 * and the two do not unify. These routes only use get/post and reply, which are identical in both.
 */
export function registerColleagueRoutes(app: ColleagueApp, opts: ColleagueRouteOptions): void {
  const now = opts.now ?? (() => Date.now());
  const { store, log, cache } = opts;

  /**
   * Issues (or rotates) the submission link for an event. Host-only: handing out the link is how a
   * colleague is invited, so it is as sensitive as the room itself.
   */
  app.post<{ Params: { code: string } }>(
    '/api/rooms/:code/colleague/link',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const room = opts.findRoom(request.params.code);
      if (!room) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND' });
      const member = opts.seatedMember(request, room.code);
      if (!member) return reply.code(401).send({ ok: false, code: 'SESSION_INVALID' });
      if (member.seat !== 0) return reply.code(403).send({ ok: false, code: 'NOT_ALLOWED' });

      const scope = scopeOfRoom(room);
      const token = randomBytes(32).toString('base64url');
      const createdAt = now();
      await store.saveToken({
        ...scope,
        tokenHash: hashToken(token),
        createdAt,
        expiresAt: createdAt + DEFAULT_TOKEN_TTL_MS,
      });
      // The raw token leaves the server exactly once, here.
      return {
        ok: true,
        token,
        path: `/submit/${token}`,
        expiresAt: createdAt + DEFAULT_TOKEN_TTL_MS,
      };
    },
  );

  /** Resolves a public token to the event it names, so the form can show what it is for. */
  app.get<{ Params: { token: string } }>(
    '/api/submit/:token',
    // A link check is cheap but not free (it walks the token list), so it is rate limited too.
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const resolved = await resolveToken(store, request.params.token, now());
      if (!resolved) return reply.code(404).send({ ok: false, code: 'TOKEN_INVALID' });
      const count = (await store.list(resolved.scope)).length;
      // Deliberately no tenant id or event name: the link holder should learn only that it works
      // and how many colleagues have already submitted.
      return { ok: true, submissions: count, expiresAt: resolved.record.expiresAt };
    },
  );

  /**
   * The submission itself.
   *
   * The body is JSON: name, facts (string[]), photoConsent (boolean), photoBase64 (optional).
   */
  app.post<{ Params: { token: string }; Body: SubmitBody }>(
    '/api/submit/:token',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      // Base64 inflates by ~4/3, and the image limit is 8 MiB, so the body cap allows for that plus
      // the text fields. Fastify's default 1 MiB body limit would reject an ordinary phone photo.
      bodyLimit: Math.ceil(IMAGE_LIMITS.maxBytes * 1.4) + 16 * 1024,
      schema: {
        body: {
          type: 'object',
          required: ['name', 'facts'],
          properties: {
            name: { type: 'string', maxLength: 200 },
            facts: { type: 'array', items: { type: 'string' }, maxItems: 10 },
            photoConsent: { type: 'boolean' },
            photoBase64: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const resolved = await resolveToken(store, request.params.token, now());
      if (!resolved) return reply.code(404).send({ ok: false, code: 'TOKEN_INVALID' });
      const { scope } = resolved;
      const body = request.body;

      // Text fields: the same validator the game uses, so "3 facts, 100 chars each" is defined once.
      let parsed: { name: string; facts: string[] };
      try {
        parsed = colleague.parseSubmission({ name: body.name, facts: body.facts });
      } catch (error) {
        return reply
          .code(400)
          .send({ ok: false, code: 'INVALID_SUBMISSION', message: messageOf(error) });
      }

      // Consent is checked before the photo is touched, so a non-consenting submission never
      // produces a stored file at all - the photo is not "uploaded but hidden", it does not exist.
      const photoConsent = body.photoConsent === true;
      let photoKey: string | null = null;
      const photoBase64 = body.photoBase64;
      if (typeof photoBase64 === 'string' && photoBase64.length > 0) {
        if (!photoConsent) {
          return reply.code(400).send({
            ok: false,
            code: 'CONSENT_REQUIRED',
            message: 'Tick the photo box to upload a picture, or leave the photo out.',
          });
        }
        try {
          const buffer = Buffer.from(stripDataUrl(photoBase64), 'base64');
          const processed = processImage(buffer);
          photoKey = photoKeyFor(scope);
          blobOf(store).set(photoKey, processed.bytes);
        } catch (error) {
          if (error instanceof ImageError) {
            return reply.code(400).send({ ok: false, code: error.code, message: error.message });
          }
          log.warn({ err: error }, 'colleague photo processing failed');
          return reply
            .code(400)
            .send({ ok: false, code: 'IMAGE_INVALID', message: 'That photo could not be read.' });
        }
      }

      const created = await store.create(
        { ...scope, name: parsed.name, facts: parsed.facts, photoConsent, photoKey },
        now(),
      );
      // A new submission is not playable until approved, but the queue changed: keep the cache warm
      // so the host's next start sees the right roster either way.
      await cache.refresh(store, scope);
      return { ok: true, id: created.id };
    },
  );

  /** Host view: every live submission for the room's event. */
  app.get<{ Params: { code: string } }>(
    '/api/rooms/:code/colleague/submissions',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const room = opts.findRoom(request.params.code);
      if (!room) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND' });
      const member = opts.seatedMember(request, room.code);
      if (!member) return reply.code(401).send({ ok: false, code: 'SESSION_INVALID' });
      if (member.seat !== 0) return reply.code(403).send({ ok: false, code: 'NOT_ALLOWED' });
      const scope = scopeOfRoom(room);
      const items = await store.list(scope);
      return { ok: true, submissions: items.map(publicView) };
    },
  );

  /** Approve or remove one submission. Host-only. */
  app.post<{ Params: { code: string; id: string }; Body: { action?: string } }>(
    '/api/rooms/:code/colleague/submissions/:id',
    {
      schema: {
        body: {
          type: 'object',
          required: ['action'],
          properties: { action: { type: 'string', enum: ['approve', 'remove'] } },
        },
      },
    },
    async (request, reply) => {
      const room = opts.findRoom(request.params.code);
      if (!room) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND' });
      const member = opts.seatedMember(request, room.code);
      if (!member) return reply.code(401).send({ ok: false, code: 'SESSION_INVALID' });
      if (member.seat !== 0) return reply.code(403).send({ ok: false, code: 'NOT_ALLOWED' });

      const scope = scopeOfRoom(room);
      const action = request.body.action;
      if (action === 'approve') {
        const updated = await store.update(scope, request.params.id, { status: 'approved' });
        if (!updated) return reply.code(404).send({ ok: false, code: 'NOT_FOUND' });
        // Approval is what makes a colleague playable.
        await cache.refresh(store, scope);
        return { ok: true, submission: publicView(updated) };
      }
      // Removal also deletes the photo blob: "removed" must mean gone, not hidden.
      const keys = await store.delete(scope, request.params.id);
      const blobs = blobOf(store);
      for (const key of keys) blobs.delete(key);
      await cache.refresh(store, scope);
      return { ok: true, removed: true };
    },
  );

  /**
   * Serves a photo.
   *
   * The caller must prove they are seated in the room that owns the photo. The key carries the
   * scope, and the room must resolve to that same scope — so a valid session in room A cannot read a
   * photo belonging to room B even if the key leaks.
   */
  app.get<{ Params: { '*': string } }>(
    '/api/colleague/photo/*',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const key = request.params['*'];
      const scope = scopeOfPhotoKey(key);
      if (!scope) return reply.code(404).send({ ok: false, code: 'NOT_FOUND' });

      const roomCode = header(request, 'x-room-code');
      if (!roomCode) return reply.code(401).send({ ok: false, code: 'SESSION_INVALID' });
      const room = opts.findRoom(roomCode);
      if (!room) return reply.code(401).send({ ok: false, code: 'SESSION_INVALID' });
      const member = opts.seatedMember(request, room.code);
      if (!member) return reply.code(401).send({ ok: false, code: 'SESSION_INVALID' });
      const roomScope = scopeOfRoom(room);
      if (roomScope.tenantId !== scope.tenantId || roomScope.eventId !== scope.eventId) {
        // Membership in one event is not membership in another.
        return reply.code(403).send({ ok: false, code: 'NOT_ALLOWED' });
      }

      const bytes = blobOf(store).get(key);
      if (!bytes) return reply.code(404).send({ ok: false, code: 'NOT_FOUND' });
      return (
        reply
          .header('content-type', 'image/jpeg')
          // Private: a shared cache must not keep a colleague's photo.
          .header('cache-control', 'private, max-age=3600')
          .header('x-content-type-options', 'nosniff')
          .send(bytes)
      );
    },
  );
}

/**
 * A token is looked up without the caller telling us its scope: the matching record supplies the
 * tenant + event, and `verifyToken` then confirms the token against that scope. There is no path
 * where a caller-provided tenant is trusted.
 */
async function resolveToken(
  store: SubmissionStore,
  token: string,
  now: number,
): Promise<{ scope: SubmissionScope; record: { expiresAt: number } } | null> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 128) return null;
  const hash = hashToken(token);
  const all = await store.allTokens();
  for (const record of all) {
    // Cheap rejection first, then the constant-time comparison inside verifyToken.
    if (record.tokenHash !== hash) continue;
    const scope = { tenantId: record.tenantId, eventId: record.eventId };
    const result = verifyToken(token, scope, record, now);
    if (!result.ok) return null;
    return { scope, record };
  }
  return null;
}

/**
 * Photo blobs for the in-process store. A real deployment (P9) swaps this for object storage; the
 * routes only need a byte lookup and delete, so the shape stays the same.
 */
const blobs = new WeakMap<SubmissionStore, Map<string, Buffer>>();

function blobOf(store: SubmissionStore): Map<string, Buffer> {
  let map = blobs.get(store);
  if (!map) {
    map = new Map<string, Buffer>();
    blobs.set(store, map);
  }
  return map;
}

/** Test/ops hook: how many photo blobs are currently held. */
export function photoBlobCount(store: SubmissionStore): number {
  return blobOf(store).size;
}

function publicView(sub: Submission): {
  id: string;
  name: string;
  facts: string[];
  status: string;
  photoConsent: boolean;
  hasPhoto: boolean;
  photoUrl: string | null;
  createdAt: number;
} {
  return {
    id: sub.id,
    name: sub.name,
    facts: sub.facts,
    status: sub.status,
    photoConsent: sub.photoConsent,
    hasPhoto: sub.photoKey !== null,
    photoUrl: sub.photoKey === null ? null : `/api/colleague/photo/${sub.photoKey}`,
    createdAt: sub.createdAt,
  };
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) {
    // Zod's error message is a JSON blob; the first issue's message is the human-readable part.
    try {
      const issues = JSON.parse(error.message) as { message?: string }[];
      const first = issues[0]?.message;
      if (first) return first;
    } catch {
      // Not JSON: fall through to the raw message.
    }
    return error.message;
  }
  return 'That submission could not be used.';
}

/** Exposed so tests can assert the reply shape without importing Fastify internals. */
export type { FastifyReply };
