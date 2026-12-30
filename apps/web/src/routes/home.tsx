import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  GAME_ICONS,
  IconArrow,
  IconBolt,
  IconChain,
  IconCheck,
  IconPhone,
  IconQuiz,
  IconScreen,
} from '../components/icons';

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
 *
 * ## What changed and why
 *
 * The first version was assembled from plausible pieces and showed it:
 *
 *   - Emoji at 56px as the game icons. Every OS draws them differently, they bring their own colour
 *     that fights the card tint behind them, and they cannot align optically with type. Replaced with
 *     a stroke icon set (`components/icons.tsx`) that inherits `currentColor`.
 *   - Cards in one row were 276px and 300px tall, because each one sized to its own blurb. A row of
 *     unequal cards is the single loudest "not finished" signal on a page, so the card is now a grid
 *     with `h-full` and a clamped blurb.
 *   - A flat 24px rainbow strip with the icon floating in the corner. The header is now a tinted art
 *     panel that carries the game's identity as a soft gradient and a watermark glyph, so the colour
 *     reads as brand rather than as a progress bar.
 *   - The sections were four unrelated slabs. The hero, the catalogue and the steps now share one
 *     rhythm, one measure for body copy, and one eyebrow treatment.
 *
 * Deliberately kept: no invented statistics, no fake testimonials, no stock photography. Every claim
 * on this page is something the product actually does — which is also why the step that says "no app
 * store, no install" is true and stated plainly.
 */

type Game = {
  id: string;
  /** Direct link to the game's own playable page (solo demo), when it has one. */
  href?: string;
  name: string;
  blurb: string;
  players: string;
  minutes: string;
  feel: string;
  /** Tailwind gradient classes built from the per-game tokens in `tokens.css`. */
  tint: string;
};

/** The catalogue, in the order a good party uses it: warm-up, mixer, spectacle, closer. */
const GAMES: Game[] = [
  {
    id: 'trivia',
    name: 'Quiz Show',
    blurb:
      'Fastest correct answer wins the most points. Speed streaks stack up across ten rounds, so a slow start is not a lost night.',
    players: '2–499',
    minutes: '10–15',
    feel: 'Competitive',
    tint: 'from-[var(--game-trivia-from)] to-[var(--game-trivia-to)]',
  },
  {
    id: 'bluff',
    name: 'Balderdash',
    blurb:
      'Everyone writes a convincing lie for a real, ridiculous fact. Then the room votes on which one is true.',
    players: '3–499',
    minutes: '10–15',
    feel: 'Cheeky',
    tint: 'from-[var(--game-bluff-from)] to-[var(--game-bluff-to)]',
  },
  {
    id: 'survey',
    name: 'Family Feud',
    blurb:
      'Teams guess the most popular answers from a survey of your own office. The results are always more revealing than the room expects.',
    players: '4–499',
    minutes: '15–20',
    feel: 'Team spirit',
    tint: 'from-[var(--game-survey-from)] to-[var(--game-survey-to)]',
  },
  {
    id: 'draw',
    name: 'Speed Draw',
    blurb:
      'One player draws on their phone while everyone else races to type the answer first. Skill is optional; speed is not.',
    players: '3–499',
    minutes: '10–15',
    feel: 'Chaotic',
    tint: 'from-[var(--game-draw-from)] to-[var(--game-draw-to)]',
  },
  {
    id: 'colleague',
    name: 'Guess the Colleague',
    blurb:
      'Anonymous fun facts from the people in the room. Guess who said what — it works best after people have stopped being polite.',
    players: '5–499',
    minutes: '10–15',
    feel: 'Heartwarming',
    tint: 'from-[var(--game-colleague-from)] to-[var(--game-colleague-to)]',
  },
  {
    id: 'festive',
    name: 'Christmas & Bible Quiz',
    blurb:
      'The quiz you already know, wearing a paper crown. The Nativity, carols and scripture, drawn from a 52-question festive bank.',
    players: '2–499',
    minutes: '10–15',
    feel: 'Festive',
    tint: 'from-[var(--game-festive-from)] to-[var(--game-festive-to)]',
  },
  {
    id: 'quick-bell',
    href: '/nightshift.html?game=0',
    name: 'Quick Bell',
    blurb:
      'Buzz first to get 12 seconds to answer. Miss and your rivals get a shot at the same question.',
    players: '2–16',
    minutes: '3–5',
    feel: 'Fastest finger',
    tint: 'from-[var(--game-trivia-from)] to-[var(--game-trivia-to)]',
  },
  {
    id: 'punchline',
    href: '/nightshift.html?game=1',
    name: 'Punchline Club',
    blurb:
      'Write a funny response, then vote for a favourite. The writers are revealed after each vote.',
    players: '3–12',
    minutes: '5–10',
    feel: 'Comedy',
    tint: 'from-[var(--game-bluff-from)] to-[var(--game-bluff-to)]',
  },
  {
    id: 'blackjack',
    href: '/nightshift.html?game=2',
    name: 'Blackjack',
    blurb: 'Hit or stand against the dealer. Get as close to 21 as you can without going over.',
    players: '1–5',
    minutes: '2–5',
    feel: 'Cards',
    tint: 'from-[var(--game-colleague-from)] to-[var(--game-colleague-to)]',
  },
  {
    id: 'four',
    href: '/nightshift.html?game=3',
    name: 'Four in a Row',
    blurb:
      'Drop a disc into any open column. Line up four in any direction before your opponent does.',
    players: '2',
    minutes: '5–10',
    feel: 'Strategy',
    tint: 'from-[var(--game-survey-from)] to-[var(--game-survey-to)]',
  },
  {
    id: 'eights',
    href: '/nightshift.html?game=4',
    name: 'Crazy Eights',
    blurb: 'Match the suit or rank. Play an eight to switch suits and race to empty your hand.',
    players: '2–8',
    minutes: '5–10',
    feel: 'Cards',
    tint: 'from-[var(--game-draw-from)] to-[var(--game-draw-to)]',
  },
  {
    id: 'sunset',
    href: '/sunset.html',
    name: 'Sunset Relay',
    blurb:
      'A 20-car arcade sprint over two laps. Auto throttle, rockets, mines and turbo pads — first across the line wins.',
    players: '2–20',
    minutes: '2–5',
    feel: 'Racing',
    tint: 'from-[var(--game-sunset-from)] to-[var(--game-sunset-to)]',
  },
  {
    id: 'mela',
    href: '/mela.html',
    name: 'Midnight Mela',
    blurb:
      'A shared carnival console with two games: Saanp Seedhi Sabotage, the snake-and-ladder board with sabotage cards, and Dhakka Mukki, the push-out arena brawl.',
    players: '3–24',
    minutes: '10–20',
    feel: 'Carnival',
    tint: 'from-[var(--game-mela-from)] to-[var(--game-mela-to)]',
  },
];

const STEPS = [
  {
    n: '1',
    title: 'Put the host screen on a big display',
    body: 'Laptop into the projector or the meeting-room TV. Sign in, name the room, done.',
    Icon: IconScreen,
  },
  {
    n: '2',
    title: 'Everyone scans the code',
    body: 'A QR code fills the screen. Phones open a browser — no app store, no account, no install.',
    Icon: IconPhone,
  },
  {
    n: '3',
    title: 'Pick a game and press start',
    body: 'Questions, scoring, timers and the leaderboard are handled for you between rounds.',
    Icon: IconBolt,
  },
];

/** A short factual claim, not a statistic we cannot support. */
const PROOF = [
  '500 seats including the host',
  'No install, no account',
  'One room code for the whole evening',
];

export function HomePage() {
  const { t } = useTranslation();

  return (
    <div className="min-h-dvh bg-surface text-text">
      {/* ---------- nav ---------- */}
      <header className="sticky top-0 z-20 border-b border-border/60 bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-2.5">
          <Link to="/" className="inline-flex min-h-tap items-center gap-2.5">
            <span
              aria-hidden
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-brand-contrast shadow-sm"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
                <path d="M12 2.6 14 8l5.4 2-5.4 2-2 5.4-2-5.4L4.6 10 10 8l2-5.4Z" />
                <circle cx="6.5" cy="17.5" r="1.6" />
                <circle cx="17.5" cy="18" r="1.2" />
              </svg>
            </span>
            <span className="text-h3 font-extrabold tracking-tight">{t('app.name')}</span>
          </Link>
          <nav className="flex items-center gap-1">
            <a
              className="hidden min-h-tap items-center rounded-lg px-3 text-label font-medium text-text-muted transition-colors duration-fast hover:bg-surface-sunken hover:text-text sm:inline-flex"
              href="#games"
            >
              Games
            </a>
            <a
              className="hidden min-h-tap items-center rounded-lg px-3 text-label font-medium text-text-muted transition-colors duration-fast hover:bg-surface-sunken hover:text-text sm:inline-flex"
              href="#how"
            >
              How it works
            </a>
            <Link
              className="ml-1 inline-flex min-h-tap items-center rounded-lg border border-border bg-surface px-4 text-label font-semibold shadow-sm transition-colors duration-fast hover:border-brand/40 hover:text-brand-ink"
              to="/play"
            >
              Join a game
            </Link>
          </nav>
        </div>
      </header>

      {/* ---------- hero ---------- */}
      <section className="relative overflow-hidden">
        {/* Layered light: one warm brand bloom, one cool counterweight. Two layers read as depth;
            one reads as a smudge. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_-8%,color-mix(in_oklab,var(--brand)_22%,transparent),transparent_72%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 top-10 h-[28rem] w-[28rem] rounded-full bg-[radial-gradient(circle,color-mix(in_oklab,var(--accent)_16%,transparent),transparent_68%)] blur-2xl"
        />

        <div className="relative mx-auto flex max-w-4xl flex-col items-center gap-6 px-5 pt-14 pb-16 text-center sm:pt-20">
          <p className="inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand-soft px-3.5 py-1.5 text-label font-semibold text-brand-ink">
            <span
              aria-hidden
              className="h-1.5 w-1.5 rounded-full bg-brand"
              style={{ boxShadow: '0 0 0 3px color-mix(in oklab, var(--brand) 22%, transparent)' }}
            />
            13 games · one room code · Play on phones
          </p>

          <h1 className="text-balance text-display font-extrabold leading-[1.04] tracking-tight">
            The office party that{' '}
            <span className="bg-gradient-to-br from-[var(--brand)] to-[var(--accent)] bg-clip-text text-transparent">
              plays itself
            </span>
          </h1>

          <p className="max-w-2xl text-pretty text-lead leading-relaxed text-text-muted">
            A quiz show, a bluffing round, family feud, speed drawing and a guess-who on the big
            screen — plus five quick table games and the two new headliners: Sunset Relay, a 20-car
            arcade race, and Midnight Mela, a shared console for Saanp Seedhi Sabotage and Dhakka
            Mukki. All from one room code, all played on the phones already in everyone&apos;s
            pockets.
          </p>

          <div className="flex w-full flex-col items-stretch gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Link
              className="group inline-flex min-h-tap items-center justify-center gap-2 rounded-xl bg-brand px-7 py-3.5 text-lead font-bold text-brand-contrast shadow-[0_8px_24px_-6px_color-mix(in_oklab,var(--brand)_60%,transparent)] transition-all duration-fast hover:-translate-y-0.5 hover:shadow-[0_12px_28px_-6px_color-mix(in_oklab,var(--brand)_70%,transparent)] active:translate-y-0"
              to="/host"
            >
              Host a party
              <IconArrow
                aria-hidden
                className="h-4 w-4 transition-transform duration-fast group-hover:translate-x-0.5"
              />
            </Link>
            <Link
              className="inline-flex min-h-tap items-center justify-center rounded-xl border border-border bg-surface-raised px-7 py-3.5 text-lead font-bold shadow-sm transition-colors duration-fast hover:border-brand/40 hover:text-brand-ink"
              to="/play"
            >
              Join with a code
            </Link>
          </div>

          {/* Facts, not slogans: each of these is a real property of the product. */}
          <ul className="mt-1 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-label text-text-muted">
            {PROOF.map((item) => (
              <li key={item} className="inline-flex items-center gap-1.5">
                <IconCheck aria-hidden className="h-3.5 w-3.5 text-brand" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---------- games ---------- */}
      <section id="games" className="mx-auto max-w-6xl scroll-mt-20 px-5 pt-4 pb-16">
        <div className="mb-9 flex flex-col gap-2.5">
          <p className="text-label font-bold uppercase tracking-[0.14em] text-brand-ink">
            The catalogue
          </p>
          <h2 className="text-balance text-h1 font-extrabold tracking-tight">
            Thirteen games, one room code
          </h2>
          <p className="max-w-xl text-pretty text-body leading-relaxed text-text-muted">
            Run them in this order for a full evening, or pick one when you have forty minutes and a
            room of people who do not know each other yet.
          </p>
        </div>

        <div className="grid auto-rows-fr gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {GAMES.map((game) => {
            const Icon = GAME_ICONS[game.id] ?? IconQuiz;
            return (
              <article
                key={game.id}
                className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface-raised shadow-sm transition-all duration-base hover:-translate-y-1 hover:border-transparent hover:shadow-lg"
              >
                {/* Art header: the game's own gradient as a soft field, with a large watermark glyph
                    bleeding out of the corner so the panel has depth rather than being a flat bar. */}
                <div
                  className={`relative flex h-[104px] shrink-0 items-center overflow-hidden bg-gradient-to-br ${game.tint}`}
                >
                  <svg
                    aria-hidden
                    viewBox="0 0 24 24"
                    className="pointer-events-none absolute -bottom-6 -right-3 h-32 w-32 text-white/15 transition-transform duration-base group-hover:scale-110 group-hover:-rotate-6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.25}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <Icon />
                  </svg>
                  <div className="relative flex items-center gap-3 px-5">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/25 backdrop-blur-sm">
                      <svg
                        aria-hidden
                        viewBox="0 0 24 24"
                        className="h-[22px] w-[22px]"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.75}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <Icon />
                      </svg>
                    </span>
                    <span className="rounded-full bg-black/25 px-2.5 py-1 text-label font-semibold text-white backdrop-blur-sm">
                      {game.feel}
                    </span>
                  </div>
                </div>

                <div className="flex flex-1 flex-col gap-2.5 p-5">
                  <h3 className="text-h3 font-bold tracking-tight">{game.name}</h3>
                  {/* Clamped so a long blurb cannot make one card taller than its neighbours. */}
                  <p className="line-clamp-3 flex-1 text-body leading-relaxed text-text-muted">
                    {game.blurb}
                  </p>

                  {/*
                   * The meta row and the Try link share one bottom-aligned row.
                   *
                   * The Try link used to be a block after this row, which pushed the five new cards'
                   * meta up by 62px relative to the original six. Sharing the row (with a min-height
                   * so cards without a link match) puts every "Players / Runs" line on the same
                   * baseline across the whole grid again.
                   */}
                  <div className="mt-1 flex min-h-tap items-center justify-between gap-3 border-t border-border pt-3.5">
                    <dl className="flex min-h-tap items-center gap-4 whitespace-nowrap">
                      <div className="flex flex-col">
                        <dt className="text-[11px] font-semibold uppercase tracking-wider text-text-subtle">
                          Players
                        </dt>
                        <dd className="text-label font-bold tabular-nums text-text">
                          {game.players}
                        </dd>
                      </div>
                      <div className="h-6 w-px bg-border" aria-hidden />
                      <div className="flex flex-col">
                        <dt className="text-[11px] font-semibold uppercase tracking-wider text-text-subtle">
                          Runs
                        </dt>
                        <dd className="text-label font-bold tabular-nums text-text">
                          {game.minutes} min
                        </dd>
                      </div>
                    </dl>
                    {game.href && (
                      <a
                        href={game.href}
                        className="inline-flex min-h-tap shrink-0 items-center rounded-xl bg-brand px-3 text-label font-bold text-brand-contrast"
                      >
                        Try {game.name}
                      </a>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {/* Full-width closing strip: the point of the catalogue is that one code runs all of it. */}
        <div className="mt-5 flex flex-col items-start justify-between gap-4 overflow-hidden rounded-2xl border border-brand/25 bg-brand-soft/70 p-6 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-contrast shadow-sm">
              <IconChain aria-hidden className="h-5 w-5" />
            </span>
            <div className="flex flex-col gap-1">
              <h3 className="text-h3 font-bold text-brand-ink">Chain them together</h3>
              <p className="text-body leading-relaxed text-text-muted">
                The leaderboard carries across every game, so one room code can run the whole
                evening.
              </p>
            </div>
          </div>
          <Link
            className="group inline-flex min-h-tap shrink-0 items-center gap-2 rounded-xl bg-brand px-5 text-label font-bold text-brand-contrast shadow-sm transition-all duration-fast hover:-translate-y-0.5 hover:shadow-md active:translate-y-0"
            to="/host"
          >
            Set one up
            <IconArrow
              aria-hidden
              className="h-4 w-4 transition-transform duration-fast group-hover:translate-x-0.5"
            />
          </Link>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16" aria-label="Arcade racing">
        <div className="flex flex-wrap items-center gap-6 overflow-hidden rounded-3xl bg-[var(--sunset-art-sky)] p-6 text-white">
          <svg className="w-full rounded-2xl sm:w-64" viewBox="0 0 300 160" aria-hidden="true">
            <defs>
              <linearGradient id="riviera" x2="0" y2="1">
                <stop stopColor="var(--sunset-art-dusk)" />
                <stop offset="1" stopColor="var(--sunset-art-glow)" />
              </linearGradient>
            </defs>
            <path fill="url(#riviera)" d="M0 0H300V160H0Z" />
            <circle fill="var(--sunset-art-sun)" cx="169" cy="68" r="48" />
            <path
              fill="var(--sunset-art-hill)"
              d="M0 52L65 73L103 62L176 92L238 54L300 78V160H0Z"
            />
            <path
              fill="var(--sunset-art-road)"
              stroke="var(--sunset-art-road-edge)"
              strokeWidth="4"
              d="M-30 162L145 86H186L330 162Z"
            />
            <path
              fill="var(--sunset-art-shoulder)"
              d="M44 160L150 90L56 160ZM244 160L179 90L257 160Z"
            />
            <path
              fill="var(--sunset-art-car)"
              d="M104 145V120L118 114L129 100H182L196 115L206 120V145Z"
            />
            <path
              fill="var(--sunset-art-car-dark)"
              d="M123 115L132 103H179L189 115ZM106 125H204V139H106Z"
            />
            <path
              stroke="var(--sunset-art-headlight)"
              strokeWidth="4"
              d="M111 130H137M173 130H199"
            />
          </svg>
          <div className="flex-1">
            <span className="text-label font-bold uppercase tracking-widest text-[var(--sunset-art-label)]">
              Arcade racing
            </span>
            <h2 className="text-h2 font-bold">Sunset Relay</h2>
            <p>
              Two laps, up to 20 cars. Dodge mines and catch the turbo pads. Pick Sunset Relay in a
              hosted room to race friends.
            </p>
          </div>
          <a
            className="inline-flex min-h-tap items-center rounded-xl bg-brand px-5 font-bold text-brand-contrast"
            href="/sunset.html"
          >
            Open race garage
          </a>
        </div>
      </section>

      {/* ---------- how ---------- */}
      <section id="how" className="scroll-mt-20 border-y border-border bg-[var(--surface-sunken)]">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <div className="mb-9 flex flex-col gap-2.5">
            <p className="text-label font-bold uppercase tracking-[0.14em] text-brand-ink">
              How it works
            </p>
            <h2 className="text-balance text-h1 font-extrabold tracking-tight">
              Up and running in a minute
            </h2>
          </div>
          <ol className="grid gap-6 md:grid-cols-3">
            {STEPS.map((step) => (
              <li
                key={step.n}
                className="relative flex flex-col gap-3 rounded-2xl border border-border bg-surface-raised p-6 shadow-sm"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-label font-extrabold text-brand-contrast tabular-nums shadow-sm">
                    {step.n}
                  </span>
                  <step.Icon aria-hidden className="h-5 w-5 text-brand-ink" />
                </div>
                <h3 className="text-h3 font-bold tracking-tight">{step.title}</h3>
                <p className="text-body leading-relaxed text-text-muted">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ---------- hosting vs playing ---------- */}
      <section className="mx-auto max-w-6xl px-5 py-16">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-raised p-7 shadow-sm">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand-ink">
              <IconScreen aria-hidden className="h-5 w-5" />
            </span>
            <h3 className="text-h2 font-extrabold tracking-tight">Hosting?</h3>
            <p className="flex-1 text-body leading-relaxed text-text-muted">
              You run the big screen: the room code, the game queue, the leaderboard between rounds.
              Hosting is sign-in only — that keeps a passer-by from ending the room mid-question.
            </p>
            <Link
              className="group inline-flex min-h-tap items-center gap-1.5 self-start font-semibold text-brand-ink transition-colors duration-fast hover:text-brand"
              to="/host"
            >
              Host sign-in
              <IconArrow
                aria-hidden
                className="h-4 w-4 transition-transform duration-fast group-hover:translate-x-0.5"
              />
            </Link>
          </div>
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-raised p-7 shadow-sm">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand-ink">
              <IconPhone aria-hidden className="h-5 w-5" />
            </span>
            <h3 className="text-h2 font-extrabold tracking-tight">Playing?</h3>
            <p className="flex-1 text-body leading-relaxed text-text-muted">
              Scan the code on the projector, or type the room code here. A name is the only thing
              we ask for — no account, no email, no download.
            </p>
            <Link
              className="group inline-flex min-h-tap items-center gap-1.5 self-start font-semibold text-brand-ink transition-colors duration-fast hover:text-brand"
              to="/play"
            >
              Join a room
              <IconArrow
                aria-hidden
                className="h-4 w-4 transition-transform duration-fast group-hover:translate-x-0.5"
              />
            </Link>
          </div>
        </div>
      </section>

      {/* ---------- footer ---------- */}
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-8 text-label text-text-subtle sm:flex-row">
          <p>{t('app.name')} · Built for offices that would rather play than ice-break.</p>
          <nav className="flex items-center gap-1">
            <Link
              className="inline-flex min-h-tap items-center rounded-lg px-2.5 transition-colors duration-fast hover:bg-surface-sunken hover:text-text-muted"
              to="/host"
            >
              Host
            </Link>
            <Link
              className="inline-flex min-h-tap items-center rounded-lg px-2.5 transition-colors duration-fast hover:bg-surface-sunken hover:text-text-muted"
              to="/play"
            >
              Play
            </Link>
            {/* Kept for operators, out of the way of the two buttons people actually need. */}
            <Link
              className="inline-flex min-h-tap items-center rounded-lg px-2.5 transition-colors duration-fast hover:bg-surface-sunken hover:text-text-muted"
              to="/admin"
            >
              Admin
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
