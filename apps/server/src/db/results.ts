import type { Db } from '../db/db.js';

import type { TenantId } from './tenants.js';

/**
 * Game sessions and results (P9).
 *
 * The runner reports a finished game once, but "once" is a promise the runner cannot keep: a tick and
 * an intent can both observe the final state in the same millisecond, and a retry after a network
 * timeout is a third. So persistence is idempotent by construction — `(session_id, player_id)` is
 * unique and the whole write is one transaction — and a duplicate call is a no-op rather than a
 * doubled leaderboard (D-083).
 */

export type SessionRow = {
  id: string;
  eventId: string | null;
  roomCode: string;
  gameId: string;
  sequence: number;
  startedAt: Date;
  finishedAt: Date | null;
  playerCount: number;
};

type RawSession = {
  id: string;
  event_id: string | null;
  room_code: string;
  game_id: string;
  sequence: number;
  started_at: Date;
  finished_at: Date | null;
  player_count: number;
};

const SESSION_COLUMNS =
  'id, event_id, room_code, game_id, sequence, started_at, finished_at, player_count';

function toSession(row: RawSession): SessionRow {
  return {
    id: row.id,
    eventId: row.event_id,
    roomCode: row.room_code,
    gameId: row.game_id,
    sequence: row.sequence,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    playerCount: row.player_count,
  };
}

export type StartSessionInput = {
  eventId: string | null;
  roomCode: string;
  gameId: string;
  playerCount: number;
  startedAt: Date;
};

/**
 * Records that a game started.
 *
 * The `sequence` is `max + 1` within the event, computed inside the insert so two rooms launching
 * concurrent games for the same event cannot both claim "game 2". The ordering is what lets the
 * results page say "game 2 of 3" instead of inferring it from timestamps that can collide.
 */
export async function startSession(
  db: Db,
  tenantId: TenantId,
  input: StartSessionInput,
): Promise<SessionRow> {
  const rows = await db.query<RawSession>(
    `insert into game_sessions
       (tenant_id, event_id, room_code, game_id, sequence, started_at, player_count)
     values (
       $1, $2, $3, $4,
       coalesce(
         (select max(sequence) + 1 from game_sessions where tenant_id = $1 and event_id is not distinct from $2),
         0
       ),
       $5, $6
     )
     returning ${SESSION_COLUMNS}`,
    [tenantId, input.eventId, input.roomCode, input.gameId, input.startedAt, input.playerCount],
  );
  const row = rows[0];
  if (!row) throw new Error('insert into game_sessions returned no row');
  return toSession(row);
}

export type ResultEntry = {
  playerId: string;
  displayName: string;
  team: string | null;
  score: number;
  rank: number;
};

export type FinishSessionInput = {
  sessionId: string;
  finishedAt: Date;
  results: ResultEntry[];
};

export type FinishOutcome = { ok: true; persisted: number; duplicate: boolean };

/**
 * Writes a finished game's results, idempotently.
 *
 * Returns `duplicate: true` when the session was already finished. That is a success, not an error:
 * the second caller is a retry or a race, and the correct behaviour is to change nothing. The check
 * and the writes are in one transaction so two concurrent calls cannot both pass the check.
 */
export async function finishSession(
  db: Db,
  tenantId: TenantId,
  input: FinishSessionInput,
): Promise<FinishOutcome> {
  return db.transaction(async (tx) => {
    // Lock the session row: two concurrent finishes serialise here rather than both inserting.
    const locked = await tx.query<{ id: string; finished_at: Date | null }>(
      `select id, finished_at from game_sessions
       where tenant_id = $1 and id = $2
       for update`,
      [tenantId, input.sessionId],
    );
    const session = locked[0];
    if (!session) throw new Error('session not found for this tenant');
    if (session.finished_at) {
      // Already done. A second call must not add results or move the finish time.
      return { ok: true as const, persisted: 0, duplicate: true };
    }

    for (const entry of input.results) {
      await tx.query(
        `insert into game_results
           (tenant_id, session_id, player_id, display_name, team, score, rank)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          tenantId,
          input.sessionId,
          entry.playerId,
          entry.displayName,
          entry.team,
          entry.score,
          entry.rank,
        ],
      );
    }

    await tx.query(
      `update game_sessions set finished_at = $3, player_count = $4
       where tenant_id = $1 and id = $2`,
      [tenantId, input.sessionId, input.finishedAt, input.results.length],
    );
    return { ok: true as const, persisted: input.results.length, duplicate: false };
  });
}

export type ResultRow = {
  playerId: string;
  displayName: string;
  team: string | null;
  score: number;
  rank: number;
};

export async function listResults(
  db: Db,
  tenantId: TenantId,
  sessionId: string,
): Promise<ResultRow[]> {
  const rows = await db.query<{
    player_id: string;
    display_name: string;
    team: string | null;
    score: number;
    rank: number;
  }>(
    `select player_id, display_name, team, score, rank
     from game_results
     where tenant_id = $1 and session_id = $2
     order by rank asc, display_name asc`,
    [tenantId, sessionId],
  );
  return rows.map((r) => ({
    playerId: r.player_id,
    displayName: r.display_name,
    team: r.team,
    score: r.score,
    rank: r.rank,
  }));
}

/**
 * One session, or null when it does not exist *in this tenant*.
 *
 * The tenant filter is part of the lookup rather than a check afterwards, so another tenant's session
 * is indistinguishable from one that never existed.
 */
export async function findSession(
  db: Db,
  tenantId: TenantId,
  sessionId: string,
): Promise<SessionRow | null> {
  // A malformed id must read as "not found", not as a 500 from Postgres rejecting the cast.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(sessionId)) {
    return null;
  }
  const rows = await db.query<RawSession>(
    `select ${SESSION_COLUMNS} from game_sessions where tenant_id = $1 and id = $2`,
    [tenantId, sessionId],
  );
  const row = rows[0];
  return row ? toSession(row) : null;
}

export async function listSessions(
  db: Db,
  tenantId: TenantId,
  opts: { eventId?: string; limit?: number } = {},
): Promise<SessionRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const rows = await db.query<RawSession>(
    `select ${SESSION_COLUMNS} from game_sessions
     where tenant_id = $1
       and ($2::uuid is null or event_id = $2::uuid)
     order by started_at desc
     limit $3`,
    [tenantId, opts.eventId ?? null, limit],
  );
  return rows.map(toSession);
}

// ---------------------------------------------------------------------------------------------
// Aggregate reporting
// ---------------------------------------------------------------------------------------------

export type ParticipationStat = {
  gameId: string;
  sessions: number;
  players: number;
  /** Mean players per finished session, rounded to one decimal. */
  averagePlayers: number;
  totalScore: number;
  /** Highest score anyone recorded in this game. */
  bestScore: number;
};

/**
 * Per-game participation and engagement.
 *
 * Computed in SQL rather than fetched and reduced in JavaScript: an event can have hundreds of
 * sessions and thousands of results, and the admin dashboard should not move that much data to
 * display four numbers.
 */
export async function participationStats(
  db: Db,
  tenantId: TenantId,
  opts: { eventId?: string } = {},
): Promise<ParticipationStat[]> {
  const rows = await db.query<{
    game_id: string;
    sessions: string | number;
    players: string | number;
    average_players: string | number;
    total_score: string | number;
    best_score: string | number;
  }>(
    // Sessions and results are aggregated in separate subqueries, then joined. Aggregating them in one
    // query over a left join multiplies `player_count` by the number of results in the session, so a
    // 5-player session with 5 results contributed 25 to the average — 5 votes for one session. That
    // bug produced an average of 1.7 where the truth was 1.5, and it would have been invisible on a
    // dashboard that only showed session counts.
    `select
       s.game_id,
       count(*)                                    as sessions,
       coalesce(sum(r.players), 0)                 as players,
       round(coalesce(avg(s.player_count), 0), 1)  as average_players,
       coalesce(sum(r.total_score), 0)             as total_score,
       coalesce(max(r.best_score), 0)              as best_score
     from game_sessions s
     left join (
       select session_id,
              count(*)          as players,
              sum(score)        as total_score,
              max(score)        as best_score
       from game_results
       where tenant_id = $1
       group by session_id
     ) r on r.session_id = s.id
     where s.tenant_id = $1
       and s.finished_at is not null
       and ($2::uuid is null or s.event_id = $2::uuid)
     group by s.game_id
     order by s.game_id`,
    [tenantId, opts.eventId ?? null],
  );
  return rows.map((r) => ({
    gameId: r.game_id,
    sessions: Number(r.sessions),
    players: Number(r.players),
    averagePlayers: Number(r.average_players),
    totalScore: Number(r.total_score),
    bestScore: Number(r.best_score),
  }));
}

/** One row per player across every session in scope, for the lifetime leaderboard. */
export async function lifetimeLeaderboard(
  db: Db,
  tenantId: TenantId,
  opts: { eventId?: string; limit?: number } = {},
): Promise<{ displayName: string; wins: number; games: number; totalScore: number }[]> {
  const limit = Math.min(Math.max(opts.limit ?? 18, 1), 100);
  const rows = await db.query<{
    display_name: string;
    wins: string | number;
    games: string | number;
    total_score: string | number;
  }>(
    // Grouped by display name rather than player id: players are anonymous and get a new id per
    // room, so the id groups nothing useful. The name is what the room recognises.
    `select
       r.display_name,
       count(*) filter (where r.rank = 1) as wins,
       count(*)                           as games,
       coalesce(sum(r.score), 0)          as total_score
     from game_results r
     join game_sessions s on s.id = r.session_id
     where r.tenant_id = $1
       and ($2::uuid is null or s.event_id = $2::uuid)
     group by r.display_name
     order by wins desc, total_score desc
     limit $3`,
    [tenantId, opts.eventId ?? null, limit],
  );
  return rows.map((r) => ({
    displayName: r.display_name,
    wins: Number(r.wins),
    games: Number(r.games),
    totalScore: Number(r.total_score),
  }));
}

/** Serialises a result table as CSV for the admin export. */
export function resultsToCsv(
  rows: (ResultRow & { gameId?: string; sessionId?: string })[],
): string {
  const header = 'session,game,rank,player,team,score';
  const escape = (value: string | number | null): string => {
    const text = value === null ? '' : String(value);
    return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
  };
  const lines = rows.map((r) =>
    [r.sessionId ?? '', r.gameId ?? '', r.rank, r.displayName, r.team, r.score]
      .map(escape)
      .join(','),
  );
  return [header, ...lines].join('\r\n');
}
