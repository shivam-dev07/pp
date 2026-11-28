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
    | 'endRoom';
  amount?: number;
  target?: string;
};

export type Translation = { ok: true; cmd: FacilitatorCmd } | { ok: false; message: string };

export function toFacilitatorCmd(wire: unknown): Translation {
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
    case 'endRoom':
      // Ending the room is a lobby concern, not a game command; the caller handles it.
      return { ok: false, message: 'endRoom is not a game command.' };
    default:
      return { ok: false, message: 'Unknown facilitator command.' };
  }
}
