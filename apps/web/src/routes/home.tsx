import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

export function HomePage() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex min-h-dvh max-w-4xl flex-col items-center justify-center gap-8 p-6 text-center">
      <div className="space-y-3">
        <p className="text-label font-semibold tracking-widest text-brand uppercase">
          {t('app.name')}
        </p>
        <h1 className="text-display font-extrabold text-text">
          Corporate party games, phones as controllers.
        </h1>
        <p className="mx-auto max-w-2xl text-body text-text-muted">
          Put the host screen on a projector, let everyone scan the code, and play. No app install.
        </p>
      </div>
      <nav className="flex flex-wrap items-center justify-center gap-3">
        <Link
          className="min-h-tap rounded-lg bg-brand px-6 py-3 font-semibold text-brand-contrast shadow-sm transition-shadow duration-fast hover:shadow-md"
          to="/host"
        >
          Open host screen
        </Link>
        <Link
          className="min-h-tap rounded-lg border border-border bg-surface px-6 py-3 font-semibold text-text shadow-sm transition-shadow duration-fast hover:shadow-md"
          to="/play"
        >
          Join with a code
        </Link>
        <Link
          className="min-h-tap rounded-lg border-2 border-brand px-6 py-3 font-semibold text-brand"
          to="/admin"
        >
          Admin
        </Link>
        <Link
          className="min-h-tap px-3 py-3 font-semibold text-text-muted underline"
          to="/styleguide"
        >
          Design system
        </Link>
      </nav>
    </main>
  );
}
