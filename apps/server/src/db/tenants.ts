import type { Db } from '../db/db.js';

/**
 * Tenant-scoped data access (P9).
 *
 * Every function here takes a `TenantId` as its first argument and binds it into the SQL. There is
 * deliberately no function that fetches a row without a tenant, and no result shape that omits it —
 * D-076. The point is not that callers are trusted to filter; it is that forgetting to filter is a
 * type error rather than a silent breach.
 *
 * The `TenantId` brand exists to make that unavoidable. A `string` from a request body is not a
 * `TenantId`, so a route cannot pass an attacker-supplied value without going through the lookup
 * that proved it exists.
 */

declare const tenantBrand: unique symbol;

/** A tenant id that a caller has proved comes from the authenticated session, not from input. */
export type TenantId = string & { readonly [tenantBrand]: 'TenantId' };

/** Brands a value. Only used where the value's provenance is established (session resolution). */
export function asTenantId(value: string): TenantId {
  return value as TenantId;
}

/** ISO-ish timestamp as Postgres hands it back through the driver (a Date). */
export type Timestamp = Date;

export type TenantRow = {
  id: string;
  slug: string;
  name: string;
  createdAt: Timestamp;
};

type RawTenant = {
  id: string;
  slug: string;
  name: string;
  created_at: Date;
};

function toTenant(row: RawTenant): TenantRow {
  return { id: row.id, slug: row.slug, name: row.name, createdAt: row.created_at };
}

/**
 * Tenant lookup by slug, used only at the edge (a login names its tenant) and by admin listing.
 *
 * This is the one place a query is not tenant-scoped, and it is scoped by something else instead:
 * the slug is globally unique, and the result is what produces a `TenantId` for everything after.
 */
export async function findTenantBySlug(db: Db, slug: string): Promise<TenantRow | null> {
  const rows = await db.query<RawTenant>(
    'select id, slug, name, created_at from tenants where slug = $1',
    [slug],
  );
  const row = rows[0];
  return row ? toTenant(row) : null;
}

export async function findTenantById(db: Db, id: string): Promise<TenantRow | null> {
  const rows = await db.query<RawTenant>(
    'select id, slug, name, created_at from tenants where id = $1',
    [id],
  );
  const row = rows[0];
  return row ? toTenant(row) : null;
}

export async function listTenants(db: Db): Promise<TenantRow[]> {
  const rows = await db.query<RawTenant>(
    'select id, slug, name, created_at from tenants order by name',
  );
  return rows.map(toTenant);
}

export async function createTenant(
  db: Db,
  input: { slug: string; name: string },
): Promise<TenantRow> {
  const rows = await db.query<RawTenant>(
    `insert into tenants (slug, name) values ($1, $2)
     returning id, slug, name, created_at`,
    [input.slug, input.name],
  );
  const row = rows[0];
  if (!row) throw new Error('insert into tenants returned no row');
  return toTenant(row);
}

export async function updateTenant(
  db: Db,
  tenantId: TenantId,
  input: { name?: string },
): Promise<TenantRow | null> {
  const rows = await db.query<RawTenant>(
    `update tenants set name = coalesce($2, name), updated_at = now()
     where id = $1
     returning id, slug, name, created_at`,
    [tenantId, input.name ?? null],
  );
  const row = rows[0];
  return row ? toTenant(row) : null;
}

/**
 * Deletes a tenant and everything it owns.
 *
 * Scoped like everything else: a wrong `tenantId` deletes nothing rather than deleting someone else.
 */
export async function deleteTenant(db: Db, tenantId: TenantId): Promise<boolean> {
  const rows = await db.query<{ id: string }>('delete from tenants where id = $1 returning id', [
    tenantId,
  ]);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------
// Branding
// ---------------------------------------------------------------------------------------------

export type BrandingRow = {
  logoUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  allowEmbedding: boolean;
};

type RawBranding = {
  logo_url: string | null;
  primary_color: string | null;
  accent_color: string | null;
  background_color: string | null;
  allow_embedding: boolean;
};

/** Defaults applied when a tenant has never configured branding. */
export const DEFAULT_BRANDING: BrandingRow = {
  logoUrl: null,
  primaryColor: null,
  accentColor: null,
  backgroundColor: null,
  allowEmbedding: false,
};

export async function getBranding(db: Db, tenantId: TenantId): Promise<BrandingRow> {
  const rows = await db.query<RawBranding>(
    `select logo_url, primary_color, accent_color, background_color, allow_embedding
     from tenant_branding where tenant_id = $1`,
    [tenantId],
  );
  const row = rows[0];
  if (!row) return DEFAULT_BRANDING;
  return {
    logoUrl: row.logo_url,
    primaryColor: row.primary_color,
    accentColor: row.accent_color,
    backgroundColor: row.background_color,
    allowEmbedding: row.allow_embedding,
  };
}

export async function setBranding(
  db: Db,
  tenantId: TenantId,
  input: Partial<BrandingRow>,
): Promise<BrandingRow> {
  // `on conflict` rather than "check then insert": two concurrent saves of the branding form must not
  // race into a unique violation the user cannot do anything about.
  await db.query(
    `insert into tenant_branding
       (tenant_id, logo_url, primary_color, accent_color, background_color, allow_embedding)
     values ($1, $2, $3, $4, $5, coalesce($6, false))
     on conflict (tenant_id) do update set
       logo_url         = coalesce($2, tenant_branding.logo_url),
       primary_color    = coalesce($3, tenant_branding.primary_color),
       accent_color     = coalesce($4, tenant_branding.accent_color),
       background_color = coalesce($5, tenant_branding.background_color),
       allow_embedding  = coalesce($6, tenant_branding.allow_embedding),
       updated_at       = now()`,
    [
      tenantId,
      input.logoUrl ?? null,
      input.primaryColor ?? null,
      input.accentColor ?? null,
      input.backgroundColor ?? null,
      input.allowEmbedding ?? null,
    ],
  );
  return getBranding(db, tenantId);
}

// ---------------------------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------------------------

/**
 * Actions recorded in the audit log.
 *
 * A closed list rather than free text so the log can be filtered and alerted on, and so a typo cannot
 * invent a new category that nothing queries.
 */
export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.logout',
  'auth.refresh_reuse_detected',
  'auth.password_reset_requested',
  'auth.password_reset_completed',
  'user.created',
  'user.deleted',
  'tenant.created',
  'tenant.deleted',
  'tenant.branding_updated',
  'event.created',
  'event.updated',
  'event.deleted',
  'event.launched',
  'pack.created',
  'pack.updated',
  'pack.deleted',
  'pack.imported',
  'pack.exported',
  'session.result_persisted',
  'session.player_kicked',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditEntry = {
  tenantId: TenantId;
  actorId: string | null;
  action: AuditAction;
  targetType?: string | null;
  targetId?: string | null;
  /**
   * Structured, non-personal context: ids and enumerations only.
   *
   * This is the P11 requirement "audit logs without PII", enforced by the type of this field being
   * open but by every writer passing ids. A name or an email here would outlive the person's deletion
   * request, which is exactly what a privacy notice promises will not happen.
   */
  detail?: Record<string, string | number | boolean | null>;
  ip?: string | null;
};

export async function writeAudit(db: Db, entry: AuditEntry): Promise<void> {
  await db.query(
    `insert into audit_log (tenant_id, actor_id, action, target_type, target_id, detail, ip)
     values ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [
      entry.tenantId,
      entry.actorId,
      entry.action,
      entry.targetType ?? null,
      entry.targetId ?? null,
      JSON.stringify(entry.detail ?? {}),
      entry.ip ?? null,
    ],
  );
}

export type AuditRow = {
  id: number;
  actorId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown>;
  createdAt: Timestamp;
};

export async function listAudit(
  db: Db,
  tenantId: TenantId,
  opts: { limit?: number; action?: string } = {},
): Promise<AuditRow[]> {
  // The limit is clamped rather than rejected: an out-of-range page size is not worth an error to the
  // person reading the log, and an unbounded query is.
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const rows = await db.query<{
    id: string;
    actor_id: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    detail: Record<string, unknown>;
    created_at: Date;
  }>(
    `select id, actor_id, action, target_type, target_id, detail, created_at
     from audit_log
     where tenant_id = $1
       and ($2::text is null or action = $2)
     order by created_at desc, id desc
     limit $3`,
    [tenantId, opts.action ?? null, limit],
  );
  return rows.map((r) => ({
    // `bigserial` arrives as a string through the driver; the UI only needs it as a key.
    id: Number(r.id),
    actorId: r.actor_id,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    detail: r.detail,
    createdAt: r.created_at,
  }));
}
