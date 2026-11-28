import { z } from 'zod';

import { ErrorCode, LIMITS, PROTOCOL_VERSION } from './constants.js';

/**
 * Common primitive schemas shared by every message.
 */

export const opIdSchema = z
  .string()
  .min(8)
  .max(LIMITS.MAX_OP_ID_LENGTH)
  .regex(/^[A-Za-z0-9_-]+$/, 'opId must be url-safe');

export const roomCodeSchema = z
  .string()
  .regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/, 'Invalid room code');

export const playerIdSchema = z.string().min(1).max(64);

export const timestampSchema = z.number().int().nonnegative();

/**
 * Envelope. `payload` is validated by the per-event schema, so the generic wrapper only checks
 * the outer frame here.
 */
export const envelopeMetaSchema = z.object({
  v: z.number().int(),
  t: z.string().min(1).max(64),
  opId: opIdSchema.optional(),
});

export type EnvelopeMeta = z.infer<typeof envelopeMetaSchema>;

export function makeEnvelope<T extends string, P>(t: T, payload: P, opId?: string): Envelope<T, P> {
  const env: Envelope<T, P> = opId
    ? { v: PROTOCOL_VERSION, t, opId, payload }
    : { v: PROTOCOL_VERSION, t, payload };
  return env;
}

export type Envelope<T extends string, P> = {
  v: number;
  t: T;
  opId?: string;
  payload: P;
};

export type Ack = { ok: true } & Record<string, unknown>;
export type AckError = { ok: false; code: ErrorCode; message: string };
export type AckResult = Ack | AckError;

export const ackSuccessSchema = z.object({ ok: z.literal(true) }).passthrough();
export const ackErrorSchema = z.object({
  ok: z.literal(false),
  code: z.enum(Object.values(ErrorCode) as [ErrorCode, ...ErrorCode[]]),
  message: z.string().max(500),
});
export const ackSchema = z.discriminatedUnion('ok', [ackSuccessSchema, ackErrorSchema]);
