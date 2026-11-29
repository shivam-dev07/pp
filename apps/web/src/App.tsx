import { Suspense, lazy } from 'react';
import { Link, Route, Routes } from 'react-router-dom';

import { AdminPage } from './routes/admin';
import { HomePage } from './routes/home';
import { HostPage } from './routes/host';
import { PlayPage } from './routes/play';
import { SubmitPage } from './routes/submit';

// The styleguide is a development reference surface; it must never weigh down the player bundle.
const StyleguidePage = lazy(async () => {
  const mod = await import('./routes/styleguide');
  return { default: mod.StyleguidePage };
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

export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/host" element={<HostPage />} />
      <Route path="/play" element={<PlayPage />} />
      <Route path="/admin" element={<AdminPage />} />
      {/* Colleague fun-fact form. The token in the path is the only credential it needs. */}
      <Route path="/submit/:token" element={<SubmitPage />} />
      <Route
        path="/styleguide"
        element={
          <Suspense
            fallback={<p className="p-8 text-body text-text-muted">Loading the design system…</p>}
          >
            <StyleguidePage />
          </Suspense>
        }
      />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
