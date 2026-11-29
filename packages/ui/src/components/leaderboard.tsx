import { cn } from '../class-names.js';

import { Avatar } from './avatar.js';

export interface LeaderboardEntry {
  id: string;
  name: string;
  score: number;
  /** 1-based rank; entries may share a rank (competition ranking). */
  rank: number;
  /** Change in rank since the previous update: positive = moved up. */
  delta?: number;
  isSelf?: boolean;
  avatarUrl?: string | null;
}

export interface LeaderboardRowProps {
  entry: LeaderboardEntry;
  className?: string;
}

/** Opaque medal tints — `color-mix` at low alpha failed contrast, so each rank has real tokens. */
const MEDAL: Record<number, { bg: string; fg: string }> = {
  1: { bg: 'var(--medal-1)', fg: 'var(--medal-1-ink)' },
  2: { bg: 'var(--medal-2)', fg: 'var(--medal-2-ink)' },
  3: { bg: 'var(--medal-3)', fg: 'var(--medal-3-ink)' },
};

/**
 * One leaderboard line. Rank movement is shown with an arrow **and** the number of places, and the
 * row animates with a vertical translate (never height), so a 500-player list does not reflow
 * badly when positions change.
 */
export function LeaderboardRow({ entry, className }: LeaderboardRowProps) {
  const medal = MEDAL[entry.rank];
  const moved = entry.delta ?? 0;
  return (
    <li
      data-testid="leaderboard-row"
      className={cn(
        'flex items-center gap-3 rounded-md border px-3 py-2.5',
        entry.isSelf ? 'border-brand bg-brand-soft' : 'border-border bg-surface',
        className,
      )}
    >
      <span
        className="grid size-9 shrink-0 place-items-center rounded-full font-mono text-label font-bold tabular-nums"
        style={{
          backgroundColor: medal?.bg ?? 'var(--surface-sunken)',
          color: medal?.fg ?? 'var(--text-muted)',
        }}
        aria-label={`Rank ${String(entry.rank)}`}
      >
        {entry.rank}
      </span>
      <Avatar name={entry.name} src={entry.avatarUrl} size="md" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">
          {entry.name}
          {entry.isSelf ? (
            <span className="ml-1.5 text-label font-normal text-brand-ink">(you)</span>
          ) : null}
        </span>
        {moved !== 0 ? (
          <span
            className="flex items-center gap-1 text-[11px] font-semibold"
            style={{ color: moved > 0 ? 'var(--success)' : 'var(--danger)' }}
          >
            <span aria-hidden="true">{moved > 0 ? '▲' : '▼'}</span>
            {Math.abs(moved)} {Math.abs(moved) === 1 ? 'place' : 'places'}{' '}
            {moved > 0 ? 'up' : 'down'}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 font-mono text-h2 font-bold tabular-nums">{entry.score}</span>
    </li>
  );
}

export interface LeaderboardProps {
  entries: LeaderboardEntry[];
  /** Marks rows entering the list so they animate in. */
  className?: string;
  emptyLabel?: string;
}

export function Leaderboard({
  entries,
  className,
  emptyLabel = 'No scores yet',
}: LeaderboardProps) {
  if (entries.length === 0) {
    return (
      <p className={cn('py-6 text-center text-body text-text-muted', className)}>{emptyLabel}</p>
    );
  }
  return (
    <ol className={cn('flex flex-col gap-2', className)}>
      {entries.map((entry) => (
        <LeaderboardRow key={entry.id} entry={entry} className="animate-rank-up" />
      ))}
    </ol>
  );
}
