import { afterAll, describe, expect, it } from 'vitest';

import { PgliteDb } from '../src/db/db.js';
import { createTenant } from '../src/db/tenants.js';
import {
  asTenantId,
  attemptLogin,
  countOwners,
  createRefreshToken,
  createUser,
  findRefreshToken,
  findUserByEmail,
  findUserById,
  listUsers,
  markRefreshTokenUsed,
  normalizeEmail,
  purgeRefreshTokens,
  revokeAllUserTokens,
  revokeChain,
  revokeRefreshToken,
  setPassword,
  deleteUser,
} from '../src/db/users.js';

/**
 * Users, login and refresh rotation (P9), against real Postgres.
 *
 * The behaviours that matter and would be silent if wrong: an unknown email is as slow as a wrong
 * password, a lockout actually blocks, and a reused rotated token revokes the whole chain.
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

/** A tenant with a unique slug, so tests never collide on the shared database. */
async function tenant(): Promise<{ id: ReturnType<typeof asTenantId>; slug: string }> {
  const database = await fresh();
  counter++;
  const row = await createTenant(database, { slug: `t${counter}`, name: `Tenant ${counter}` });
  return { id: asTenantId(row.id), slug: row.slug };
}

afterAll(async () => {
  await db?.close();
});

describe('normalizeEmail', () => {
  it('lowercases and trims', () => {
    expect(normalizeEmail('  Alice@Acme.COM ')).toBe('alice@acme.com');
  });
});

describe('users', () => {
  it('creates and reads a user back', async () => {
    const database = await fresh();
    const t = await tenant();
    const user = await createUser(database, t.id, {
      email: 'alice@acme.com',
      password: 'a long enough password',
      displayName: 'Alice',
      role: 'owner',
    });
    expect(user.email).toBe('alice@acme.com');
    expect(user.role).toBe('owner');
    const found = await findUserByEmail(database, t.id, 'ALICE@acme.com');
    expect(found?.id).toBe(user.id);
  });

  it('does not find a user through another tenant', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const user = await createUser(database, a.id, {
      email: 'shared@acme.com',
      password: 'a long enough password',
      displayName: 'Alice',
      role: 'owner',
    });
    // Same email address, different tenant: these are different people and must not resolve.
    expect(await findUserByEmail(database, b.id, 'shared@acme.com')).toBeNull();
    expect(await findUserById(database, b.id, user.id)).toBeNull();
    expect(await findUserById(database, a.id, user.id)).not.toBeNull();
  });

  it('allows the same email in two tenants', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const input = {
      email: 'same@acme.com',
      password: 'a long enough password',
      displayName: 'Same',
      role: 'facilitator' as const,
    };
    const ua = await createUser(database, a.id, input);
    const ub = await createUser(database, b.id, input);
    expect(ua.id).not.toBe(ub.id);
  });

  it('lists only its own users', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    await createUser(database, a.id, {
      email: 'a@a.com',
      password: 'a long enough password',
      displayName: 'A',
      role: 'owner',
    });
    const listed = await listUsers(database, b.id);
    expect(listed).toHaveLength(0);
  });

  it('counts owners per tenant', async () => {
    const database = await fresh();
    const t = await tenant();
    expect(await countOwners(database, t.id)).toBe(0);
    await createUser(database, t.id, {
      email: 'o@a.com',
      password: 'a long enough password',
      displayName: 'Owner',
      role: 'owner',
    });
    expect(await countOwners(database, t.id)).toBe(1);
  });

  it('deletes a user only within its tenant', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const user = await createUser(database, a.id, {
      email: 'del@a.com',
      password: 'a long enough password',
      displayName: 'Del',
      role: 'owner',
    });
    expect(await deleteUser(database, b.id, user.id)).toBe(false);
    expect(await findUserById(database, a.id, user.id)).not.toBeNull();
    expect(await deleteUser(database, a.id, user.id)).toBe(true);
    expect(await findUserById(database, a.id, user.id)).toBeNull();
  });
});

describe('attemptLogin', () => {
  const NOW = 1_700_000_000_000;

  async function seed(): Promise<{ tenantId: ReturnType<typeof asTenantId>; userId: string }> {
    const database = await fresh();
    const t = await tenant();
    const user = await createUser(database, t.id, {
      email: 'login@acme.com',
      password: 'correct horse battery',
      displayName: 'Login',
      role: 'owner',
    });
    return { tenantId: t.id, userId: user.id };
  }

  it('accepts the right password', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seed();
    const outcome = await attemptLogin(
      database,
      tenantId,
      'login@acme.com',
      'correct horse battery',
      NOW,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.user.id).toBe(userId);
  });

  it('rejects the wrong password as invalid', async () => {
    const database = await fresh();
    const { tenantId } = await seed();
    const outcome = await attemptLogin(database, tenantId, 'login@acme.com', 'nope', NOW);
    expect(outcome).toEqual({ ok: false, reason: 'invalid' });
  });

  it('reports an unknown email exactly like a wrong password', async () => {
    const database = await fresh();
    const { tenantId } = await seed();
    const unknown = await attemptLogin(database, tenantId, 'ghost@acme.com', 'nope', NOW);
    const wrong = await attemptLogin(database, tenantId, 'login@acme.com', 'nope', NOW);
    // Same shape, no distinguishing field a client could branch on.
    expect(unknown).toEqual(wrong);
  });

  it('spends comparable time on an unknown email', async () => {
    const database = await fresh();
    const { tenantId } = await seed();
    const time = async (email: string): Promise<number> => {
      const started = performance.now();
      await attemptLogin(database, tenantId, email, 'nope', NOW);
      return performance.now() - started;
    };
    // Warm the code path so the first Argon2 call's one-off cost does not decide the comparison.
    await time('login@acme.com');
    const known = await time('login@acme.com');
    const unknown = await time('ghost@acme.com');
    // Argon2 at these parameters takes tens of milliseconds; an early return would take under one.
    // A generous factor keeps this from being flaky on a loaded CI machine while still failing if the
    // dummy-hash path is removed.
    expect(unknown).toBeGreaterThan(known / 5);
  });

  it('locks the account after five failures and reports the wait', async () => {
    const database = await fresh();
    const { tenantId } = await seed();
    for (let i = 0; i < 5; i++) {
      await attemptLogin(database, tenantId, 'login@acme.com', 'nope', NOW);
    }
    const locked = await attemptLogin(
      database,
      tenantId,
      'login@acme.com',
      'correct horse battery',
      NOW,
    );
    expect(locked.ok).toBe(false);
    if (locked.ok) return;
    expect(locked.reason).toBe('locked');
    if (locked.reason !== 'locked') return;
    expect(locked.retryAfterMs).toBeGreaterThan(0);
  });

  it('works again once the lockout expires', async () => {
    const database = await fresh();
    const { tenantId } = await seed();
    for (let i = 0; i < 5; i++) {
      await attemptLogin(database, tenantId, 'login@acme.com', 'nope', NOW);
    }
    const later = NOW + 31_000;
    const outcome = await attemptLogin(
      database,
      tenantId,
      'login@acme.com',
      'correct horse battery',
      later,
    );
    expect(outcome.ok).toBe(true);
  });

  it('resets the counter on a successful login', async () => {
    const database = await fresh();
    const { tenantId } = await seed();
    await attemptLogin(database, tenantId, 'login@acme.com', 'nope', NOW);
    await attemptLogin(database, tenantId, 'login@acme.com', 'nope', NOW);
    await attemptLogin(database, tenantId, 'login@acme.com', 'correct horse battery', NOW);
    // If the counter had not reset, three more failures would trip the lock at five.
    for (let i = 0; i < 3; i++) {
      await attemptLogin(database, tenantId, 'login@acme.com', 'nope', NOW);
    }
    const outcome = await attemptLogin(
      database,
      tenantId,
      'login@acme.com',
      'correct horse battery',
      NOW,
    );
    expect(outcome.ok).toBe(true);
  });

  it('records the login time', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seed();
    expect((await findUserById(database, tenantId, userId))?.lastLoginAt).toBeNull();
    await attemptLogin(database, tenantId, 'login@acme.com', 'correct horse battery', NOW);
    expect((await findUserById(database, tenantId, userId))?.lastLoginAt).not.toBeNull();
  });
});

describe('setPassword', () => {
  it('changes the password and clears a lockout', async () => {
    const database = await fresh();
    const t = await tenant();
    const user = await createUser(database, t.id, {
      email: 'pw@acme.com',
      password: 'old password here',
      displayName: 'PW',
      role: 'owner',
    });
    const now = 1_700_000_000_000;
    for (let i = 0; i < 5; i++) {
      await attemptLogin(database, t.id, 'pw@acme.com', 'wrong', now);
    }
    expect((await attemptLogin(database, t.id, 'pw@acme.com', 'old password here', now)).ok).toBe(
      false,
    );
    await setPassword(database, t.id, user.id, 'new password here');
    expect((await attemptLogin(database, t.id, 'pw@acme.com', 'new password here', now)).ok).toBe(
      true,
    );
    expect((await attemptLogin(database, t.id, 'pw@acme.com', 'old password here', now)).ok).toBe(
      false,
    );
  });

  it("does not change another tenant's user", async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const user = await createUser(database, a.id, {
      email: 'x@acme.com',
      password: 'old password here',
      displayName: 'X',
      role: 'owner',
    });
    expect(await setPassword(database, b.id, user.id, 'new password here')).toBe(false);
  });
});

describe('refresh tokens', () => {
  async function seedUser(): Promise<{ tenantId: ReturnType<typeof asTenantId>; userId: string }> {
    const database = await fresh();
    const t = await tenant();
    const user = await createUser(database, t.id, {
      email: `r${counter}@acme.com`,
      password: 'a long enough password',
      displayName: 'R',
      role: 'owner',
    });
    return { tenantId: t.id, userId: user.id };
  }

  it('stores and finds a token by hash', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    await createRefreshToken(database, tenantId, {
      tokenHash: `hash-${String(counter)}`,
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const found = await findRefreshToken(database, `hash-${String(counter)}`);
    expect(found?.userId).toBe(userId);
    expect(found?.tenantId).toBe(tenantId);
  });

  it('records rotation parents', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    const parent = `parent-${String(counter)}`;
    await createRefreshToken(database, tenantId, {
      tokenHash: parent,
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await createRefreshToken(database, tenantId, {
      tokenHash: `child-${String(counter)}`,
      userId,
      parentHash: parent,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect((await findRefreshToken(database, `child-${String(counter)}`))?.parentHash).toBe(parent);
  });

  it('marks a token used and revoked', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    const hash = `used-${String(counter)}`;
    await createRefreshToken(database, tenantId, {
      tokenHash: hash,
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await markRefreshTokenUsed(database, hash);
    expect((await findRefreshToken(database, hash))?.usedAt).not.toBeNull();
    await revokeRefreshToken(database, hash);
    expect((await findRefreshToken(database, hash))?.revokedAt).not.toBeNull();
  });

  it('revokes every token for a user', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    const a = `all-a-${String(counter)}`;
    const b = `all-b-${String(counter)}`;
    for (const hash of [a, b]) {
      await createRefreshToken(database, tenantId, {
        tokenHash: hash,
        userId,
        expiresAt: new Date(Date.now() + 60_000),
      });
    }
    expect(await revokeAllUserTokens(database, tenantId, userId)).toBe(2);
    expect((await findRefreshToken(database, a))?.revokedAt).not.toBeNull();
    expect((await findRefreshToken(database, b))?.revokedAt).not.toBeNull();
  });

  it("does not revoke another tenant's tokens", async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    const other = await tenant();
    const hash = `iso-${String(counter)}`;
    await createRefreshToken(database, tenantId, {
      tokenHash: hash,
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await revokeAllUserTokens(database, other.id, userId)).toBe(0);
    expect((await findRefreshToken(database, hash))?.revokedAt).toBeNull();
  });

  it('walks a rotation chain back to its root', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    const base = `chain-${String(counter)}`;
    const root = `${base}-0`;
    const middle = `${base}-1`;
    const leaf = `${base}-2`;
    await createRefreshToken(database, tenantId, {
      tokenHash: root,
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await createRefreshToken(database, tenantId, {
      tokenHash: middle,
      userId,
      parentHash: root,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await createRefreshToken(database, tenantId, {
      tokenHash: leaf,
      userId,
      parentHash: middle,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const revoked = await revokeChain(database, leaf);
    expect(revoked).toBe(3);
    for (const hash of [root, middle, leaf]) {
      expect((await findRefreshToken(database, hash))?.revokedAt).not.toBeNull();
    }
  });

  it('stops walking a chain that has no parent', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    const hash = `solo-${String(counter)}`;
    await createRefreshToken(database, tenantId, {
      tokenHash: hash,
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await revokeChain(database, hash)).toBe(1);
  });

  it('purges expired tokens but keeps live ones', async () => {
    const database = await fresh();
    const { tenantId, userId } = await seedUser();
    const now = 1_700_000_000_000;
    const expired = `expired-${String(counter)}`;
    const live = `live-${String(counter)}`;
    await createRefreshToken(database, tenantId, {
      tokenHash: expired,
      userId,
      expiresAt: new Date(now - 1_000),
    });
    await createRefreshToken(database, tenantId, {
      tokenHash: live,
      userId,
      expiresAt: new Date(now + 60_000),
    });
    const purged = await purgeRefreshTokens(database, now);
    expect(purged).toBeGreaterThanOrEqual(1);
    expect(await findRefreshToken(database, expired)).toBeNull();
    expect(await findRefreshToken(database, live)).not.toBeNull();
  });
});
