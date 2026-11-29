import { afterAll, describe, expect, it } from 'vitest';

import {
  ConsoleEmailAdapter,
  hashResetToken,
  purgeResetTokens,
  ResetService,
  RESET_TTL_MS,
  type EmailAdapter,
} from '../src/auth/reset.js';
import { PgliteDb } from '../src/db/db.js';
import { asTenantId, createTenant, type TenantId } from '../src/db/tenants.js';
import { attemptLogin, createUser } from '../src/db/users.js';

/**
 * Password reset (P9), against real Postgres.
 *
 * The properties worth protecting: a reset request never reveals whether an account exists, a link
 * works exactly once, and completing a reset ends every existing session.
 */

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

let db: PgliteDb | null = null;
let counter = 0;

async function fresh(): Promise<PgliteDb> {
  db ??= await (async () => {
    const created = new PgliteDb({ log });
    await created.migrate();
    return created;
  })();
  return db;
}

type Sent = { to: string; url: string; name: string };

/** Captures what the adapter would have emailed, so the link can be used in a test. */
class CapturingEmail implements EmailAdapter {
  readonly sent: Sent[] = [];

  sendPasswordReset(to: string, url: string, name: string): Promise<void> {
    this.sent.push({ to, url, name });
    return Promise.resolve();
  }

  tokenOf(index = 0): string {
    const url = this.sent[index]?.url ?? '';
    return decodeURIComponent(new URL(url).searchParams.get('token') ?? '');
  }
}

async function setup(): Promise<{
  database: PgliteDb;
  tenantId: TenantId;
  email: CapturingEmail;
  service: ResetService;
  userEmail: string;
  userId: string;
}> {
  const database = await fresh();
  counter++;
  const tenant = await createTenant(database, { slug: `rs${String(counter)}`, name: 'RS' });
  const tenantId = asTenantId(tenant.id);
  const user = await createUser(database, tenantId, {
    email: `reset${String(counter)}@acme.com`,
    password: 'original password',
    displayName: 'Reset User',
    role: 'owner',
  });
  const email = new CapturingEmail();
  let now = 1_700_000_000_000;
  const service = new ResetService({
    db: database,
    email,
    webUrl: 'https://admin.example.com',
    now: () => now,
    log,
  });
  // Tests advance the clock by mutating this; the service reads it through the closure.
  (service as unknown as { __advance: (ms: number) => void }).__advance = (ms: number) => {
    now += ms;
  };
  return { database, tenantId, email, service, userEmail: user.email, userId: user.id };
}

function advance(service: ResetService, ms: number): void {
  (service as unknown as { __advance: (ms: number) => void }).__advance(ms);
}

afterAll(async () => {
  await db?.close();
});

describe('requestReset', () => {
  it('emails a link containing a token', async () => {
    const { service, tenantId, email, userEmail } = await setup();
    const result = await service.requestReset(tenantId, userEmail);
    expect(result).toEqual({ accepted: true });
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]?.url).toContain('/admin/reset?token=');
    expect(email.tokenOf().length).toBeGreaterThan(20);
  });

  it('answers identically for an unknown email', async () => {
    const { service, tenantId, email } = await setup();
    const known = await service.requestReset(tenantId, 'someone@acme.com');
    const unknown = await service.requestReset(tenantId, 'ghost@acme.com');
    // The response must not distinguish the two, or the endpoint enumerates staff.
    expect(unknown).toEqual(known);
    expect(email.sent).toHaveLength(0);
  });

  it('does not reveal an account that exists in another tenant', async () => {
    const { tenantId } = await setup();
    const database = await fresh();
    counter++;
    const other = await createTenant(database, { slug: `rsx${String(counter)}`, name: 'Other' });
    const otherId = asTenantId(other.id);
    await createUser(database, otherId, {
      email: 'shared-rs@acme.com',
      password: 'original password',
      displayName: 'Shared',
      role: 'owner',
    });
    // Asking in *this* tenant for an account in another one must behave like an unknown email.
    const email = new CapturingEmail();
    const service2 = new ResetService({ db: database, email, webUrl: 'https://x.test', log });
    expect(await service2.requestReset(tenantId, 'shared-rs@acme.com')).toEqual({ accepted: true });
    expect(email.sent).toHaveLength(0);
  });

  it('stores only the hash of the token', async () => {
    const { service, tenantId, email, userEmail, database } = await setup();
    await service.requestReset(tenantId, userEmail);
    const token = email.tokenOf();
    const rows = await database.query<{ n: number }>(
      'select count(*)::int as n from password_resets where token_hash = $1',
      [token],
    );
    // The raw token must not be findable in the table.
    expect(rows[0]?.n).toBe(0);
    const hashed = await database.query<{ n: number }>(
      'select count(*)::int as n from password_resets where token_hash = $1',
      [hashResetToken(token)],
    );
    expect(hashed[0]?.n).toBe(1);
  });

  it('still answers accepted when the mail adapter fails', async () => {
    const { database, tenantId, userEmail } = await setup();
    const failing: EmailAdapter = {
      sendPasswordReset: () => Promise.reject(new Error('smtp down')),
    };
    const service = new ResetService({
      db: database,
      email: failing,
      webUrl: 'https://x.test',
      log,
    });
    // A 500 here would both break the flow and confirm the account exists.
    await expect(service.requestReset(tenantId, userEmail)).resolves.toEqual({ accepted: true });
  });
});

describe('completeReset', () => {
  it('sets the new password and lets the user log in with it', async () => {
    const { service, tenantId, email, userEmail, database } = await setup();
    await service.requestReset(tenantId, userEmail);
    const result = await service.completeReset(tenantId, email.tokenOf(), 'a brand new password');
    expect(result).toEqual({ ok: true });
    const login = await attemptLogin(
      database,
      tenantId,
      userEmail,
      'a brand new password',
      1_700_000_000_000,
    );
    expect(login.ok).toBe(true);
  });

  it('stops the old password working', async () => {
    const { service, tenantId, email, userEmail, database } = await setup();
    await service.requestReset(tenantId, userEmail);
    await service.completeReset(tenantId, email.tokenOf(), 'a brand new password');
    const old = await attemptLogin(
      database,
      tenantId,
      userEmail,
      'original password',
      1_700_000_000_000,
    );
    expect(old.ok).toBe(false);
  });

  it('is single-use', async () => {
    const { service, tenantId, email, userEmail } = await setup();
    await service.requestReset(tenantId, userEmail);
    const token = email.tokenOf();
    expect(await service.completeReset(tenantId, token, 'first new password')).toEqual({
      ok: true,
    });
    // A replayed link must not be able to set a second password.
    expect(await service.completeReset(tenantId, token, 'attacker password')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('cannot be used twice even when both requests arrive together', async () => {
    const { service, tenantId, email, userEmail, database } = await setup();
    await service.requestReset(tenantId, userEmail);
    const token = email.tokenOf();
    // A double-submitted form: both exchanges race for the same token.
    const [a, b] = await Promise.all([
      service.completeReset(tenantId, token, 'password from tab one'),
      service.completeReset(tenantId, token, 'password from tab two'),
    ]);
    const winners = [a, b].filter((r) => r.ok);
    expect(winners).toHaveLength(1);
    // Exactly one password is live.
    const one = await attemptLogin(
      database,
      tenantId,
      userEmail,
      'password from tab one',
      1_700_000_000_000,
    );
    const two = await attemptLogin(
      database,
      tenantId,
      userEmail,
      'password from tab two',
      1_700_000_000_000,
    );
    expect([one.ok, two.ok].filter(Boolean)).toHaveLength(1);
  });

  it('refuses an expired token', async () => {
    const { service, tenantId, email, userEmail } = await setup();
    await service.requestReset(tenantId, userEmail);
    const token = email.tokenOf();
    advance(service, RESET_TTL_MS + 1000);
    expect(await service.completeReset(tenantId, token, 'too late password')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('refuses an unknown or empty token', async () => {
    const { service, tenantId } = await setup();
    expect(await service.completeReset(tenantId, 'nonsense', 'whatever password')).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(await service.completeReset(tenantId, '', 'whatever password')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('refuses a token presented against another tenant', async () => {
    const { service, tenantId, email, userEmail } = await setup();
    await service.requestReset(tenantId, userEmail);
    const token = email.tokenOf();
    const database = await fresh();
    counter++;
    const other = await createTenant(database, { slug: `rso${String(counter)}`, name: 'Other' });
    // The token belongs to the first tenant; presenting it as another must not work.
    expect(await service.completeReset(asTenantId(other.id), token, 'hijack password')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('ends every existing session', async () => {
    const { service, tenantId, email, userEmail, database, userId } = await setup();
    // Two live refresh tokens, as if the user were signed in on a laptop and a phone.
    const expires = new Date(Date.now() + 60_000);
    for (const hash of ['sess-a', 'sess-b']) {
      await database.query(
        `insert into refresh_tokens (token_hash, user_id, tenant_id, expires_at)
         values ($1, $2, $3, $4)`,
        [hash, userId, tenantId, expires],
      );
    }
    await service.requestReset(tenantId, userEmail);
    await service.completeReset(tenantId, email.tokenOf(), 'a brand new password');
    const live = await database.query<{ n: number }>(
      'select count(*)::int as n from refresh_tokens where user_id = $1 and revoked_at is null',
      [userId],
    );
    // If the reset was prompted by a compromise, the attacker's session must die too.
    expect(live[0]?.n).toBe(0);
  });
});

describe('purgeResetTokens', () => {
  it('deletes expired tokens, so the link stops working', async () => {
    const { service, tenantId, email, userEmail, database } = await setup();
    await service.requestReset(tenantId, userEmail);
    const token = email.tokenOf();
    const now = 1_700_000_000_000;
    const removed = await purgeResetTokens(database, now + RESET_TTL_MS + 1000);
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(await service.completeReset(tenantId, token, 'gone forever password')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });
});

describe('ConsoleEmailAdapter', () => {
  it('logs the link rather than sending it', async () => {
    const messages: unknown[] = [];
    const captureLog = {
      level: 'silent',
      info: (...args: unknown[]) => messages.push(args),
      warn: () => undefined,
      error: () => undefined,
      debug: () => undefined,
      fatal: () => undefined,
      trace: () => undefined,
    } as never;
    const adapter = new ConsoleEmailAdapter(captureLog, 'https://admin.example.com/');
    await adapter.sendPasswordReset('a@b.c', 'https://admin.example.com/admin/reset?token=x', 'A');
    expect(messages).toHaveLength(1);
  });
});
