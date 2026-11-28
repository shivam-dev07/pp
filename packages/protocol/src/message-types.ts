/**
 * Message type names for both directions, with no Zod dependency.
 *
 * `messages.ts` derives its schemas from these lists; the browser client only needs the names for
 * its cheap inbound guard and for typed intents, so importing them here keeps the schemas (and the
 * ~146 kB Zod bundle they pull in) out of the web build.
 */

export const SERVER_MESSAGE_TYPES = [
  'pong',
  'state.snapshot',
  'state.delta',
  'room.restore',
  'game.event',
  'error',
] as const;

export type ServerMessageType = (typeof SERVER_MESSAGE_TYPES)[number];

export const CLIENT_MESSAGE_TYPES = [
  'room.create',
  'room.join',
  'room.leave',
  'room.lock',
  'player.kick',
  'player.mute',
  'player.ban',
  'ping',
  'state.requestSnapshot',
  'game.intent',
  'game.facilitator',
] as const;

export type ClientMessageType = (typeof CLIENT_MESSAGE_TYPES)[number];

/** Type guard used by the browser client instead of parsing the whole frame with Zod. */
export function isServerMessageType(value: string): value is ServerMessageType {
  return (SERVER_MESSAGE_TYPES as readonly string[]).includes(value);
}
