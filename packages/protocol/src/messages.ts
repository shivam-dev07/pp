import { z } from 'zod';

import { opIdSchema, roomCodeSchema, playerIdSchema, type Envelope } from './common.js';
import { LIMITS } from './constants.js';
import type { ClientMessageType, ServerMessageType } from './message-types.js';
import { gameIdSchema, stateDeltaMessageSchema, stateSnapshotMessageSchema } from './room.js';

/**
 * Client -> server intents. Every mutating intent carries an `opId` for idempotency
 * (Section 0 rule 4); the server dedupes by (socket seat, opId).
 */

export const createRoomPayloadSchema = z.object({
  tenantSlug: z.string().min(1).max(64).optional(),
  eventId: z.string().uuid().optional(),
  hostName: z.string().min(1).max(40).optional(),
  maxPlayers: z.number().int().min(2).max(2000).optional(),
  teamMode: z.boolean().optional(),
});
export type CreateRoomPayload = z.infer<typeof createRoomPayloadSchema>;

export const joinRoomPayloadSchema = z.object({
  code: roomCodeSchema,
  name: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.MAX_DISPLAY_NAME_LENGTH * 2),
  /** Reconnect: a previously issued session token takes precedence over name. */
  sessionToken: z.string().min(10).max(4096).optional(),
  role: z.enum(['player', 'facilitator']).optional(),
  facilitatorPin: z.string().length(4).optional(),
  avatar: z.string().max(64).optional(),
  deviceHash: z.string().max(128).optional(),
});
export type JoinRoomPayload = z.infer<typeof joinRoomPayloadSchema>;

export const leaveRoomPayloadSchema = z.object({});
export const lockRoomPayloadSchema = z.object({ locked: z.boolean() });

export const kickPayloadSchema = z.object({
  playerId: playerIdSchema,
  reason: z.string().max(120).optional(),
});

export const mutePayloadSchema = z.object({
  playerId: playerIdSchema,
  muted: z.boolean(),
});

export const banPayloadSchema = z.object({
  playerId: playerIdSchema,
  banned: z.boolean(),
});

export const pingPayloadSchema = z.object({
  /** Client send timestamp (echoed back as `seq` for RTT measurement). */
  clientTs: z.number(),
});

export const pongPayloadSchema = z.object({
  seq: z.number().int(),
  clientTs: z.number(),
  serverTs: z.number(),
  /**
   * Server authoritative clock. Clients compute offset = serverTs + rtt/2 - clientReceiveTs;
   * countdowns are derived from `deadline - (clientNow + offset)` (Section 3.5).
   */
});

export const stateRequestSnapshotPayloadSchema = z.object({
  /** Last version the client has; server always answers with a full snapshot. */
  knownVersion: z.number().int().nonnegative(),
});

export const gameIntentPayloadSchema = z.object({
  gameId: gameIdSchema,
  intent: z.unknown(),
});

export const facilitatorCommandSchema = z.object({
  cmd: z.enum([
    'start',
    'pause',
    'resume',
    'skip',
    'extendTimer',
    'showLeaderboard',
    'hideLeaderboard',
    'endGame',
    /** Ends the game and returns the room to its lobby, so the host can queue the next title. */
    'closeGame',
    'endRoom',
    /**
     * A game-specific facilitator action, e.g. Bluff's moderation queue (approve/replace/remove) or
     * Survey Showdown's "accept as X". Generic on purpose: the wire stays stable across games and the
     * module decides what the action means, so adding a game never changes this schema.
     */
    'override',
  ]),
  amount: z.number().int().min(-60_000).max(60_000).optional(),
  target: z.string().max(64).optional(),
  /**
   * `override` payload. `action` is a short module-defined verb; `target`/`text` are its arguments.
   * Bounded here so a hostile client cannot send an unbounded string into a module.
   */
  action: z.string().min(1).max(32).optional(),
  text: z.string().max(240).optional(),
});
export type FacilitatorCommand = z.infer<typeof facilitatorCommandSchema>;

export const gameFacilitatorPayloadSchema = z.object({
  gameId: gameIdSchema.optional(),
  command: facilitatorCommandSchema,
});

/** Server -> client event that carries a game-specific emitter payload. */
export const gameEventPayloadSchema = z.object({
  gameId: gameIdSchema,
  event: z.string().min(1).max(64),
  data: z.unknown(),
});

export const errorMessagePayloadSchema = z.object({
  code: z.string(),
  message: z.string().max(500),
  opId: opIdSchema.optional(),
  /** Fatal errors close the socket after acknowledgement. */
  fatal: z.boolean().optional(),
});

/**
 * A server-initiated notice: the same shape as an error, minus `opId`, because it answers nothing.
 *
 * Distinct from `error` in intent - an error fails an intent the client sent, a notice tells the
 * client its situation has changed ("the host ended the room") - and the distinction is worth its own
 * message type rather than an overload, because the client routes it to terminal handling rather than
 * to a failed request.
 */
export const serverNoticePayloadSchema = z.object({
  code: z.string(),
  message: z.string().max(500),
});

export const connectionRestorePayloadSchema = z.object({
  playerId: playerIdSchema,
  seat: z.number().int().nonnegative(),
  role: z.enum(['host', 'facilitator', 'player', 'spectator']),
  sessionToken: z.string(),
  roomCode: roomCodeSchema,
});

/**
 * The complete client->server map. `makeEnvelope` is the only sanctioned way to build one.
 */
export const clientMessageSchemas = {
  'room.create': createRoomPayloadSchema,
  'room.join': joinRoomPayloadSchema,
  'room.leave': leaveRoomPayloadSchema,
  'room.lock': lockRoomPayloadSchema,
  'player.kick': kickPayloadSchema,
  'player.mute': mutePayloadSchema,
  'player.ban': banPayloadSchema,
  ping: pingPayloadSchema,
  'state.requestSnapshot': stateRequestSnapshotPayloadSchema,
  'game.intent': gameIntentPayloadSchema,
  'game.facilitator': gameFacilitatorPayloadSchema,
} as const;

// The schema keys must match the Zod-free name lists in `message-types.ts` exactly. These
// type-level assertions turn any drift into a compile error rather than a runtime-only guard
// mismatch. They are never emitted, so they cost nothing at runtime.
type Assert<T extends true> = T;
type _ClientKeysMatch = Assert<
  keyof typeof clientMessageSchemas extends ClientMessageType ? true : false
>;
type _ClientKeysComplete = Assert<
  ClientMessageType extends keyof typeof clientMessageSchemas ? true : false
>;

export type { ClientMessageType, ServerMessageType } from './message-types.js';

export type ClientMessageTypeSchema = {
  [K in keyof typeof clientMessageSchemas]: z.infer<(typeof clientMessageSchemas)[K]>;
};

export const serverMessageSchemas = {
  pong: pongPayloadSchema,
  'state.snapshot': stateSnapshotMessageSchema,
  'state.delta': stateDeltaMessageSchema,
  'room.restore': connectionRestorePayloadSchema,
  'game.event': gameEventPayloadSchema,
  error: errorMessagePayloadSchema,
  'server.notice': serverNoticePayloadSchema,
} as const;

export type ServerMessageTypeSchema = {
  [K in ServerMessageType]: z.infer<(typeof serverMessageSchemas)[K]>;
};

type _ServerKeysMatch = Assert<
  keyof typeof serverMessageSchemas extends ServerMessageType ? true : false
>;
type _ServerKeysComplete = Assert<
  ServerMessageType extends keyof typeof serverMessageSchemas ? true : false
>;

export type ClientEnvelope<K extends ClientMessageType = ClientMessageType> = Envelope<
  K,
  ClientMessageTypeSchema[K]
>;
export type ServerEnvelope<K extends ServerMessageType = ServerMessageType> = Envelope<
  K,
  ServerMessageTypeSchema[K]
>;

export const knownClientMessageTypes = Object.keys(clientMessageSchemas) as ClientMessageType[];
