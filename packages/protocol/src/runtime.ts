/**
 * Zod-free surface of the protocol.
 *
 * The browser bundle imports from here rather than the package root, because the root also exports
 * `messages.js`, `room.js`, `common.js`, `names.js` and `validate.js`, which instantiate the full
 * Zod schema graph — ~146 kB of bundle that a phone controller never needs (the client validates
 * nothing; the server is the only place untrusted input is parsed).
 *
 * Everything exported here is either plain data, a pure helper, or a *type*. `export type`
 * re-exports are erased at build time and cost nothing at runtime. Do not add value exports from
 * Zod-bearing modules to this file.
 */
export * from './constants.js';
export * from './message-types.js';
export * from './patch.js';
export * from './rng.js';

export { makeEnvelope } from './envelope.js';
export type { Envelope } from './envelope.js';
export type {
  DeltaPatch,
  GameSummary,
  GameViewPayload,
  PlayerSnapshot,
  RoomSettings,
  RoomSnapshot,
  RoomStatus,
  SelfView,
  StateDeltaMessage,
  StateSnapshotMessage,
} from './room.js';
