import { randomBytes } from 'node:crypto';

import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import Fastify, { type FastifyInstance } from 'fastify';

import { registerAdminRoutes, type AdminContextWithReset } from '../src/admin/routes.js';
import { ResetService, type EmailAdapter } from '../src/auth/reset.js';
import { AuthService, type AccessClaims } from '../src/auth/service.js';
import { PgliteDb } from '../src/db/db.js';
import { createEvent } from '../src/db/events.js';
import { finishSession, startSession } from '../src/db/results.js';
import { asTenantId, createTenant, type TenantId } from '../src/db/tenants.js';
import { createUser } from '../src/db/users.js';

/**
 * Fixtures for the admin API tests (P9).
 *
 * A real Fastify instance over an in-memory PGlite database, with the real routes, the real auth
 * service and real Argon2 hashes. `inject` exercises the same code path as a network request without
 * binding a port, so these tests are fast and cannot collide with an E2E server.
 *
 * Named `admin-fixture` rather than `harness` because `test/harness.ts` is the socket test harness
 * from the realtime phases and is not the same thing.
 */

export type Harness = {
  app: FastifyInstance;
  db: PgliteDb;
  tenantId: TenantId;
  tenantSlug: string;
  userId: string;
  email: string;
  password: string;
  /** Signs in and returns an Authorization header value. */
  asOwner: () => Promise<{ authorization: string }>;
  /** A second tenant with its own owner, for cross-tenant tests. */
  other: () => Promise<{ tenantId: TenantId; auth: { authorization: string } }>;
  emails: CaptureEmail;
  close: () => Promise<void>;
};

const log = {
  level: 'silent',
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  fatal: () => undefined,
  trace: () => undefined,
  child: () => log,
} as never;

const JWT_SECRET = 'test-secret-not-a-real-one';

/** Captures reset links so a test can complete the flow. */
export class CaptureEmail implements EmailAdapter {
  readonly sent: { to: string; url: string }[] = [];

  sendPasswordReset(to: string, url: string): Promise<void> {
    this.sent.push({ to, url });
    return Promise.resolve();
  }

  tokenOf(index = 0): string {
    const url = this.sent[index]?.url ?? '';
    return decodeURIComponent(new URL(url).searchParams.get('token') ?? '');
  }
}

export async function buildHarness(): Promise<Harness> {
  const db = new PgliteDb({ log });
  await db.migrate();
  const app = Fastify({ logger: false });
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });

  const signAccess = (claims: AccessClaims): string => app.jwt.sign(claims, { expiresIn: '15m' });
  const verifyAccess = (token: string): Promise<AccessClaims | null> => {
    try {
      return Promise.resolve(app.jwt.verify<AccessClaims>(token));
    } catch {
      return Promise.resolve(null);
    }
  };

  const auth = new AuthService({ db, signAccess, verifyAccess });
  const emails = new CaptureEmail();
  const reset = new ResetService({ db, email: emails, webUrl: 'https://admin.test', log });
  const ctx: AdminContextWithReset = { db, auth, reset, secureCookies: false, version: 'test' };
  registerAdminRoutes(app, ctx);
  await app.ready();

  const suffix = randomBytes(3).toString('hex');
  const tenantSlug = `acme-${suffix}`;
  const tenant = await createTenant(db, { slug: tenantSlug, name: 'Acme' });
  const tenantId = asTenantId(tenant.id);
  const email = `owner-${suffix}@acme.test`;
  const password = 'correct horse battery';
  const user = await createUser(db, tenantId, {
    email,
    password,
    displayName: 'Owner',
    role: 'owner',
  });

  const signIn = async (
    slug: string,
    mail: string,
    pass: string,
  ): Promise<{ authorization: string }> => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { tenantSlug: slug, email: mail, password: pass },
    });
    const body = response.json<{ accessToken?: string }>();
    return { authorization: `Bearer ${body.accessToken ?? ''}` };
  };

  let otherCache: { tenantId: TenantId; auth: { authorization: string } } | null = null;

  return {
    app,
    db,
    tenantId,
    tenantSlug,
    userId: user.id,
    email,
    password,
    emails,
    asOwner: () => signIn(tenantSlug, email, password),
    other: async () => {
      if (otherCache) return otherCache;
      const slug = `globex-${suffix}`;
      const row = await createTenant(db, { slug, name: 'Globex' });
      const id = asTenantId(row.id);
      const otherEmail = `owner-${slug}@globex.test`;
      await createUser(db, id, {
        email: otherEmail,
        password,
        displayName: 'Other Owner',
        role: 'owner',
      });
      otherCache = { tenantId: id, auth: await signIn(slug, otherEmail, password) };
      return otherCache;
    },
    close: async () => {
      await app.close();
      await db.close();
    },
  };
}

/** Creates a finished game session with results, for the reporting tests. */
export async function seedFinishedGame(
  harness: Harness,
  opts: { gameId: string; scores: number[]; eventId?: string | null },
): Promise<string> {
  const started = await startSession(harness.db, harness.tenantId, {
    eventId: opts.eventId ?? null,
    roomCode: Math.random().toString(36).slice(2, 6).toUpperCase(),
    gameId: opts.gameId,
    playerCount: opts.scores.length,
    startedAt: new Date(),
  });
  await finishSession(harness.db, harness.tenantId, {
    sessionId: started.id,
    finishedAt: new Date(),
    results: opts.scores.map((score, index) => ({
      playerId: `p${String(index + 1)}`,
      displayName: `Player ${String(index + 1)}`,
      team: null,
      score,
      rank: index + 1,
    })),
  });
  return started.id;
}

export async function seedEvent(harness: Harness): Promise<string> {
  const row = await createEvent(harness.db, harness.tenantId, {
    slug: `ev-${randomBytes(3).toString('hex')}`,
    title: 'Quarterly Kickoff',
    scheduledAt: new Date('2026-04-01T10:00:00Z'),
    games: [{ gameId: 'trivia', config: { questionCount: 5 }, packId: null }],
    createdBy: harness.userId,
  });
  return row.id;
}
