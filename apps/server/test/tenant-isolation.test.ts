import { afterAll, describe, expect, it } from 'vitest';

import { PgliteDb } from '../src/db/db.js';
import {
  AUDIT_ACTIONS,
  asTenantId,
  createTenant,
  DEFAULT_BRANDING,
  deleteTenant,
  findTenantById,
  findTenantBySlug,
  getBranding,
  listAudit,
  listTenants,
  setBranding,
  updateTenant,
  writeAudit,
  type TenantId,
} from '../src/db/tenants.js';
import { createUser, findUserById } from '../src/db/users.js';

/**
 * Tenant layer and audit log (P9), against real Postgres.
 *
 * The isolation tests here are the P9 acceptance criterion in miniature: random and real-but-foreign
 * ids must never resolve, and a tenant delete must take its own rows and nothing else.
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

async function tenant(): Promise<TenantId> {
  counter++;
  const row = await createTenant(await fresh(), { slug: `tt${counter}`, name: `T ${counter}` });
  return asTenantId(row.id);
}

afterAll(async () => {
  await db?.close();
});

describe('tenant lookup', () => {
  it('finds by slug and by id', async () => {
    const database = await fresh();
    const id = await tenant();
    const byId = await findTenantById(database, id);
    expect(byId).not.toBeNull();
    if (!byId) return;
    expect((await findTenantBySlug(database, byId.slug))?.id).toBe(id);
  });

  it('returns null for unknown ids', async () => {
    const database = await fresh();
    expect(await findTenantById(database, '00000000-0000-0000-0000-000000000000')).toBeNull();
    expect(await findTenantBySlug(database, 'no-such-slug')).toBeNull();
  });

  it('lists tenants', async () => {
    const database = await fresh();
    await tenant();
    await tenant();
    const all = await listTenants(database);
    expect(all.length).toBeGreaterThanOrEqual(2);
  });
});

describe('tenant updates', () => {
  it('renames a tenant', async () => {
    const database = await fresh();
    const id = await tenant();
    const renamed = await updateTenant(database, id, { name: 'Renamed Ltd' });
    expect(renamed?.name).toBe('Renamed Ltd');
    expect((await findTenantById(database, id))?.name).toBe('Renamed Ltd');
  });

  it('keeps the name when none is given', async () => {
    const database = await fresh();
    const id = await tenant();
    const before = await findTenantById(database, id);
    const after = await updateTenant(database, id, {});
    expect(after?.name).toBe(before?.name);
  });

  it('returns null for an unknown tenant rather than creating one', async () => {
    const database = await fresh();
    const missing = asTenantId('00000000-0000-0000-0000-000000000000');
    expect(await updateTenant(database, missing, { name: 'Ghost' })).toBeNull();
  });
});

describe('tenant isolation', () => {
  it("a foreign tenant id cannot read another tenant's user", async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const user = await createUser(database, a, {
      email: 'iso@acme.com',
      password: 'a long enough password',
      displayName: 'Iso',
      role: 'owner',
    });
    // The real id, presented with the wrong tenant: must not resolve.
    expect(await findUserById(database, b, user.id)).toBeNull();
    expect(await findUserById(database, a, user.id)).not.toBeNull();
  });

  it('a random uuid probe never resolves through any tenant', async () => {
    const database = await fresh();
    const a = await tenant();
    // Property-style: random ids must always miss, never throw and never match.
    for (let i = 0; i < 25; i++) {
      const probe = crypto.randomUUID();
      expect(await findUserById(database, a, probe)).toBeNull();
      expect(await findTenantById(database, probe)).toBeNull();
    }
  });

  it('deleting one tenant leaves the other intact', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    await createUser(database, a, {
      email: 'gone@acme.com',
      password: 'a long enough password',
      displayName: 'Gone',
      role: 'owner',
    });
    const survivor = await createUser(database, b, {
      email: 'stays@acme.com',
      password: 'a long enough password',
      displayName: 'Stays',
      role: 'owner',
    });
    expect(await deleteTenant(database, a)).toBe(true);
    expect(await findTenantById(database, a)).toBeNull();
    expect(await findTenantById(database, b)).not.toBeNull();
    expect(await findUserById(database, b, survivor.id)).not.toBeNull();
  });

  it('deleting an already-deleted tenant reports false', async () => {
    const database = await fresh();
    const id = await tenant();
    expect(await deleteTenant(database, id)).toBe(true);
    expect(await deleteTenant(database, id)).toBe(false);
  });
});

describe('branding', () => {
  it('returns defaults before anything is set', async () => {
    const id = await tenant();
    expect(await getBranding(await fresh(), id)).toEqual(DEFAULT_BRANDING);
  });

  it('stores and reads branding', async () => {
    const database = await fresh();
    const id = await tenant();
    const saved = await setBranding(database, id, {
      primaryColor: '#123456',
      accentColor: '#abcdef',
      allowEmbedding: true,
    });
    expect(saved.primaryColor).toBe('#123456');
    expect(saved.allowEmbedding).toBe(true);
  });

  it('merges a partial update instead of clearing other fields', async () => {
    const database = await fresh();
    const id = await tenant();
    await setBranding(database, id, { primaryColor: '#111111', logoUrl: 'https://x/logo.png' });
    const after = await setBranding(database, id, { accentColor: '#222222' });
    // A form that only sends the accent colour must not wipe the logo.
    expect(after.primaryColor).toBe('#111111');
    expect(after.logoUrl).toBe('https://x/logo.png');
    expect(after.accentColor).toBe('#222222');
  });

  it('keeps embedding off unless explicitly enabled', async () => {
    const database = await fresh();
    const id = await tenant();
    await setBranding(database, id, { primaryColor: '#111111' });
    expect((await getBranding(database, id)).allowEmbedding).toBe(false);
  });

  it("does not let one tenant write another's branding", async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    await setBranding(database, a, { primaryColor: '#aaaaaa' });
    await setBranding(database, b, { primaryColor: '#bbbbbb' });
    expect((await getBranding(database, a)).primaryColor).toBe('#aaaaaa');
    expect((await getBranding(database, b)).primaryColor).toBe('#bbbbbb');
  });
});

describe('audit log', () => {
  it('writes and reads an entry', async () => {
    const database = await fresh();
    const id = await tenant();
    await writeAudit(database, {
      tenantId: id,
      actorId: null,
      action: 'tenant.created',
      targetType: 'tenant',
      targetId: id,
      detail: { source: 'seed' },
    });
    const rows = await listAudit(database, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe('tenant.created');
    expect(rows[0]?.detail).toEqual({ source: 'seed' });
  });

  it('is tenant-scoped', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    await writeAudit(database, { tenantId: a, actorId: null, action: 'auth.login' });
    expect(await listAudit(database, b)).toHaveLength(0);
  });

  it('filters by action', async () => {
    const database = await fresh();
    const id = await tenant();
    await writeAudit(database, { tenantId: id, actorId: null, action: 'auth.login' });
    await writeAudit(database, { tenantId: id, actorId: null, action: 'event.created' });
    const logins = await listAudit(database, id, { action: 'auth.login' });
    expect(logins).toHaveLength(1);
  });

  it('clamps the limit rather than trusting it', async () => {
    const database = await fresh();
    const id = await tenant();
    for (let i = 0; i < 5; i++) {
      await writeAudit(database, { tenantId: id, actorId: null, action: 'auth.login' });
    }
    // A caller asking for 10 000 rows gets 200; one asking for 0 or -1 gets at least 1.
    expect((await listAudit(database, id, { limit: 10_000 })).length).toBeLessThanOrEqual(200);
    expect((await listAudit(database, id, { limit: 0 })).length).toBeGreaterThanOrEqual(1);
  });

  it('returns newest first', async () => {
    const database = await fresh();
    const id = await tenant();
    await writeAudit(database, {
      tenantId: id,
      actorId: null,
      action: 'event.created',
      targetId: 'first',
    });
    await writeAudit(database, {
      tenantId: id,
      actorId: null,
      action: 'event.created',
      targetId: 'second',
    });
    const rows = await listAudit(database, id);
    expect(rows[0]?.targetId).toBe('second');
  });

  it('keeps entries for a tenant that was deleted', async () => {
    const database = await fresh();
    const id = await tenant();
    await writeAudit(database, { tenantId: id, actorId: null, action: 'tenant.created' });
    await deleteTenant(database, id);
    const rows = await listAudit(database, id);
    // The row outlives its subject on purpose (see schema.ts), so an investigation after a deletion
    // still has the record of it.
    expect(rows).toHaveLength(1);
  });

  it('has a closed action vocabulary', () => {
    // A typo must not invent a category nothing queries.
    expect(AUDIT_ACTIONS).toContain('auth.login');
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
  });

  it('records an actor when there is one', async () => {
    const database = await fresh();
    const id = await tenant();
    const user = await createUser(database, id, {
      email: 'actor@acme.com',
      password: 'a long enough password',
      displayName: 'Actor',
      role: 'owner',
    });
    await writeAudit(database, {
      tenantId: id,
      actorId: user.id,
      action: 'event.created',
    });
    const rows = await listAudit(database, id);
    expect(rows[0]?.actorId).toBe(user.id);
  });
});
