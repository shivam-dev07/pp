import type { ReactElement, SVGProps } from 'react';

/**
 * Line icons drawn to a single 24px grid.
 *
 * These replace the emoji the landing page used to render at 56px. Emoji are the fastest way to make
 * an interface look unfinished: every platform draws them differently, they carry their own colour
 * (so they fight the card tint behind them), they cannot inherit text colour, and their metrics make
 * vertical alignment impossible. These use `currentColor` and a uniform stroke, so a card can tint them
 * and they sit on the same optical line as the type.
 *
 * Hand-drawn rather than pulling in an icon package: eight icons is not worth a dependency, and these
 * are on the stroke/join settings the rest of the UI already uses.
 */

type IconProps = SVGProps<SVGSVGElement>;

const base = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/** Quiz / trivia: a question mark inside a speech bubble. */
export function IconQuiz(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.4 9 9 0 0 1-3.8-.8L3 21l1.9-5.1A8.3 8.3 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5Z" />
      <path d="M9.8 9.3a2.3 2.3 0 0 1 4.5.7c0 1.5-2.3 2.2-2.3 3.4" />
      <path d="M12 16.6h.01" />
    </svg>
  );
}

/** Bluff / balderdash: a theatrical mask. */
export function IconBluff(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 4.5c2.7-.6 5.3-.6 8 0v6.2a4 4 0 0 1-4 4 4 4 0 0 1-4-4V4.5Z" />
      <path d="M12 3.2c2.7-.6 5.3-.6 8 0v9.6a6.4 6.4 0 0 1-6.4 6.4" />
      <path d="M6.6 8.2h.01M9.4 8.2h.01" />
      <path d="M6.7 11c.9.7 1.7.7 2.6 0" />
    </svg>
  );
}

/** Survey / family feud: a podium of ranked bars. */
export function IconSurvey(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="9" width="5" height="11" rx="1" />
      <rect x="9.5" y="4" width="5" height="16" rx="1" />
      <rect x="16" y="12.5" width="5" height="7.5" rx="1" />
    </svg>
  );
}

/** Draw / speed draw: a pen nib. */
export function IconDraw(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M15.6 3.4a2.2 2.2 0 0 1 3.1 0l1.9 1.9a2.2 2.2 0 0 1 0 3.1l-8.3 8.3-5.6 1.2 1.2-5.6 7.7-8.9Z" />
      <path d="m7.4 15.6 4.4 4.4" />
      <path d="m13.7 5.3 5 5" />
    </svg>
  );
}

/** Colleague: a magnifier over a head-and-shoulders. */
export function IconColleague(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="10" cy="7.8" r="3.3" />
      <path d="M3.6 20.2a6.4 6.4 0 0 1 12.8 0" />
      <circle cx="17.4" cy="16" r="3.1" />
      <path d="m19.8 18.4 1.8 1.8" />
    </svg>
  );
}

/** Festive: a decorated tree with a star. */
export function IconFestive(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 2.6 13.4 5h-2.8L12 2.6Z" />
      <path d="M12 6.4 7.6 11h8.8L12 6.4Z" />
      <path d="M12 10.6 6.2 16h11.6L12 10.6Z" />
      <path d="M12 16v3.2" />
      <path d="M9.4 21.4h5.2" />
    </svg>
  );
}

/** Team / chain: two linked rings. */
export function IconChain(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M9.5 14.5a3.5 3.5 0 0 0 5 0l2.7-2.7a3.54 3.54 0 0 0-5-5l-1.2 1.2" />
      <path d="M14.5 9.5a3.5 3.5 0 0 0-5 0L6.8 12.2a3.54 3.54 0 0 0 5 5l1.2-1.2" />
    </svg>
  );
}

/** Phone: the device everyone actually plays on. */
export function IconPhone(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.4" />
      <path d="M10.6 18.4h2.8" />
    </svg>
  );
}

/** Bolt: instant start, no install. */
export function IconBolt(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M13.2 2.5 4.6 13.3h6.2l-.6 8.2 8.6-10.8h-6.2l.6-8.2Z" />
    </svg>
  );
}

/** Arrow: the inline link affordance. */
export function IconArrow(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4.5 12h14" />
      <path d="m13 6.5 5.5 5.5-5.5 5.5" />
    </svg>
  );
}

/** Monitor: the host screen. */
export function IconScreen(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2.5" y="4" width="19" height="12.5" rx="2" />
      <path d="M8.5 20.5h7" />
      <path d="M12 16.5v4" />
    </svg>
  );
}

/** Check: a completed step. */
export function IconCheck(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m4.5 12.5 4.5 4.5L19.5 6.5" />
    </svg>
  );
}

/** Maps a game id to its icon. Kept beside the icons so a new game cannot ship iconless. */
export const GAME_ICONS: Record<string, (props: IconProps) => ReactElement> = {
  trivia: IconQuiz,
  bluff: IconBluff,
  survey: IconSurvey,
  draw: IconDraw,
  colleague: IconColleague,
  festive: IconFestive,
  'quick-bell': (props) => (
    <svg {...base} {...props}>
      <path d="M3 18h18v3H3zM5 18a7 7 0 0 1 14 0M12 3v4M3 6l3 3M21 6l-3 3" />
    </svg>
  ),
  punchline: (props) => (
    <svg {...base} {...props}>
      <path d="M4 4h16v13h-6l-5 4v-4H4zM8 9h.2M16 9h.2M9 12q3 3 6 0" />
    </svg>
  ),
  blackjack: (props) => (
    <svg {...base} {...props}>
      <rect x="5" y="2" width="14" height="20" rx="2" />
      <path d="m12 7 4 5-4 5-4-5z" />
    </svg>
  ),
  four: (props) => (
    <svg {...base} {...props}>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      {[5, 10, 15, 20].map((x) => (
        <circle key={x} cx={x - 0.5} cy={17 - (x - 5) * 0.65} r="1.4" />
      ))}
    </svg>
  ),
  eights: (props) => (
    <svg {...base} {...props}>
      <rect x="6" y="3" width="13" height="18" rx="2" transform="rotate(10 12 12)" />
      <circle cx="13" cy="9" r="2.5" />
      <circle cx="12" cy="14.5" r="3" />
    </svg>
  ),
  sunset: (props) => (
    <svg {...base} {...props}>
      <path d="M5 21V4" />
      <path d="M5 4h13l-2.5 4.5L18 13H5" />
      <path d="M8.5 7.5h3M8.5 11h3" />
    </svg>
  ),
  mela: (props) => (
    <svg {...base} {...props}>
      <circle cx="12" cy="9.5" r="7" />
      <path d="M12 2.5v14M5 9.5h14M7.2 4.6l9.6 9.8M16.8 4.6l-9.6 9.8" />
      <path d="M9.5 21h5M12 16.5V21" />
    </svg>
  ),
};
