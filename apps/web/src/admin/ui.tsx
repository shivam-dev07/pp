import type { ReactNode } from 'react';

/**
 * Admin UI primitives (P9).
 *
 * The admin is deliberately a *dense data tool*, not a party surface: people use it at a desk, before
 * an event, sometimes under time pressure, and the job is to see a lot and act precisely. So small
 * type, tight rows, a lot of information per screen — the opposite of the player UI, which is large and
 * sparse. The event wizard is the one exception, because it is sequential and benefits from room.
 *
 * These are local to the admin rather than added to the design-token package: the player UI must not
 * grow components it does not use, and their visual language is intentionally different.
 */

export function AdminCard({
  title,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-raised)] ${className}`}
    >
      {(title ?? actions) && (
        <header className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-4 py-3">
          {title ? (
            <h2 className="text-sm font-semibold tracking-wide uppercase text-[var(--text-muted)]">
              {title}
            </h2>
          ) : (
            <span />
          )}
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export type Column<Row> = {
  key: string;
  header: string;
  /** Right-align numbers; the default is left. */
  numeric?: boolean;
  render: (row: Row) => ReactNode;
};

/**
 * A table for the admin's lists.
 *
 * Rendered as a real `<table>` rather than CSS grid so screen readers announce row and column
 * relationships; a data tool that a keyboard user cannot navigate is not a data tool.
 */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  empty,
  caption,
}: {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  empty?: ReactNode;
  caption?: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-[var(--text-muted)]">
        {empty ?? 'Nothing here yet.'}
      </p>
    );
  }
  return (
    <div className="-mx-4 -my-4 overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className="border-b border-[var(--border)]">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`px-4 py-2 text-xs font-semibold tracking-wide uppercase text-[var(--text-muted)] ${
                  column.numeric ? 'text-right' : 'text-left'
                }`}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface-sunken)]"
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={`px-4 py-2 align-middle ${column.numeric ? 'text-right tabular-nums' : 'text-left'}`}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';

const BUTTON_VARIANTS = {
  primary: 'bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90',
  secondary:
    'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-sunken)]',
  danger:
    'border border-[var(--danger,#e5484d)] text-[var(--danger,#e5484d)] hover:bg-[var(--surface-sunken)]',
  ghost: 'text-[var(--text-muted)] hover:bg-[var(--surface-sunken)] hover:text-[var(--text)]',
} as const;

export type ButtonVariant = keyof typeof BUTTON_VARIANTS;

export function Button({
  children,
  onClick,
  variant = 'secondary',
  type = 'button',
  disabled,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  type?: 'button' | 'submit';
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]}`}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? (
        // `role="alert"` so a screen reader announces a validation failure when it appears, rather
        // than leaving the user to discover it on the next tab.
        <p role="alert" className="text-xs text-[var(--danger,#e5484d)]">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-[var(--text-muted)]">{hint}</p>
      ) : null}
    </div>
  );
}

export const inputClass =
  'w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]';

const STATUS_STYLES: Record<string, string> = {
  draft: 'bg-[var(--surface-sunken)] text-[var(--text-muted)]',
  scheduled: 'bg-[#e0edff] text-[#1d4ed8]',
  live: 'bg-[#dcfce7] text-[#15803d]',
  completed: 'bg-[var(--surface-sunken)] text-[var(--text)]',
  archived: 'bg-[var(--surface-sunken)] text-[var(--text-muted)]',
};

export function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${
        STATUS_STYLES[status] ?? STATUS_STYLES.draft
      }`}
    >
      {status}
    </span>
  );
}

/** A banner for errors that are not field-specific. */
export function ErrorBanner({
  error,
  onDismiss,
}: {
  error: { message: string; details?: { path: string; message: string; index?: number }[] } | null;
  onDismiss?: () => void;
}) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--danger,#e5484d)] bg-[var(--surface)] px-3 py-2 text-sm"
    >
      <div className="space-y-1">
        <p className="font-semibold text-[var(--danger,#e5484d)]">{error.message}</p>
        {error.details && error.details.length > 0 ? (
          <ul className="list-disc pl-4 text-xs text-[var(--text-muted)]">
            {error.details.slice(0, 6).map((detail, index) => (
              <li key={`${detail.path}-${String(index)}`}>
                {detail.index === undefined ? '' : `Row ${String(detail.index + 1)}: `}
                {detail.path ? <code className="font-mono">{detail.path}</code> : null}{' '}
                {detail.message}
              </li>
            ))}
            {error.details.length > 6 ? <li>…and {error.details.length - 6} more</li> : null}
          </ul>
        ) : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
          aria-label="Dismiss"
        >
          Dismiss
        </button>
      ) : null}
    </div>
  );
}

/** Formats an ISO timestamp for a desk user's local time. */
export function formatWhen(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function formatNumber(value: number): string {
  return value.toLocaleString();
}
