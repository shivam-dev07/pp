import type { Db } from '../db/db.js';

import { validatePackItems, type PackValidationError } from './pack-items.js';
import type { TenantId } from './tenants.js';

/**
 * Content packs (P9).
 *
 * A pack is a named, ordered list of game items belonging to one tenant. Items live in their own
 * table rather than a `jsonb` array on the pack because the editor reorders and edits individual
 * items, and a whole-array rewrite on every keystroke is both slower and a lost-update race.
 */

export type PackSource = 'seed' | 'custom';

export type PackRow = {
  id: string;
  gameId: string;
  slug: string;
  name: string;
  source: PackSource;
  description: string | null;
  itemCount: number;
  createdAt: Date;
  updatedAt: Date;
};

type RawPack = {
  id: string;
  game_id: string;
  slug: string;
  name: string;
  source: PackSource;
  description: string | null;
  item_count: string | number;
  created_at: Date;
  updated_at: Date;
};

function toPack(row: RawPack): PackRow {
  return {
    id: row.id,
    gameId: row.game_id,
    slug: row.slug,
    name: row.name,
    source: row.source,
    description: row.description,
    // `count(*)` comes back as a bigint, which the driver hands over as a string.
    itemCount: Number(row.item_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const PACK_SELECT = `
  select p.id, p.game_id, p.slug, p.name, p.source, p.description,
         (select count(*) from content_pack_items i where i.pack_id = p.id) as item_count,
         p.created_at, p.updated_at
  from content_packs p
`;

export async function listPacks(
  db: Db,
  tenantId: TenantId,
  opts: { gameId?: string } = {},
): Promise<PackRow[]> {
  const rows = await db.query<RawPack>(
    `${PACK_SELECT}
     where p.tenant_id = $1 and ($2::text is null or p.game_id = $2)
     order by p.game_id, p.name`,
    [tenantId, opts.gameId ?? null],
  );
  return rows.map(toPack);
}

export async function findPack(
  db: Db,
  tenantId: TenantId,
  packId: string,
): Promise<PackRow | null> {
  const rows = await db.query<RawPack>(`${PACK_SELECT} where p.tenant_id = $1 and p.id = $2`, [
    tenantId,
    packId,
  ]);
  const row = rows[0];
  return row ? toPack(row) : null;
}

export async function findPackBySlug(
  db: Db,
  tenantId: TenantId,
  gameId: string,
  slug: string,
): Promise<PackRow | null> {
  const rows = await db.query<RawPack>(
    `${PACK_SELECT} where p.tenant_id = $1 and p.game_id = $2 and p.slug = $3`,
    [tenantId, gameId, slug],
  );
  const row = rows[0];
  return row ? toPack(row) : null;
}

export type PackItemRow = {
  id: string;
  position: number;
  item: Record<string, unknown>;
};

export async function listPackItems(
  db: Db,
  tenantId: TenantId,
  packId: string,
): Promise<PackItemRow[]> {
  const rows = await db.query<{ id: string; position: number; item: Record<string, unknown> }>(
    `select id, position, item from content_pack_items
     where tenant_id = $1 and pack_id = $2
     order by position`,
    [tenantId, packId],
  );
  return rows;
}

export type CreatePackInput = {
  gameId: string;
  slug: string;
  name: string;
  description?: string | null;
  items: unknown[];
};

export type CreatePackResult =
  { ok: true; pack: PackRow } | { ok: false; errors: PackValidationError[] };

/**
 * Creates a pack and its items atomically.
 *
 * Validation runs before the transaction opens, so a bad pack never creates a header row that the
 * editor would then show as an empty pack the user has to delete by hand.
 */
export async function createPack(
  db: Db,
  tenantId: TenantId,
  input: CreatePackInput,
): Promise<CreatePackResult> {
  const validated = validatePackItems(input.gameId, input.items);
  if (!validated.ok) return { ok: false, errors: validated.errors };

  return db.transaction(async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `insert into content_packs (tenant_id, game_id, slug, name, description, source)
       values ($1, $2, $3, $4, $5, 'custom')
       returning id`,
      [tenantId, input.gameId, input.slug, input.name, input.description ?? null],
    );
    const packId = rows[0]?.id;
    if (!packId) throw new Error('insert into content_packs returned no row');
    await insertItems(tx, tenantId, packId, validated.items);
    const created = await findPack(tx, tenantId, packId);
    if (!created) throw new Error('created pack could not be read back');
    return { ok: true, pack: created };
  });
}

async function insertItems(
  db: Db,
  tenantId: TenantId,
  packId: string,
  items: unknown[],
): Promise<void> {
  for (const [position, item] of items.entries()) {
    await db.query(
      `insert into content_pack_items (tenant_id, pack_id, position, item)
       values ($1, $2, $3, $4::jsonb)`,
      [tenantId, packId, position, JSON.stringify(item)],
    );
  }
}

export type ReplaceItemsResult =
  { ok: true; count: number } | { ok: false; errors: PackValidationError[] };

/**
 * Replaces a pack's items wholesale.
 *
 * This is what the editor's save and the importer both use: a pack is authored content, and a
 * per-item merge would make "I removed a question" impossible to express.
 */
export async function replacePackItems(
  db: Db,
  tenantId: TenantId,
  packId: string,
  items: unknown[],
): Promise<ReplaceItemsResult> {
  const pack = await findPack(db, tenantId, packId);
  if (!pack)
    return { ok: false, errors: [{ index: -1, path: 'packId', message: 'Pack not found' }] };
  const validated = validatePackItems(pack.gameId, items);
  if (!validated.ok) return { ok: false, errors: validated.errors };

  return db.transaction(async (tx) => {
    // Scoped delete, so a wrong pack id from another tenant removes nothing.
    await tx.query('delete from content_pack_items where tenant_id = $1 and pack_id = $2', [
      tenantId,
      packId,
    ]);
    await insertItems(tx, tenantId, packId, validated.items);
    await tx.query('update content_packs set updated_at = now() where tenant_id = $1 and id = $2', [
      tenantId,
      packId,
    ]);
    return { ok: true, count: validated.items.length };
  });
}

export async function renamePack(
  db: Db,
  tenantId: TenantId,
  packId: string,
  input: { name?: string; description?: string | null },
): Promise<PackRow | null> {
  await db.query(
    `update content_packs set
       name = coalesce($3, name),
       description = coalesce($4, description),
       updated_at = now()
     where tenant_id = $1 and id = $2`,
    [tenantId, packId, input.name ?? null, input.description ?? null],
  );
  return findPack(db, tenantId, packId);
}

export async function deletePack(db: Db, tenantId: TenantId, packId: string): Promise<boolean> {
  // Seed packs are read-only: deleting one would remove content every event in the tenant relies on.
  const rows = await db.query<{ id: string }>(
    `delete from content_packs
     where tenant_id = $1 and id = $2 and source = 'custom'
     returning id`,
    [tenantId, packId],
  );
  return rows.length > 0;
}

/** Copies a seed pack into a tenant as an editable custom pack. */
export async function clonePack(
  db: Db,
  tenantId: TenantId,
  sourceId: string,
  input: { slug: string; name: string },
): Promise<CreatePackResult> {
  const source = await findPack(db, tenantId, sourceId);
  if (!source) {
    return { ok: false, errors: [{ index: -1, path: 'packId', message: 'Pack not found' }] };
  }
  const items = await listPackItems(db, tenantId, sourceId);
  return createPack(db, tenantId, {
    gameId: source.gameId,
    slug: input.slug,
    name: input.name,
    description: source.description,
    items: items.map((row) => row.item),
  });
}
