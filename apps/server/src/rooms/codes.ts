import { randomInt } from 'node:crypto';

import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@party/protocol';

/**
 * Room codes: 4 unambiguous characters (Section 3.2). Generation is random from a CSPRNG so codes
 * cannot be enumerated by guessing sequences; collisions are resolved by the caller retrying.
 */

export type CodeSource = () => string;

export function generateRoomCode(): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    // randomInt returns a valid index; the assertion narrows the indexed access for noUncheckedIndexedAccess.
    out += ROOM_CODE_ALPHABET.charAt(randomInt(0, ROOM_CODE_ALPHABET.length));
  }
  return out;
}

/**
 * Allocates a code that `isTaken` reports as free. Throws after maxAttempts so a full namespace
 * surfaces as a clear error instead of hanging.
 */
export function allocateRoomCode(
  isTaken: (code: string) => boolean,
  maxAttempts = 64,
  source: CodeSource = generateRoomCode,
): string {
  for (let i = 0; i < maxAttempts; i++) {
    const code = source();
    if (!isTaken(code)) return code;
  }
  throw new Error(`Could not allocate a free room code after ${maxAttempts} attempts`);
}

/** Number of possible codes: 32^4 = 1,048,576. */
export const ROOM_CODE_SPACE = ROOM_CODE_ALPHABET.length ** ROOM_CODE_LENGTH;
