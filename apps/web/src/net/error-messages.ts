import { ErrorCode } from '@party/protocol/runtime';

/**
 * Maps a protocol error code to an i18n key. Single place so every screen phrases the same failure
 * the same way, and so an unknown/new code degrades to a generic message instead of raw English
 * from the server.
 */
const KEYS: Partial<Record<string, string>> = {
  [ErrorCode.ROOM_NOT_FOUND]: 'errors.roomNotFound',
  [ErrorCode.ROOM_LOCKED]: 'errors.roomLocked',
  [ErrorCode.ROOM_FULL]: 'errors.roomFull',
  [ErrorCode.ROOM_ENDED]: 'errors.roomEnded',
  [ErrorCode.NAME_INVALID]: 'errors.nameInvalid',
  [ErrorCode.NAME_TAKEN]: 'errors.nameTaken',
  [ErrorCode.BANNED]: 'errors.banned',
  [ErrorCode.KICKED]: 'errors.kicked',
  [ErrorCode.BAD_CREDENTIALS]: 'errors.wrongPin',
  [ErrorCode.RATE_LIMITED]: 'errors.rateLimited',
  [ErrorCode.DISCONNECTED]: 'errors.connectionLost',
  [ErrorCode.TIMEOUT]: 'errors.timeout',
  [ErrorCode.SESSION_EXPIRED]: 'errors.sessionExpired',
  [ErrorCode.SESSION_INVALID]: 'errors.sessionExpired',
};

export function errorKey(code: string | null | undefined): string {
  if (!code) return 'errors.generic';
  return KEYS[code] ?? 'errors.generic';
}

/** Codes that mean the seat is gone for good and the player must rejoin fresh. */
export const TERMINAL_ERROR_CODES = new Set<string>([
  ErrorCode.KICKED,
  ErrorCode.BANNED,
  ErrorCode.SESSION_EXPIRED,
  ErrorCode.SESSION_INVALID,
  ErrorCode.ROOM_ENDED,
]);
