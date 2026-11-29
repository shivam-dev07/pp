import type { Db } from '../db/db.js';

import type { TenantId } from './tenants.js';

/**
 * Events (P9): the thing an admin schedules and a host launches from.
 *
 * An event owns an ordered list of games and their settings. The settings are validated against each
 * game's own Zod schema by `events/validate.ts` before they ever reach this file, so the `jsonb` here
 * is already well-formed; the database keeps a `jsonb` column because five games have five different
 * config shapes and a column per setting would be five schemas fighting over one table.
 */

export const EVENT_STATUSES = ['draft', 'scheduled', 'live', 'completed', 'archived'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** One game in an event's running order, with that game's own settings. */
export type EventGame = {
  gameId: string;
  /** The gameplay settings for this game, already validated against its schema. */
  config: Record<string, unknown>;
  /** Optional content pack id; the server's seed pack is used when absent. */
  packId: string | null;
};

export type EventRow = {
  id: string;
  tenantId: string;
  slug: string;
  title: string;
  scheduledAt: Date;
  status: EventStatus;
  games: EventGame[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type RawEvent = {
  id: string;
  tenant_id: string;
  slug: string;
  title: string;
  scheduled_at: Date;
  status: EventStatus;
  games: EventGame[];
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
};

const EVENT_COLUMNS =
  'id, tenant_id, slug, title, scheduled_at, status, games, created_by, created_at, updated_at';

function toEvent(row: RawEvent): EventRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    slug: row.slug,
    title: row.title,
    scheduledAt: row.scheduled_at,
    status: row.status,
    games: row.games,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listEvents(
  db: Db,
  tenantId: TenantId,
  opts: { limit?: number; status?: EventStatus } = {},
): Promise<EventRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const rows = await db.query<RawEvent>(
    `select ${EVENT_COLUMNS} from events
     where tenant_id = $1
       and ($2::text is null or status = $2)
     order by scheduled_at desc
     limit $3`,
    [tenantId, opts.status ?? null, limit],
  );
  return rows.map(toEvent);
}

export async function findEvent(
  db: Db,
  tenantId: TenantId,
  eventId: string,
): Promise<EventRow | null> {
  // Tenant and id together: a foreign event id must read as missing, not as forbidden. Reporting 403
  // would confirm the id exists somewhere, which is the same enumeration problem as the login form.
  const rows = await db.query<RawEvent>(
    `select ${EVENT_COLUMNS} from events where tenant_id = $1 and id = $2`,
    [tenantId, eventId],
  );
  const row = rows[0];
  return row ? toEvent(row) : null;
}

export async function findEventBySlug(
  db: Db,
  tenantId: TenantId,
  slug: string,
): Promise<EventRow | null> {
  const rows = await db.query<RawEvent>(
    `select ${EVENT_COLUMNS} from events where tenant_id = $1 and slug = $2`,
    [tenantId, slug],
  );
  const row = rows[0];
  return row ? toEvent(row) : null;
}

export type CreateEventInput = {
  slug: string;
  title: string;
  scheduledAt: Date;
  status?: EventStatus;
  games: EventGame[];
  createdBy: string | null;
};

export async function createEvent(
  db: Db,
  tenantId: TenantId,
  input: CreateEventInput,
): Promise<EventRow> {
  const rows = await db.query<RawEvent>(
    `insert into events (tenant_id, slug, title, scheduled_at, status, games, created_by)
     values ($1, $2, $3, $4, coalesce($5, 'draft'), $6::jsonb, $7)
     returning ${EVENT_COLUMNS}`,
    [
      tenantId,
      input.slug,
      input.title,
      input.scheduledAt,
      input.status ?? null,
      JSON.stringify(input.games),
      input.createdBy,
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('insert into events returned no row');
  return toEvent(row);
}

export type UpdateEventInput = {
  title?: string;
  scheduledAt?: Date;
  status?: EventStatus;
  games?: EventGame[];
};

export async function updateEvent(
  db: Db,
  tenantId: TenantId,
  eventId: string,
  input: UpdateEventInput,
): Promise<EventRow | null> {
  const rows = await db.query<RawEvent>(
    `update events set
       title        = coalesce($3, title),
       scheduled_at = coalesce($4, scheduled_at),
       status       = coalesce($5, status),
       games        = coalesce($6::jsonb, games),
       updated_at   = now()
     where tenant_id = $1 and id = $2
     returning ${EVENT_COLUMNS}`,
    [
      tenantId,
      eventId,
      input.title ?? null,
      input.scheduledAt ?? null,
      input.status ?? null,
      input.games ? JSON.stringify(input.games) : null,
    ],
  );
  const row = rows[0];
  return row ? toEvent(row) : null;
}

export async function deleteEvent(db: Db, tenantId: TenantId, eventId: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    'delete from events where tenant_id = $1 and id = $2 returning id',
    [tenantId, eventId],
  );
  return rows.length > 0;
}

/** Turns a title into a slug that is safe in a URL and unique-checked by the caller. */
export function slugify(input: string): string {
  return (
    input
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 60) || 'event'
  );
}

/**
 * Makes a slug unique within a tenant by appending a counter.
 *
 * Called after a unique violation rather than before a read, so two concurrent creates cannot both
 * pick `q3-kickoff` in the gap between the check and the insert.
 */
export function nextSlug(base: string, attempt: number): string {
  return attempt <= 1 ? base : `${base}-${String(attempt)}`;
}
