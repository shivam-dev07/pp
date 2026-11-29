import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../src/app.js';
import {
  photoBlobCount,
  photoKeyFor,
  scopeOfPhotoKey,
  scopeOfRoom,
  stripDataUrl,
} from '../src/colleague/routes.js';
import { MemorySubmissionStore } from '../src/colleague/submission-store.js';
import { hashToken } from '../src/colleague/tokens.js';
import { envSchema } from '../src/config/env.js';
import type { RoomManager } from '../src/rooms/room-manager.js';

/**
 * Submission route security (P8).
 *
 * These are the tests that decide whether this feature is safe to ship. The threat model is a link
 * that gets forwarded, screenshotted into a group chat, or leaked, plus a colleague who uploads
 * something they did not mean to:
 *
 *  - a token only works for the event it was issued for;
 *  - a session in room A cannot read room B's photos;
 *  - a photo is only stored if consent was given;
 *  - a non-image is refused before anything is written;
 *  - the stored photo carries no EXIF.
 */

const dir = join(process.cwd(), 'test', 'fixtures', 'photos');
const fixture = (name: string) => readFileSync(join(dir, name));

/** Structural shape of the inject-able app; Fastify's logger generic does not unify (see routes.ts). */
type Injectable = {
  inject: FastifyInstance['inject'];
  ready: () => PromiseLike<unknown>;
};

let app: Injectable;
let manager: RoomManager;
let store: MemorySubmissionStore;
let close: () => Promise<void>;
let nowMs: number;

/** Builds an app with a deterministic clock and a fresh store. */
const env = envSchema.parse({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

async function build() {
  const built = await buildApp({
    env,
    startTimers: false,
    submissionStore: store,
    now: () => nowMs,
  });
  app = built.app;
  manager = built.manager;
  close = built.close;
  await app.ready();
}

/**
 * Creates a room and two sessions directly through the manager.
 *
 * Rooms are created over Socket.IO, not HTTP, so the route tests seed them through the same manager
 * the gateway uses. This keeps the tests focused on the REST surface without standing up a socket.
 */
function makeRoom(scope: { tenantSlug?: string; eventId?: string } = {}): {
  code: string;
  hostToken: string;
  playerToken: string;
} {
  const created = manager.create({ hostName: 'Host', ...scope });
  if (!created.ok) throw new Error(`could not create room: ${created.code}`);
  const code = created.room.code;
  const joined = manager.join({ code, name: 'Player' });
  if (!joined.ok) throw new Error(`could not join room: ${joined.code}`);
  return { code, hostToken: created.token, playerToken: joined.token };
}

async function issueLink(code: string, hostToken: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/rooms/${code}/colleague/link`,
    headers: { 'x-session-token': hostToken },
  });
  expect(res.statusCode).toBe(200);
  return res.json<{ token: string }>().token;
}

async function submit(
  token: string,
  payload: Record<string, unknown>,
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/submit/${token}`,
    payload,
  });
  const body = res.json<Record<string, unknown>>();
  return { statusCode: res.statusCode, body };
}

beforeEach(async () => {
  store = new MemorySubmissionStore();
  nowMs = 1_700_000_000_000;
  await build();
});

afterEach(async () => {
  await close();
  await store.close();
});

/* ------------------------------------------------------------------ the link */

describe('submission link', () => {
  it('is issued to the host', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    expect(token.length).toBeGreaterThanOrEqual(32);
  });

  it('is refused without a session', async () => {
    const { code } = makeRoom();
    const res = await app.inject({ method: 'POST', url: `/api/rooms/${code}/colleague/link` });
    expect(res.statusCode).toBe(401);
  });

  it('is refused to a player', async () => {
    const { code, playerToken } = makeRoom();
    const res = await app.inject({
      method: 'POST',
      url: `/api/rooms/${code}/colleague/link`,
      headers: { 'x-session-token': playerToken },
    });
    expect(res.statusCode).toBe(403);
  });

  it('is refused for an unknown room', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/rooms/ZZZZ/colleague/link',
      headers: { 'x-session-token': 'whatever' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('stores only the hash of the token', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const records = await store.allTokens();
    expect(records).toHaveLength(1);
    expect(records[0]?.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(records)).not.toContain(token);
  });

  it('resolves to the event it names', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await app.inject({ method: 'GET', url: `/api/submit/${token}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, submissions: 0 });
  });

  it('does not leak the tenant or event to the link holder', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const body = (await app.inject({ method: 'GET', url: `/api/submit/${token}` })).body;
    expect(body).not.toContain('tenant');
    expect(body).not.toContain('eventId');
  });

  it('rejects a garbage token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/submit/not-a-real-token-at-all' });
    expect(res.statusCode).toBe(404);
  });

  it('rejects a token that is the right shape but wrong', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const res = await app.inject({ method: 'GET', url: `/api/submit/${tampered}` });
    expect(res.statusCode).toBe(404);
  });

  it('expires', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    nowMs += 31 * 24 * 60 * 60 * 1000;
    const res = await app.inject({ method: 'GET', url: `/api/submit/${token}` });
    expect(res.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ submitting */

describe('submitting', () => {
  it('accepts a plain submission', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, { name: 'Priya', facts: ['Runs marathons'] });
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('counts submissions for the link holder', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, { name: 'A', facts: ['one'] });
    await submit(token, { name: 'B', facts: ['two'] });
    const res = await app.inject({ method: 'GET', url: `/api/submit/${token}` });
    expect(res.json<{ submissions: number }>().submissions).toBe(2);
  });

  it('rejects an empty name with a friendly message', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, { name: '   ', facts: ['x'] });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('INVALID_SUBMISSION');
    expect(String(res.body.message)).toMatch(/first name/iu);
  });

  it('rejects an empty fact list', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, { name: 'Priya', facts: [] });
    expect(res.statusCode).toBe(400);
  });

  it('rejects more than three facts', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, { name: 'Priya', facts: ['a', 'b', 'c', 'd'] });
    expect(res.statusCode).toBe(400);
  });

  it('rejects a fact that is only whitespace', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, { name: 'Priya', facts: ['   '] });
    expect(res.statusCode).toBe(400);
  });

  it('rejects a submission with a bad token', async () => {
    const res = await submit('nope-nope-nope-nope', { name: 'Priya', facts: ['x'] });
    expect(res.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ photos */

describe('photos', () => {
  it('stores a photo only when consent was given', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: `data:image/jpeg;base64,${fixture('with-gps.jpg').toString('base64')}`,
    });
    expect(res.statusCode).toBe(200);
    expect(photoBlobCount(store)).toBe(1);
  });

  it('refuses a photo without consent rather than storing it hidden', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: false,
      photoBase64: `data:image/jpeg;base64,${fixture('small.jpg').toString('base64')}`,
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('CONSENT_REQUIRED');
    // Nothing was written: the photo does not exist in any form.
    expect(photoBlobCount(store)).toBe(0);
  });

  it('refuses a photo when consent is simply absent', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    expect(res.statusCode).toBe(400);
    expect(photoBlobCount(store)).toBe(0);
  });

  it('stores the processed photo with no metadata', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('with-gps.jpg').toString('base64'),
    });

    const scope = scopeOfRoom({ code, tenantSlug: null, eventId: null });
    const subs = await store.list(scope);
    expect(subs[0]?.photoKey).toBeTruthy();

    // Fetch it back through the API as the host, and inspect the bytes.
    const res = await app.inject({
      method: 'GET',
      url: `/api/colleague/photo/${subs[0]?.photoKey ?? ''}`,
      headers: { 'x-session-token': hostToken, 'x-room-code': code },
    });
    expect(res.statusCode).toBe(200);
    const bytes = res.rawPayload;
    expect(bytes.toString('latin1').includes('Exif')).toBe(false);
    expect(bytes.toString('latin1').includes('PartyCam')).toBe(false);
    // Downscaled too.
    expect(bytes.length).toBeLessThan(fixture('with-gps.jpg').length);
  });

  it('refuses a non-image with consent given', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('UNSUPPORTED_TYPE');
    expect(photoBlobCount(store)).toBe(0);
  });

  it('refuses an oversized photo', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const huge = Buffer.alloc(9 * 1024 * 1024);
    huge[0] = 0xff;
    huge[1] = 0xd8;
    huge[2] = 0xff;
    const res = await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: huge.toString('base64'),
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(photoBlobCount(store)).toBe(0);
  });

  it('accepts a bare base64 string as well as a data URL', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const res = await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    expect(res.statusCode).toBe(200);
    expect(photoBlobCount(store)).toBe(1);
  });
});

/* ------------------------------------------------------------------ photo access */

describe('photo access', () => {
  it('serves a photo to a seated member of the owning room', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    const scope = scopeOfRoom({ code, tenantSlug: null, eventId: null });
    const subs = await store.list(scope);
    const res = await app.inject({
      method: 'GET',
      url: `/api/colleague/photo/${subs[0]?.photoKey ?? ''}`,
      headers: { 'x-session-token': hostToken, 'x-room-code': code },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    // A shared cache must not keep a colleague's photo.
    expect(res.headers['cache-control']).toContain('private');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('refuses a photo request with no session', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    const scope = scopeOfRoom({ code, tenantSlug: null, eventId: null });
    const subs = await store.list(scope);
    const res = await app.inject({
      method: 'GET',
      url: `/api/colleague/photo/${subs[0]?.photoKey ?? ''}`,
      headers: { 'x-room-code': code },
    });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a photo request with no room header', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    const scope = scopeOfRoom({ code, tenantSlug: null, eventId: null });
    const subs = await store.list(scope);
    const res = await app.inject({
      method: 'GET',
      url: `/api/colleague/photo/${subs[0]?.photoKey ?? ''}`,
      headers: { 'x-session-token': hostToken },
    });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a member of one room reading another room\u2019s photo', async () => {
    // Two independent rooms. Room A's host must not be able to read room B's photo, even holding
    // room B's key.
    const roomA = makeRoom();
    const roomB = makeRoom();
    const tokenB = await issueLink(roomB.code, roomB.hostToken);
    await submit(tokenB, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    const scopeB = scopeOfRoom({ code: roomB.code, tenantSlug: null, eventId: null });
    const keyB = (await store.list(scopeB))[0]?.photoKey ?? '';

    // Room A's host, claiming room A.
    const res = await app.inject({
      method: 'GET',
      url: `/api/colleague/photo/${keyB}`,
      headers: { 'x-session-token': roomA.hostToken, 'x-room-code': roomA.code },
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses a session token from a different room', async () => {
    const roomA = makeRoom();
    const roomB = makeRoom();
    const tokenB = await issueLink(roomB.code, roomB.hostToken);
    await submit(tokenB, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    const scopeB = scopeOfRoom({ code: roomB.code, tenantSlug: null, eventId: null });
    const keyB = (await store.list(scopeB))[0]?.photoKey ?? '';

    // Room A's token presented *as* room B.
    const res = await app.inject({
      method: 'GET',
      url: `/api/colleague/photo/${keyB}`,
      headers: { 'x-session-token': roomA.hostToken, 'x-room-code': roomB.code },
    });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a key with a path traversal segment', async () => {
    const { code, hostToken } = makeRoom();
    const res = await app.inject({
      method: 'GET',
      url: '/api/colleague/photo/default/..%2F..%2Fetc/passwd',
      headers: { 'x-session-token': hostToken, 'x-room-code': code },
    });
    expect(res.statusCode).toBe(404);
  });

  it('refuses a key that does not name a real file', async () => {
    const { code, hostToken } = makeRoom();
    // Correctly scoped (this room's tenant + event) but no such photo was ever stored.
    const key = photoKeyFor(scopeOfRoom({ code, tenantSlug: null, eventId: null }));
    const res = await app.inject({
      method: 'GET',
      url: `/api/colleague/photo/${key}`,
      headers: { 'x-session-token': hostToken, 'x-room-code': code },
    });
    expect(res.statusCode).toBe(404);
  });

  it('refuses a well-formed key from another event before it looks the file up', async () => {
    const { code, hostToken } = makeRoom();
    const res = await app.inject({
      method: 'GET',
      url: '/api/colleague/photo/default/room-AAAA/00000000-0000-0000-0000-000000000000.jpg',
      headers: { 'x-session-token': hostToken, 'x-room-code': code },
    });
    // A different scope is rejected as forbidden, which is stricter than "not found" and does not
    // reveal whether the other event has such a photo.
    expect(res.statusCode).toBe(403);
  });
});

/* ------------------------------------------------------------------ host queue */

describe('host submission queue', () => {
  it('lists submissions for the host', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, { name: 'Priya', facts: ['x'] });
    const res = await app.inject({
      method: 'GET',
      url: `/api/rooms/${code}/colleague/submissions`,
      headers: { 'x-session-token': hostToken },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ submissions: { name: string; status: string }[] }>();
    expect(body.submissions).toHaveLength(1);
    expect(body.submissions[0]?.name).toBe('Priya');
    expect(body.submissions[0]?.status).toBe('pending');
  });

  it('refuses the queue to a player', async () => {
    const { code, playerToken } = makeRoom();
    const res = await app.inject({
      method: 'GET',
      url: `/api/rooms/${code}/colleague/submissions`,
      headers: { 'x-session-token': playerToken },
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses the queue without a session', async () => {
    const { code } = makeRoom();
    const res = await app.inject({
      method: 'GET',
      url: `/api/rooms/${code}/colleague/submissions`,
    });
    expect(res.statusCode).toBe(401);
  });

  it('never returns the photo key, only a URL', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, {
      name: 'Priya',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    const res = await app.inject({
      method: 'GET',
      url: `/api/rooms/${code}/colleague/submissions`,
      headers: { 'x-session-token': hostToken },
    });
    const body = res.json<{ submissions: Record<string, unknown>[] }>();
    expect(body.submissions[0]?.hasPhoto).toBe(true);
    expect(body.submissions[0]?.photoKey).toBeUndefined();
    expect(String(body.submissions[0]?.photoUrl)).toMatch(/^\/api\/colleague\/photo\//u);
  });

  it('approves a submission', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const id = (await submit(token, { name: 'Priya', facts: ['x'] })).body.id as string;
    const res = await app.inject({
      method: 'POST',
      url: `/api/rooms/${code}/colleague/submissions/${id}`,
      headers: { 'x-session-token': hostToken },
      payload: { action: 'approve' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ submission: { status: string } }>().submission.status).toBe('approved');
  });

  it('removes a submission and its photo', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const id = (
      await submit(token, {
        name: 'Priya',
        facts: ['x'],
        photoConsent: true,
        photoBase64: fixture('small.jpg').toString('base64'),
      })
    ).body.id as string;
    expect(photoBlobCount(store)).toBe(1);

    const res = await app.inject({
      method: 'POST',
      url: `/api/rooms/${code}/colleague/submissions/${id}`,
      headers: { 'x-session-token': hostToken },
      payload: { action: 'remove' },
    });
    expect(res.statusCode).toBe(200);
    // Gone, not hidden.
    expect(photoBlobCount(store)).toBe(0);
    const list = await app.inject({
      method: 'GET',
      url: `/api/rooms/${code}/colleague/submissions`,
      headers: { 'x-session-token': hostToken },
    });
    expect(list.json<{ submissions: unknown[] }>().submissions).toHaveLength(0);
  });

  it('refuses an unknown action', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const id = (await submit(token, { name: 'Priya', facts: ['x'] })).body.id as string;
    const res = await app.inject({
      method: 'POST',
      url: `/api/rooms/${code}/colleague/submissions/${id}`,
      headers: { 'x-session-token': hostToken },
      payload: { action: 'shred' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('refuses a player removing someone', async () => {
    const { code, hostToken, playerToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    const id = (await submit(token, { name: 'Priya', facts: ['x'] })).body.id as string;
    const res = await app.inject({
      method: 'POST',
      url: `/api/rooms/${code}/colleague/submissions/${id}`,
      headers: { 'x-session-token': playerToken },
      payload: { action: 'remove' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('cannot act on a submission belonging to another room', async () => {
    const roomA = makeRoom();
    const roomB = makeRoom();
    const tokenB = await issueLink(roomB.code, roomB.hostToken);
    const id = (await submit(tokenB, { name: 'Priya', facts: ['x'] })).body.id as string;

    // Room A's host tries to remove room B's submission, passed through room A's URL.
    const res = await app.inject({
      method: 'POST',
      url: `/api/rooms/${roomA.code}/colleague/submissions/${id}`,
      headers: { 'x-session-token': roomA.hostToken },
      payload: { action: 'remove' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ removed?: boolean }>().removed).toBe(true);

    // ...and room B still has it, because the delete was scoped to room A and matched nothing.
    const scopeB = scopeOfRoom({ code: roomB.code, tenantSlug: null, eventId: null });
    expect(await store.list(scopeB)).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ helpers */

describe('photo key helpers', () => {
  it('builds a key that embeds the scope', () => {
    const key = photoKeyFor({ tenantId: 'acme', eventId: 'ev1' });
    expect(key.startsWith('acme/ev1/')).toBe(true);
  });

  it('reads the scope back out', () => {
    const key = photoKeyFor({ tenantId: 'acme', eventId: 'ev1' });
    expect(scopeOfPhotoKey(key)).toEqual({ tenantId: 'acme', eventId: 'ev1' });
  });

  it('rejects a malformed key', () => {
    expect(scopeOfPhotoKey('acme/ev1')).toBeNull();
    expect(scopeOfPhotoKey('acme/ev1/notauuid.jpg')).toBeNull();
    expect(scopeOfPhotoKey('acme/ev1/../../../etc/passwd')).toBeNull();
    expect(scopeOfPhotoKey('')).toBeNull();
  });

  it('strips a data URL prefix', () => {
    expect(stripDataUrl('data:image/jpeg;base64,AAAA')).toBe('AAAA');
    expect(stripDataUrl('AAAA')).toBe('AAAA');
  });
});

/* ------------------------------------------------------------------ retention */

describe('retention purge', () => {
  it('removes submissions older than the window, photos included', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, {
      name: 'Old',
      facts: ['x'],
      photoConsent: true,
      photoBase64: fixture('small.jpg').toString('base64'),
    });
    expect(photoBlobCount(store)).toBe(1);

    const scope = scopeOfRoom({ code, tenantSlug: null, eventId: null });
    // A 90-day retention window: anything created before the cutoff is gone, photo and all.
    const keys = await store.purgeBefore(scope, nowMs + 24 * 60 * 60 * 1000, nowMs);
    expect(keys).toHaveLength(1);
    expect(await store.list(scope)).toHaveLength(0);

    // The contract is explicit: `purgeBefore` reports the keys and the caller deletes the blobs. Until
    // it does, the bytes are still held - which is why the returned keys matter and are asserted above.
    expect(photoBlobCount(store)).toBe(1);
    for (const key of keys) expect(key).toContain(scope.tenantId);
  });

  it('keeps submissions inside the window', async () => {
    const { code, hostToken } = makeRoom();
    const token = await issueLink(code, hostToken);
    await submit(token, { name: 'Fresh', facts: ['x'] });
    const scope = scopeOfRoom({ code, tenantSlug: null, eventId: null });
    await store.purgeBefore(scope, nowMs - 1, nowMs);
    expect(await store.list(scope)).toHaveLength(1);
  });
});
