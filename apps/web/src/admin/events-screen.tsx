import { Link } from 'react-router-dom';

import { api, type AdminEvent } from './api.js';
import {
  AdminCard,
  Button,
  DataTable,
  ErrorBanner,
  formatWhen,
  StatusPill,
  type Column,
} from './ui.js';
import { useAsync } from './use-async.js';

/**
 * The event list (P9).
 *
 * A calendar was the obvious alternative and is the wrong default: events are few, the questions people
 * ask are "what is coming up" and "which one is a draft", and a list sorted by date answers both at a
 * glance where a month grid hides anything outside the visible month.
 */
export function EventsScreen() {
  const { state, reload } = useAsync(() => api.listEvents(), []);

  const columns: Column<AdminEvent>[] = [
    {
      key: 'title',
      header: 'Event',
      render: (row) => (
        <Link to={`/admin/events/${row.id}`} className="font-medium hover:underline">
          {row.title}
        </Link>
      ),
    },
    { key: 'when', header: 'Scheduled', render: (row) => formatWhen(row.scheduledAt) },
    { key: 'status', header: 'Status', render: (row) => <StatusPill status={row.status} /> },
    {
      key: 'games',
      header: 'Games',
      render: (row) =>
        row.games.length === 0 ? (
          <span className="text-[var(--text-muted)]">—</span>
        ) : (
          row.games.map((game) => game.gameId).join(' → ')
        ),
    },
    {
      key: 'actions',
      header: '',
      numeric: true,
      render: (row) => (
        <Link
          to={`/admin/events/${row.id}`}
          className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          Edit
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Events</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Schedule an event, pick its games, then start it from the host screen.
          </p>
        </div>
        <Link to="/admin/events/new">
          <Button variant="primary">New event</Button>
        </Link>
      </header>

      {state.status === 'error' ? <ErrorBanner error={state.error} onDismiss={reload} /> : null}

      <AdminCard>
        {state.status === 'loading' ? (
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">Loading events…</p>
        ) : state.status === 'ready' ? (
          <DataTable
            caption="Events"
            columns={columns}
            rows={state.data}
            rowKey={(row) => row.id}
            empty={
              <span>
                No events yet.{' '}
                <Link to="/admin/events/new" className="font-semibold underline">
                  Create the first one
                </Link>
                .
              </span>
            }
          />
        ) : null}
      </AdminCard>
    </div>
  );
}
