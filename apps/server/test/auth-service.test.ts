import { afterAll, describe, expect, it } from 'vitest';

import {
  AuthService,
  hashRefreshToken,
  refreshCookieOptions,
  type AccessClaims,
} from '../src/auth/service.js';
import { PG, pgCode, PgliteDb } from '../src/db/db.js';
import { asTenantId, createTenant } from '../src/db/tenants.js';
import { createUser, deleteUser, findRefreshToken, revokeAllUserTokens } from '../src/db/users.js';

/**
 * The auth service: login, rotation and revocation (P9).
 *
 * The behaviour being protected is refresh-token rotation with reuse detection. If it silently
 * regressed, every symptom — a stolen token keeps working, a logged-out device keeps refreshing —
 * would be invisible in normal use.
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

async function makeService(now = 1_700_000_000_000): Promise<{
  service: AuthService;
  tenantId: ReturnType<typeof asTenantId>;
  userId: string;
  email: string;
}> {
  const database = await fresh();
  counter++;
  const t = await createTenant(database, { slug: `auth${counter}`, name: `Auth ${counter}` });
  const tenantId = asTenantId(t.id);
  const user = await createUser(database, tenantId, {
    email: `user${counter}@acme.com`,
    password: 'correct horse battery',
    displayName: `User ${counter}`,
    role: 'owner',
  });
  const service = new AuthService({
    db: database,
    // A real signer is the JWT plugin's job; here the claim round-trip is what is under test.
    signAccess: (claims) => JSON.stringify(claims),
    verifyAccess: (token) => Promise.resolve(JSON.parse(token) as AccessClaims),
    now: () => now,
  });
  return { service, tenantId, userId: user.id, email: user.email };
}

afterAll(async () => {
  await db?.close();
});

describe('login', () => {
  it('issues an access and a refresh token', async () => {
    const { service, tenantId, email } = await makeService();
    const ok = await service.login(tenantId, email, 'correct horse battery');
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.session.accessToken.length).toBeGreaterThan(0);
    expect(ok.session.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(ok.session.principal.role).toBe('owner');
  });

  it('stores only the hash of the refresh token', async () => {
    const { service, tenantId, userId } = await makeService();
    const database = await fresh();
    const result = await service.login(
      tenantId,
      `user${String(counter)}@acme.com`,
      'correct horse battery',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The raw token must not be findable by its own value.
    expect(await findRefreshToken(database, result.session.refreshToken)).toBeNull();
    const stored = await findRefreshToken(database, hashRefreshToken(result.session.refreshToken));
    expect(stored?.userId).toBe(userId);
  });

  it('reports a wrong password as invalid without issuing tokens', async () => {
    const { service, tenantId } = await makeService();
    const result = await service.login(tenantId, `user${String(counter)}@acme.com`, 'wrong');
    expect(result).toEqual({ ok: false, reason: 'invalid' });
  });

  it('does not authenticate a user from another tenant', async () => {
    const { service } = await makeService();
    const database = await fresh();
    counter++;
    const other = await createTenant(database, { slug: `authc${counter}`, name: 'Other' });
    const result = await service.login(
      asTenantId(other.id),
      `user${String(counter)}@acme.com`,
      'correct horse battery',
    );
    // No such email in this tenant, so it is indistinguishable from a wrong password.
    expect(result).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('refresh rotation', () => {
  async function login(): Promise<{
    service: AuthService;
    tenantId: ReturnType<typeof asTenantId>;
    userId: string;
    refreshToken: string;
  }> {
    const { service, tenantId, userId } = await makeService();
    const result = await service.login(
      tenantId,
      `user${String(counter)}@acme.com`,
      'correct horse battery',
    );
    if (!result.ok) throw new Error('expected a session');
    return { service, tenantId, userId, refreshToken: result.session.refreshToken };
  }

  it('issues a new pair and marks the old token used', async () => {
    const { service, refreshToken } = await login();
    const database = await fresh();
    const rotated = await service.refresh(refreshToken);
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    expect(rotated.session.refreshToken).not.toBe(refreshToken);
    expect(
      (await findRefreshToken(database, hashRefreshToken(refreshToken)))?.usedAt,
    ).not.toBeNull();
  });

  it('links the new token to the old one', async () => {
    const { service, refreshToken } = await login();
    const database = await fresh();
    const rotated = await service.refresh(refreshToken);
    if (!rotated.ok) throw new Error('expected rotation');
    const child = await findRefreshToken(database, hashRefreshToken(rotated.session.refreshToken));
    expect(child?.parentHash).toBe(hashRefreshToken(refreshToken));
  });

  it('detects reuse and revokes the whole chain', async () => {
    const { service, refreshToken } = await login();
    const database = await fresh();
    const first = await service.refresh(refreshToken);
    if (!first.ok) throw new Error('expected rotation');
    // An attacker who captured the original token replays it after the legitimate client rotated.
    const replayed = await service.refresh(refreshToken);
    expect(replayed).toEqual({ ok: false, reason: 'reused' });
    // The legitimate client's token must also stop working: it is not knowable which party is which.
    const legitimate = await service.refresh(first.session.refreshToken);
    expect(legitimate.ok).toBe(false);
    if (legitimate.ok) return;
    expect(legitimate.reason).toBe('revoked');
    expect(
      (await findRefreshToken(database, hashRefreshToken(refreshToken)))?.revokedAt,
    ).not.toBeNull();
  });

  it('reports a missing token as missing', async () => {
    const { service } = await login();
    expect(await service.refresh(undefined)).toEqual({ ok: false, reason: 'missing' });
    expect(await service.refresh('')).toEqual({ ok: false, reason: 'missing' });
  });

  it('reports an unknown token as missing, not as invalid', async () => {
    const { service } = await login();
    // An unknown token and an absent one are the same situation from the client's point of view.
    expect(await service.refresh('a'.repeat(43))).toEqual({ ok: false, reason: 'missing' });
  });

  it('refuses an expired token', async () => {
    const database = await fresh();
    counter++;
    const t = await createTenant(database, { slug: `exp${counter}`, name: 'Exp' });
    const tenantId = asTenantId(t.id);
    const user = await createUser(database, tenantId, {
      email: `exp${counter}@acme.com`,
      password: 'correct horse battery',
      displayName: 'Exp',
      role: 'owner',
    });
    let now = 1_700_000_000_000;
    const service = new AuthService({
      db: database,
      signAccess: (c) => JSON.stringify(c),
      verifyAccess: (token) => Promise.resolve(JSON.parse(token) as AccessClaims),
      now: () => now,
      refreshTtlSeconds: 60,
    });
    const session = await service.login(tenantId, user.email, 'correct horse battery');
    if (!session.ok) throw new Error('expected a session');
    now += 61_000;
    expect(await service.refresh(session.session.refreshToken)).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('stops working the moment the user is deleted', async () => {
    const { service, tenantId, userId, refreshToken } = await login();
    const database = await fresh();
    await deleteUser(database, tenantId, userId);
    // Deleting the user cascades their refresh tokens away (`on delete cascade`), so the token is not
    // found at all. That is stronger than detecting a missing user afterwards: there is no window in
    // which a deleted account's token is still a live row.
    expect(await service.refresh(refreshToken)).toEqual({ ok: false, reason: 'missing' });
    expect(await findRefreshToken(database, hashRefreshToken(refreshToken))).toBeNull();
  });

  it('cannot have a token whose user is gone, at any layer', async () => {
    // `refresh_tokens.user_id` is a foreign key with `on delete cascade`, and the cascade plus the FK
    // together make an orphaned token impossible to create *or* to leave behind:
    //  - deleting the user takes the token with it (asserted here);
    //  - re-inserting one for a missing user is refused by the database (also asserted here).
    // The `unknown_user` branch in `refresh` is therefore defence in depth for a damaged database, not
    // a reachable application path. Pinning that here means a future schema change that drops the FK
    // shows up as a failing test rather than as a quietly reachable path.
    const database = await fresh();
    counter++;
    const t = await createTenant(database, { slug: `ghost${counter}`, name: 'Ghost' });
    const tenantId = asTenantId(t.id);
    const user = await createUser(database, tenantId, {
      email: `ghost${counter}@acme.com`,
      password: 'correct horse battery',
      displayName: 'Ghost',
      role: 'owner',
    });
    const service = new AuthService({
      db: database,
      signAccess: (c) => JSON.stringify(c),
      verifyAccess: (token) => Promise.resolve(JSON.parse(token) as AccessClaims),
      now: () => 1_700_000_000_000,
    });
    const session = await service.login(tenantId, user.email, 'correct horse battery');
    if (!session.ok) throw new Error('expected a session');
    const tokenHash = hashRefreshToken(session.session.refreshToken);
    const stored = await findRefreshToken(database, tokenHash);

    await deleteUser(database, tenantId, user.id);
    expect(await findRefreshToken(database, tokenHash)).toBeNull();
    expect(await service.refresh(session.session.refreshToken)).toEqual({
      ok: false,
      reason: 'missing',
    });

    await expect(
      database.query(
        `insert into refresh_tokens (token_hash, user_id, tenant_id, expires_at)
         values ($1, $2, $3, $4)`,
        [tokenHash, user.id, tenantId, stored?.expiresAt ?? new Date()],
      ),
    ).rejects.toSatisfy((e: unknown) => pgCode(e) === PG.FOREIGN_KEY_VIOLATION);
  });
});

describe('logout', () => {
  it('revokes the presented device only', async () => {
    const database = await fresh();
    counter++;
    const t = await createTenant(database, { slug: `lo${counter}`, name: 'LO' });
    const tenantId = asTenantId(t.id);
    const user = await createUser(database, tenantId, {
      email: `lo${counter}@acme.com`,
      password: 'correct horse battery',
      displayName: 'LO',
      role: 'owner',
    });
    const service = new AuthService({
      db: database,
      signAccess: (c) => JSON.stringify(c),
      verifyAccess: (token) => Promise.resolve(JSON.parse(token) as AccessClaims),
      now: () => 1_700_000_000_000,
    });
    const laptop = await service.login(tenantId, user.email, 'correct horse battery');
    const phone = await service.login(tenantId, user.email, 'correct horse battery');
    if (!laptop.ok || !phone.ok) throw new Error('expected sessions');

    await service.logout(laptop.session.refreshToken);
    // Logging out of one device must not sign the other one out.
    expect((await service.refresh(laptop.session.refreshToken)).ok).toBe(false);
    expect((await service.refresh(phone.session.refreshToken)).ok).toBe(true);
  });

  it('logoutEverywhere revokes every session', async () => {
    const database = await fresh();
    counter++;
    const t = await createTenant(database, { slug: `ae${counter}`, name: 'AE' });
    const tenantId = asTenantId(t.id);
    const user = await createUser(database, tenantId, {
      email: `ae${counter}@acme.com`,
      password: 'correct horse battery',
      displayName: 'AE',
      role: 'owner',
    });
    const service = new AuthService({
      db: database,
      signAccess: (c) => JSON.stringify(c),
      verifyAccess: (token) => Promise.resolve(JSON.parse(token) as AccessClaims),
      now: () => 1_700_000_000_000,
    });
    const one = await service.login(tenantId, user.email, 'correct horse battery');
    const two = await service.login(tenantId, user.email, 'correct horse battery');
    if (!one.ok || !two.ok) throw new Error('expected sessions');
    expect(await service.logoutEverywhere(tenantId, user.id)).toBeGreaterThanOrEqual(2);
    expect((await service.refresh(one.session.refreshToken)).ok).toBe(false);
    expect((await service.refresh(two.session.refreshToken)).ok).toBe(false);
  });

  it('ignores a missing token', async () => {
    const { service } = await makeService();
    await expect(service.logout(undefined)).resolves.toBeUndefined();
  });

  it("does not revoke another tenant's tokens", async () => {
    const database = await fresh();
    counter++;
    const a = await createTenant(database, { slug: `x${counter}`, name: 'X' });
    const b = await createTenant(database, { slug: `y${counter}`, name: 'Y' });
    const tenantA = asTenantId(a.id);
    const user = await createUser(database, tenantA, {
      email: `x${counter}@acme.com`,
      password: 'correct horse battery',
      displayName: 'X',
      role: 'owner',
    });
    expect(await revokeAllUserTokens(database, asTenantId(b.id), user.id)).toBe(0);
  });
});

describe('principalFor', () => {
  it('returns the current principal', async () => {
    const { service, tenantId, userId } = await makeService();
    const principal = await service.principalFor({
      sub: userId,
      tid: tenantId,
      role: 'owner',
      email: 'x@y.z',
      name: 'X',
    });
    expect(principal?.userId).toBe(userId);
    expect(principal?.tenantId).toBe(tenantId);
  });

  it('returns null once the user is gone', async () => {
    const { service, tenantId, userId } = await makeService();
    await deleteUser(await fresh(), tenantId, userId);
    expect(
      await service.principalFor({
        sub: userId,
        tid: tenantId,
        role: 'owner',
        email: 'x@y.z',
        name: 'X',
      }),
    ).toBeNull();
  });

  it('does not resolve a user id from another tenant', async () => {
    const { service, userId } = await makeService();
    counter++;
    const other = await createTenant(await fresh(), { slug: `of${counter}`, name: 'OF' });
    expect(
      await service.principalFor({
        sub: userId,
        tid: asTenantId(other.id),
        role: 'owner',
        email: 'x@y.z',
        name: 'X',
      }),
    ).toBeNull();
  });
});

describe('cookie options', () => {
  it('is httpOnly, scoped to the auth path and secure in production', () => {
    const opts = refreshCookieOptions(true);
    expect(opts.httpOnly).toBe(true);
    expect(opts.secure).toBe(true);
    expect(opts.path).toBe('/api/auth');
    expect(opts.sameSite).toBe('lax');
  });

  it('is not secure in development, so localhost works', () => {
    expect(refreshCookieOptions(false).secure).toBe(false);
  });
});
