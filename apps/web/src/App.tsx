import { Link, Route, Routes } from 'react-router-dom';

import { AdminPage } from './routes/admin';
import { HomePage } from './routes/home';
import { HostPage } from './routes/host';
import { PlayPage } from './routes/play';

function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-3xl font-bold">Page not found</h1>
      <p className="text-gray-400">That address is not part of the party platform.</p>
      <Link className="text-indigo-400 underline" to="/">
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
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
