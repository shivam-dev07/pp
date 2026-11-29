import type { FacilitatorCmd } from '@party/game-engine';

/**
 * Translates a wire facilitator command into the engine's `FacilitatorCmd` (P4).
 *
 * The wire format is `{ cmd, amount?, target? }` because it must stay stable across games and is
 * validated by a Zod schema shared with the client; the engine format is a discriminated union with
 * `type` and explicit units (`amountMs`). Keeping the translation in one tested function is safer
 * than casting the wire object at each call site — a cast would have passed `{ cmd: 'pause' }`
 * straight to a module that compares against `type`, silently ignoring every host command.
 */

/** Wire shape, mirroring `facilitatorCommandSchema` in `@party/protocol`. */
export type WireFacilitatorCommand = {
  cmd:
    | 'start'
    | 'pause'
    | 'resume'
    | 'skip'
    | 'extendTimer'
    | 'showLeaderboard'
    | 'hideLeaderboard'
    | 'endGame'
    | 'closeGame'
    | 'endRoom'
    | 'override';
  amount?: number;
  target?: string;
  action?: string;
  text?: string;
};

/**
 * Actions a game-specific `override` may carry, per game.
 *
 * An allow-list rather than a pass-through: the `override` payload reaches module code, so an
 * unknown verb must be rejected here rather than being forwarded and silently doing nothing (or,
 * worse, being interpreted differently by a future module).
 */
const OVERRIDE_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  bluff: ['revealNext', 'approve', 'remove', 'replace', 'nextRound'],
  survey: ['acceptAs'],
  // Colleague rounds end in result, which waits for the host: the room needs a beat to react to
  // who it was before the next question. nextRound is that beat.
  colleague: ['nextRound'],
};

export type Translation = { ok: true; cmd: FacilitatorCmd } | { ok: false; message: string };

export function toFacilitatorCmd(wire: unknown, gameId?: string): Translation {
  if (typeof wire !== 'object' || wire === null) {
    return { ok: false, message: 'Malformed facilitator command.' };
  }
  const raw = wire as Record<string, unknown>;
  const cmd = raw.cmd;
  switch (cmd) {
    case 'start':
    case 'pause':
    case 'resume':
    case 'skip':
    case 'showLeaderboard':
    case 'hideLeaderboard':
    case 'endGame':
      return { ok: true, cmd: { type: cmd } };
    case 'extendTimer': {
      const amount = raw.amount;
      // Default to a useful amount rather than rejecting: a host tapping "+30s" without a value
      // should extend the timer, not get an error mid-game.
      const amountMs = typeof amount === 'number' && Number.isFinite(amount) ? amount : 30_000;
      return { ok: true, cmd: { type: 'extendTimer', amountMs } };
    }
    case 'override': {
      const action = typeof raw.action === 'string' ? raw.action : '';
      if (action.length === 0) return { ok: false, message: 'override needs an action.' };
      // No game id means no allow-list to check against; reject rather than guess.
      if (gameId === undefined) {
        return { ok: false, message: 'Game-specific commands need a game.' };
      }
      const allowed = OVERRIDE_ACTIONS[gameId] ?? [];
      if (!allowed.includes(action)) {
        return { ok: false, message: 'That action is not available in this game.' };
      }
      return {
        ok: true,
        cmd: {
          type: 'override',
          data: {
            type: action,
            optionId: typeof raw.target === 'string' ? raw.target : '',
            text: typeof raw.text === 'string' ? raw.text : '',
          },
        },
      };
    }
    case 'endRoom':
      // Ending the room is a lobby concern, not a game command; the caller handles it.
      return { ok: false, message: 'endRoom is not a game command.' };
    case 'closeGame':
      // Putting the room back in its lobby is likewise the room's business, handled by the caller
      // before this translation runs.
      return { ok: false, message: 'closeGame is not a game command.' };
    default:
      return { ok: false, message: 'Unknown facilitator command.' };
  }
}
