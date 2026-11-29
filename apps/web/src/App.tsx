import { Suspense, lazy, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';

import { AdminShell } from './admin/admin-shell';
import { AuthProvider, useAuth } from './admin/auth-context';
import { LoginScreen } from './admin/login-screen';
import { ErrorBoundary } from './components/error-boundary';
import { HomePage } from './routes/home';
import { HostPage } from './routes/host';
import { PlayPage } from './routes/play';
import { SubmitPage } from './routes/submit';

// The styleguide is a development reference surface; it must never weigh down the player bundle.
const StyleguidePage = lazy(async () => {
  const mod = await import('./routes/styleguide');
  return { default: mod.StyleguidePage };
});

/*
 * The admin is a separate application with its own bundle, auth, and visual language. Loading it
 * lazily keeps its screens, the CSV importer and the contrast maths out of what a player on hotel wifi
 * has to download before the room code appears.
 */
const EventsScreen = lazy(async () => {
  const mod = await import('./admin/events-screen');
  return { default: mod.EventsScreen };
});
const EventWizardScreen = lazy(async () => {
  const mod = await import('./admin/event-wizard-screen');
  return { default: mod.EventWizardScreen };
});
const PacksScreen = lazy(async () => {
  const mod = await import('./admin/packs-screen');
  return { default: mod.PacksScreen };
});
const ResultsScreen = lazy(async () => {
  const mod = await import('./admin/results-screen');
  return { default: mod.ResultsScreen };
});
const BrandingScreen = lazy(async () => {
  const mod = await import('./admin/branding-screen');
  return { default: mod.BrandingScreen };
});

function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-h1 font-bold">Page not found</h1>
      <p className="text-body text-text-muted">That address is not part of the party platform.</p>
      <Link className="text-brand underline" to="/">
        Back home
      </Link>
    </main>
  );
}

function AdminLoading() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--surface-sunken)] p-6">
      <p className="text-sm text-[var(--text-muted)]">Loading the admin…</p>
    </main>
  );
}

/**
 * Gate for the admin subtree.
 *
 * Nothing inside renders until the session is known, so a signed-out visitor never sees a flash of the
 * dashboard and a signed-in one never sees the login form.
 */
function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  if (state.status === 'loading') return <AdminLoading />;
  if (state.status === 'signed-out') return <LoginScreen />;
  return <>{children}</>;
}

function AdminRoutes() {
  return (
    <RequireAuth>
      <Suspense fallback={<AdminLoading />}>
        <Routes>
          <Route element={<AdminShell />}>
            <Route index element={<Navigate to="/admin/events" replace />} />
            <Route path="events" element={<EventsScreen />} />
            <Route path="events/new" element={<EventWizardScreen />} />
            <Route path="events/:eventId" element={<EventWizardRoute />} />
            <Route path="packs" element={<PacksScreen />} />
            <Route path="results" element={<ResultsScreen />} />
            <Route path="branding" element={<BrandingScreen />} />
          </Route>
        </Routes>
      </Suspense>
    </RequireAuth>
  );
}

/** Reads the event id out of the URL for the wizard. */
function EventWizardRoute() {
  const { eventId } = useParams();
  const id = eventId ?? '';
  // Keying on the id discards the previous event's draft; without it React would reuse the component
  // and briefly show the wrong event's fields.
  return <EventWizardScreen key={id} eventId={id} />;
}

export function App() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <ErrorBoundary label="home">
            <HomePage />
          </ErrorBoundary>
        }
      />
      <Route
        path="/host"
        element={
          <ErrorBoundary label="host">
            <HostPage />
          </ErrorBoundary>
        }
      />
      <Route
        path="/play"
        element={
          <ErrorBoundary label="player">
            <PlayPage />
          </ErrorBoundary>
        }
      />
      <Route
        path="/admin/*"
        element={
          <ErrorBoundary label="admin">
            <AuthProvider>
              <AdminRoutes />
            </AuthProvider>
          </ErrorBoundary>
        }
      />
      {/* Colleague fun-fact form. The token in the path is the only credential it needs. */}
      <Route
        path="/submit/:token"
        element={
          <ErrorBoundary label="submission">
            <SubmitPage />
          </ErrorBoundary>
        }
      />
      <Route
        path="/styleguide"
        element={
          <ErrorBoundary label="styleguide">
            <Suspense
              fallback={<p className="p-8 text-body text-text-muted">Loading the design system…</p>}
            >
              <StyleguidePage />
            </Suspense>
          </ErrorBoundary>
        }
      />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
