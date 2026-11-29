import { useState } from 'react';

import {
  api,
  downloadText,
  type LeaderboardRow,
  type ParticipationStat,
  type Session,
} from './api.js';
import {
  AdminCard,
  Button,
  DataTable,
  ErrorBanner,
  formatNumber,
  formatWhen,
  inputClass,
  StatusPill,
  type Column,
} from './ui.js';
import { useAsync } from './use-async.js';

/**
 * Results and participation (P9).
 *
 * Read top-down the way the questions are asked: how much did people play (participation), who won
 * (leaderboard), and what actually happened in each session (drill-down). Exports sit next to the data
 * they export, so nobody has to guess which CSV they want.
 */
export function ResultsScreen() {
  const [eventId, setEventId] = useState('');
  const events = useAsync(() => api.listEvents(), []);
  const stats = useAsync(() => api.stats(eventId || undefined), [eventId]);
  const sessions = useAsync(() => api.listSessions(eventId || undefined), [eventId]);
  const [drilldown, setDrilldown] = useState<string | null>(null);

  const participation: ParticipationStat[] =
    stats.state.status === 'ready' ? stats.state.data.participation : [];
  const leaderboard: LeaderboardRow[] =
    stats.state.status === 'ready' ? stats.state.data.leaderboard : [];

  const exportResults = async (): Promise<void> => {
    const csv = await api.resultsCsv(eventId || undefined);
    downloadText(eventId ? `results-${eventId}.csv` : 'results.csv', csv);
  };

  const statColumns: Column<ParticipationStat>[] = [
    { key: 'game', header: 'Game', render: (row) => row.gameId },
    {
      key: 'sessions',
      header: 'Games played',
      numeric: true,
      render: (row) => formatNumber(row.sessions),
    },
    {
      key: 'players',
      header: 'Player-games',
      numeric: true,
      render: (row) => formatNumber(row.players),
    },
    {
      key: 'avg',
      header: 'Avg players',
      numeric: true,
      render: (row) => String(row.averagePlayers),
    },
    {
      key: 'best',
      header: 'Best score',
      numeric: true,
      render: (row) => formatNumber(row.bestScore),
    },
  ];

  const boardColumns: Column<LeaderboardRow>[] = [
    {
      key: 'rank',
      header: '#',
      numeric: true,
      render: (row) => String(leaderboard.indexOf(row) + 1),
    },
    { key: 'name', header: 'Player', render: (row) => row.displayName },
    { key: 'wins', header: 'Wins', numeric: true, render: (row) => formatNumber(row.wins) },
    { key: 'games', header: 'Games', numeric: true, render: (row) => formatNumber(row.games) },
    {
      key: 'score',
      header: 'Total score',
      numeric: true,
      render: (row) => formatNumber(row.totalScore),
    },
  ];

  const sessionColumns: Column<Session>[] = [
    {
      key: 'room',
      header: 'Room',
      render: (row) => <code className="font-mono">{row.roomCode}</code>,
    },
    { key: 'game', header: 'Game', render: (row) => row.gameId },
    { key: 'when', header: 'Started', render: (row) => formatWhen(row.startedAt) },
    {
      key: 'state',
      header: 'State',
      render: (row) => <StatusPill status={row.finishedAt ? 'completed' : 'live'} />,
    },
    { key: 'players', header: 'Players', numeric: true, render: (row) => String(row.playerCount) },
    {
      key: 'open',
      header: '',
      numeric: true,
      render: (row) =>
        row.finishedAt ? (
          <button
            type="button"
            className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
            onClick={() => {
              setDrilldown(drilldown === row.id ? null : row.id);
            }}
          >
            {drilldown === row.id ? 'Hide' : 'Show'} results
          </button>
        ) : (
          <span className="text-xs text-[var(--text-muted)]">in progress</span>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Results</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Participation and leaderboards. Only finished games are counted.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className={`${inputClass} w-auto`}
            aria-label="Filter by event"
            value={eventId}
            onChange={(event) => {
              setEventId(event.target.value);
            }}
          >
            <option value="">All events</option>
            {events.state.status === 'ready'
              ? events.state.data.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.title}
                  </option>
                ))
              : null}
          </select>
          <Button onClick={() => void exportResults()}>Export CSV</Button>
        </div>
      </header>

      {stats.state.status === 'error' ? (
        <ErrorBanner error={stats.state.error} onDismiss={stats.reload} />
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <AdminCard title="Participation by game">
          <DataTable
            caption="Participation by game"
            columns={statColumns}
            rows={participation}
            rowKey={(row) => row.gameId}
            empty="No finished games yet. Play one and the numbers appear here."
          />
        </AdminCard>

        <AdminCard title="Leaderboard">
          <DataTable
            caption="Lifetime leaderboard"
            columns={boardColumns}
            rows={leaderboard}
            rowKey={(row) => row.displayName}
            empty="No results yet."
          />
        </AdminCard>
      </div>

      <AdminCard title="Sessions">
        {sessions.state.status === 'ready' ? (
          <DataTable
            caption="Game sessions"
            columns={sessionColumns}
            rows={sessions.state.data}
            rowKey={(row) => row.id}
            empty="No games have been played."
          />
        ) : (
          <p className="py-6 text-center text-sm text-[var(--text-muted)]">Loading…</p>
        )}
      </AdminCard>

      {drilldown ? <SessionResults sessionId={drilldown} /> : null}
    </div>
  );
}

function SessionResults({ sessionId }: { sessionId: string }) {
  const results = useAsync(() => api.sessionResults(sessionId), [sessionId]);
  return (
    <AdminCard title="Session results">
      {results.state.status === 'ready' ? (
        <DataTable
          caption="Results for this session"
          columns={[
            { key: 'rank', header: 'Rank', numeric: true, render: (row) => String(row.rank) },
            { key: 'name', header: 'Player', render: (row) => row.displayName },
            { key: 'team', header: 'Team', render: (row) => row.team ?? '—' },
            {
              key: 'score',
              header: 'Score',
              numeric: true,
              render: (row) => formatNumber(row.score),
            },
          ]}
          rows={results.state.data}
          rowKey={(row) => row.playerId}
          empty="This session has no results."
        />
      ) : (
        <p className="py-6 text-center text-sm text-[var(--text-muted)]">Loading…</p>
      )}
    </AdminCard>
  );
}
