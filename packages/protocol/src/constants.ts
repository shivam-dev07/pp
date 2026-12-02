/**
 * Protocol constants and the canonical error-code enum.
 *
 * Everything in this package is shared verbatim between server and clients, so it must stay
 * dependency-light (Zod only) and free of I/O.
 */

export const PROTOCOL_VERSION = 1 as const;

/** Room codes use an unambiguous alphabet (no O/0, I/1, ambiguous shapes). Section 3.2. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 4;
export const ROOM_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

/** Limits that both ends must agree on. Server enforces; clients may pre-validate for UX. */
export const LIMITS = {
  /** Max serialized inbound message size in bytes. */
  MAX_MESSAGE_BYTES: 16 * 1024,
  MAX_OP_ID_LENGTH: 64,
  MAX_DISPLAY_NAME_LENGTH: 20,
  MIN_DISPLAY_NAME_LENGTH: 2,
  MAX_ROOM_CODE_ATTEMPTS: 64,
  MAX_ANSWER_TEXT_LENGTH: 60,
  MAX_PLAYERS_PER_ROOM_DEFAULT: 500,
} as const;

/**
 * Canonical error codes. Clients map these to translated user-facing messages, so add codes
 * rather than reusing them with new meaning.
 */
export const ErrorCode = {
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_LOCKED: 'ROOM_LOCKED',
  ROOM_FULL: 'ROOM_FULL',
  ROOM_ENDED: 'ROOM_ENDED',
  NAME_TAKEN: 'NAME_TAKEN',
  NAME_INVALID: 'NAME_INVALID',
  NOT_ALLOWED: 'NOT_ALLOWED',
  RATE_LIMITED: 'RATE_LIMITED',
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  PHASE_MISMATCH: 'PHASE_MISMATCH',
  /** The action is legal but not for this player right now (not the captain, not in control). */
  NOT_YOUR_TURN: 'NOT_YOUR_TURN',
  VERSION_UNSUPPORTED: 'VERSION_UNSUPPORTED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  SESSION_INVALID: 'SESSION_INVALID',
  KICKED: 'KICKED',
  BANNED: 'BANNED',
  BAD_CREDENTIALS: 'BAD_CREDENTIALS',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  INTERNAL: 'INTERNAL',
  /** Client-side only: the socket is not connected, so the intent never reached the server. */
  DISCONNECTED: 'DISCONNECTED',
  /** Client-side only: no ack arrived before the intent's timeout. */
  TIMEOUT: 'TIMEOUT',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/**
 * Playable games.
 *
 * `festive` is Trivia with a Christmas and Bible question bank - same phases, same scoring, same
 * module, different pack. It is a separate id rather than a config option so the host can see both
 * titles in the picker, which is what a client asked for ("pop up games of bible and christmas in the
 * same platform"), rather than one Trivia entry the host has to reconfigure.
 */
export const GAME_IDS = ['trivia', 'bluff', 'survey', 'draw', 'colleague', 'festive'] as const;
export type GameId = (typeof GAME_IDS)[number];

export const ROLES = ['host', 'facilitator', 'player', 'spectator'] as const;
export type Role = (typeof ROLES)[number];
