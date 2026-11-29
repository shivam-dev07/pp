import { NavLink, Outlet } from 'react-router-dom';

import { useAuth, useAdminUser } from './auth-context.js';

/**
 * The authenticated admin shell (P9).
 *
 * A fixed sidebar with the five areas, and the workspace name in the header so someone signed into two
 * customers' accounts can tell which one they are looking at — the single most common way a
 * multi-tenant tool causes damage.
 */
const NAV = [
  { to: '/admin/events', label: 'Events', end: false },
  { to: '/admin/packs', label: 'Content', end: false },
  { to: '/admin/results', label: 'Results', end: false },
  { to: '/admin/branding', label: 'Branding', end: false },
] as const;

export function AdminShell() {
  const user = useAdminUser();
  const { signOut } = useAuth();

  return (
    <div className="flex min-h-dvh bg-[var(--surface-sunken)]">
      <aside className="flex w-56 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface-raised)]">
        <div className="border-b border-[var(--border)] px-4 py-4">
          <p className="text-xs font-semibold tracking-widest uppercase text-[var(--text-muted)]">
            Workspace
          </p>
          <p className="truncate text-sm font-bold" title={user.tenant.slug}>
            {user.tenant.name}
          </p>
          <p className="truncate font-mono text-xs text-[var(--text-muted)]">{user.tenant.slug}</p>
        </div>

        <nav aria-label="Admin sections" className="flex-1 space-y-0.5 p-2">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `block rounded-[var(--radius-sm)] px-3 py-2 text-sm font-medium ${
                  isActive
                    ? 'bg-[var(--surface-sunken)] text-[var(--text)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-sunken)] hover:text-[var(--text)]'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="space-y-2 border-t border-[var(--border)] p-3">
          <div className="px-1">
            <p className="truncate text-sm font-medium">{user.displayName}</p>
            <p className="truncate text-xs text-[var(--text-muted)]">
              {user.email} · {user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full rounded-[var(--radius-sm)] border border-[var(--border)] px-3 py-1.5 text-sm font-semibold hover:bg-[var(--surface-sunken)]"
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-x-hidden p-6">
        <Outlet />
      </main>
    </div>
  );
}
