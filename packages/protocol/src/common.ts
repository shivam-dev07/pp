import { z } from 'zod';

import { ErrorCode, LIMITS } from './constants.js';

// The envelope type and builder live in a Zod-free module so the browser can import them without
// pulling in the schema graph. Re-exported here so `@party/protocol` keeps its existing surface.
export { makeEnvelope, type Envelope } from './envelope.js';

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
