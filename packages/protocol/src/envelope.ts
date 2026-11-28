/**
 * Frame envelope, with no Zod dependency so the browser can build frames without bundling schemas.
 *
 * `common.ts` re-exports these and validates them with its Zod schema.
 */
import { PROTOCOL_VERSION } from './constants.js';

export type Envelope<T extends string, P> = {
  v: number;
  t: T;
  opId?: string;
  payload: P;
};

export function makeEnvelope<T extends string, P>(t: T, payload: P, opId?: string): Envelope<T, P> {
  const env: Envelope<T, P> = opId
    ? { v: PROTOCOL_VERSION, t, opId, payload }
    : { v: PROTOCOL_VERSION, t, payload };
  return env;
}
