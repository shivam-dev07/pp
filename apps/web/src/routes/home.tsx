import { Link } from 'react-router-dom';

export function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-center justify-center gap-8 p-6 text-center">
      <div className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-widest text-indigo-400">
          Party Platform
        </p>
        <h1 className="text-4xl font-black tracking-tight sm:text-6xl">
          Corporate party games, phones as controllers.
        </h1>
        <p className="mx-auto max-w-2xl text-lg text-gray-400">
          Put the host screen on a projector, let everyone scan the code, and play. No app install.
        </p>
      </div>
      <nav className="flex flex-wrap items-center justify-center gap-3">
        <Link
          className="rounded-xl bg-indigo-500 px-6 py-3 font-semibold text-white hover:bg-indigo-400"
          to="/host"
        >
          Open host screen
        </Link>
        <Link
          className="rounded-xl bg-gray-800 px-6 py-3 font-semibold text-gray-100 hover:bg-gray-700"
          to="/play"
        >
          Join with a code
        </Link>
        <Link
          className="rounded-xl border border-gray-700 px-6 py-3 font-semibold text-gray-200 hover:bg-gray-800"
          to="/admin"
        >
          Admin
        </Link>
      </nav>
    </main>
  );
}
