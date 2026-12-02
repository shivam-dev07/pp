import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

/**
 * The public face of the platform.
 *
 * Three jobs, in this order:
 *   1. tell a first-time visitor in one screen what this is and how they play it;
 *   2. show the games so an organiser can picture the evening;
 *   3. route the two real roles — the person hosting, and the people playing — without making anyone
 *      read a menu. The admin and the design system are *not* here any more: they used to sit in the
 *      same row of buttons as "Open host screen", which is how a facilitator ended up on the design
 *      system in front of a room of people.
 */

/** The catalogue, in the order a good party uses it: warm-up, mixer, spectacle, closer. */
const GAMES = [
  {
    id: 'trivia',
    emoji: '🧠',
    name: 'Quiz Show',
    blurb: 'Fastest correct answer wins the most points. Speed streaks stack up across ten rounds.',
    players: '2–500',
    minutes: '10–15',
    feel: 'Competitive',
    tint: 'bg-[linear-gradient(135deg,var(--game-trivia-from),var(--game-trivia-to))]',
  },
  {
    id: 'bluff',
    emoji: '🎭',
    name: 'Balderdash',
    blurb: 'Everyone writes a convincing lie for a real, ridiculous fact. Then the room votes.',
    players: '3–500',
    minutes: '10–15',
    feel: 'Cheeky',
    tint: 'bg-[linear-gradient(135deg,var(--game-bluff-from),var(--game-bluff-to))]',
  },
  {
    id: 'survey',
    emoji: '🗳️',
    name: 'Family Feud',
    blurb: 'Teams guess the most popular answers from a survey of your own office.',
    players: '4–500',
    minutes: '15–20',
    feel: 'Team spirit',
    tint: 'bg-[linear-gradient(135deg,var(--game-survey-from),var(--game-survey-to))]',
  },
  {
    id: 'draw',
    emoji: '🎨',
    name: 'Speed Draw',
    blurb: 'One player draws on their phone, everyone else races to type the answer first.',
    players: '3–500',
    minutes: '10–15',
    feel: 'Chaotic',
    tint: 'bg-[linear-gradient(135deg,var(--game-draw-from),var(--game-draw-to))]',
  },
  {
    id: 'colleague',
    emoji: '🕵️',
    name: 'Guess the Colleague',
    blurb: 'Anonymous fun facts about the people at the party. Guess who said what.',
    players: '5–500',
    minutes: '10–15',
    feel: 'Heartwarming',
    tint: 'bg-[linear-gradient(135deg,var(--game-colleague-from),var(--game-colleague-to))]',
  },
  {
    id: 'festive',
    emoji: '🎄',
    name: 'Christmas & Bible Quiz',
    blurb:
      'The quiz you already know, wearing a paper crown. The Nativity, carols and scripture, drawn from a 52-question festive bank.',
    players: '2–500',
    minutes: '10–15',
    feel: 'Festive',
    tint: 'bg-[linear-gradient(135deg,var(--game-festive-from),var(--game-festive-to))]',
  },
] as const;

const STEPS = [
  {
    n: '1',
    title: 'Put the host screen on a big display',
    body: 'Laptop into the projector or the meeting-room TV. Sign in, name the room, done.',
  },
  {
    n: '2',
    title: 'Everyone scans the code',
    body: 'A QR code fills the screen. Phones open a browser — no app store, no account, no install.',
  },
  {
    n: '3',
    title: 'Pick a game and press start',
    body: 'Questions, scoring, timers and the leaderboard are all handled for you between rounds.',
  },
] as const;

export function HomePage() {
  const { t } = useTranslation();

  return (
    <div className="min-h-dvh bg-surface text-text">
      {/* ---------- nav ---------- */}
      <header className="sticky top-0 z-20 border-b border-border/60 bg-surface/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span aria-hidden className="text-h2">
              🎉
            </span>
            <span className="text-h3 font-extrabold tracking-tight">{t('app.name')}</span>
          </Link>
          <nav className="flex items-center gap-2">
            <a className="hidden text-label text-text-muted hover:text-text sm:block" href="#games">
              Games
            </a>
            <a className="hidden text-label text-text-muted hover:text-text sm:block" href="#how">
              How it works
            </a>
            <Link
              className="min-h-tap rounded-lg border border-border bg-surface px-4 py-2 text-label font-semibold shadow-sm transition-shadow duration-fast hover:shadow-md"
              to="/play"
            >
              Join a game
            </Link>
          </nav>
        </div>
      </header>

      {/* ---------- hero ---------- */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_60%_at_50%_-10%,color-mix(in_oklab,var(--brand)_26%,transparent),transparent_70%)]"
        />
        <div className="relative mx-auto flex max-w-4xl flex-col items-center gap-6 px-5 pt-16 pb-14 text-center sm:pt-24">
          <p className="rounded-full border border-brand/30 bg-brand-soft px-4 py-1.5 text-label font-semibold text-brand-ink">
            Five games · Everyone plays on their phone · Zero installs
          </p>
          <h1 className="text-display font-extrabold leading-[1.05] tracking-tight">
            The office party that
            <span className="bg-gradient-to-r from-[var(--brand)] to-[var(--accent)] bg-clip-text text-transparent">
              {' '}
              plays itself
            </span>
          </h1>
          <p className="max-w-2xl text-body text-text-muted">
            A quiz show, a bluffing round, family feud, speed drawing and a guess-who — all run from
            one screen, all played on the phones already in everyone&apos;s pockets.
          </p>
          <div className="flex w-full flex-col items-stretch gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Link
              className="min-h-tap rounded-xl bg-brand px-7 py-3.5 text-h3 font-bold text-brand-contrast shadow-md transition-transform duration-fast hover:shadow-lg active:scale-[0.98]"
              to="/host"
            >
              Host a party
            </Link>
            <Link
              className="min-h-tap rounded-xl border border-border bg-surface-raised px-7 py-3.5 text-h3 font-bold shadow-sm transition-shadow duration-fast hover:shadow-md"
              to="/play"
            >
              Join with a code
            </Link>
          </div>
          <p className="text-label text-text-subtle">
            Hosts sign in · Players just need the room code
          </p>
        </div>
      </section>

      {/* ---------- games ---------- */}
      <section id="games" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-16">
        <div className="mb-8 flex flex-col gap-2">
          <h2 className="text-h1 font-extrabold tracking-tight">Five ways to break the ice</h2>
          <p className="max-w-2xl text-body text-text-muted">
            Run them in this order for a full evening, or pick one when you have forty minutes and a
            room of people who do not know each other yet.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GAMES.map((game) => (
            <article
              key={game.id}
              className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface-raised shadow-sm transition-shadow duration-fast hover:shadow-lg"
            >
              <div className={`flex h-24 items-center justify-between ${game.tint} px-5`}>
                <span aria-hidden className="text-display leading-none drop-shadow">
                  {game.emoji}
                </span>
                <span className="rounded-full bg-black/25 px-3 py-1 text-label font-semibold text-white backdrop-blur">
                  {game.feel}
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-2 p-5">
                <h3 className="text-h3 font-bold">{game.name}</h3>
                <p className="flex-1 text-body text-text-muted">{game.blurb}</p>
                <dl className="mt-2 flex gap-4 text-label text-text-subtle">
                  <div>
                    <dt className="inline">Players </dt>
                    <dd className="inline font-semibold text-text-muted">{game.players}</dd>
                  </div>
                  <div>
                    <dt className="inline">Runs </dt>
                    <dd className="inline font-semibold text-text-muted">{game.minutes} min</dd>
                  </div>
                </dl>
              </div>
            </article>
          ))}

          {/* A fifth tile would leave a hole in a 3-up grid; this fills it with the invitation. */}
          <article className="flex flex-col justify-center gap-3 rounded-2xl border-2 border-dashed border-brand/40 bg-brand-soft/50 p-6 text-center">
            <p aria-hidden className="text-display leading-none">
              🥳
            </p>
            <h3 className="text-h3 font-bold text-brand-ink">Chain them together</h3>
            <p className="text-body text-text-muted">
              The leaderboard carries across every game, so one room code can run the whole evening.
            </p>
            <Link className="mt-1 font-semibold text-brand underline" to="/host">
              Set one up →
            </Link>
          </article>
        </div>
      </section>

      {/* ---------- how ---------- */}
      <section id="how" className="scroll-mt-20 border-y border-border bg-[var(--surface-sunken)]">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="mb-8 text-h1 font-extrabold tracking-tight">Up and running in a minute</h2>
          <ol className="grid gap-6 md:grid-cols-3">
            {STEPS.map((step) => (
              <li key={step.n} className="flex flex-col gap-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-h3 font-extrabold text-brand-contrast">
                  {step.n}
                </span>
                <h3 className="text-h3 font-bold">{step.title}</h3>
                <p className="text-body text-text-muted">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ---------- hosting vs playing ---------- */}
      <section className="mx-auto max-w-6xl px-5 py-16">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-raised p-7 shadow-sm">
            <h3 className="text-h2 font-extrabold">Hosting?</h3>
            <p className="text-body text-text-muted">
              You run the big screen: the room code, the game queue, the leaderboard between rounds.
              Hosting is sign-in only — that keeps a passer-by from ending the room mid-question.
            </p>
            <Link className="font-semibold text-brand underline" to="/host">
              Host sign-in →
            </Link>
          </div>
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-raised p-7 shadow-sm">
            <h3 className="text-h2 font-extrabold">Playing?</h3>
            <p className="text-body text-text-muted">
              Scan the code on the projector, or type the room code here. A name is the only thing
              we ask for — no account, no email, no download.
            </p>
            <Link className="font-semibold text-brand underline" to="/play">
              Join a room →
            </Link>
          </div>
        </div>
      </section>

      {/* ---------- footer ---------- */}
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-8 text-label text-text-subtle sm:flex-row">
          <p>{t('app.name')} · Built for offices that would rather play than ice-break.</p>
          <nav className="flex items-center gap-4">
            <Link className="hover:text-text-muted" to="/host">
              Host
            </Link>
            <Link className="hover:text-text-muted" to="/play">
              Play
            </Link>
            {/* Kept for operators, out of the way of the two buttons people actually need. */}
            <Link className="hover:text-text-muted" to="/admin">
              Admin
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
