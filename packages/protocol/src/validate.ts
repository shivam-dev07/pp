import type { z } from 'zod';

import { envelopeMetaSchema, type Envelope } from './common.js';
import { ErrorCode, LIMITS, PROTOCOL_VERSION } from './constants.js';
import {
  clientMessageSchemas,
  serverMessageSchemas,
  type ClientMessageType,
  type ServerMessageType,
} from './messages.js';

export type ParseResult =
  | { ok: true; message: Envelope<ClientMessageType, unknown> }
  | {
      ok: false;
      code: ErrorCode;
      message: string;
      issues?: z.ZodIssue[];
      /** Echo of opId if the frame was readable but the payload was not (for acks). */
      opId?: string;
    };

export type ParseServerResult<T = unknown> =
  | { ok: true; message: Envelope<ServerMessageType, T> }
  | { ok: false; code: ErrorCode; message: string; issues?: z.ZodIssue[] };

function payloadSize(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    // Byte length, not char length: multi-byte unicode must count fully.
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Validates an inbound client frame. Never throws: every failure maps to a protocol error code
 * so the server can count it and reply without crashing (Section 0 rule 3).
 */
export function parseClientMessage(raw: unknown): ParseResult {
  const meta = envelopeMetaSchema.safeParse(raw);
  if (!meta.success) {
    return {
      ok: false,
      code: ErrorCode.INVALID_PAYLOAD,
      message: 'Malformed envelope',
      issues: meta.error.issues,
    };
  }
  if (meta.data.v !== PROTOCOL_VERSION) {
    return {
      ok: false,
      code: ErrorCode.VERSION_UNSUPPORTED,
      message: `Unsupported protocol version ${meta.data.v}; server speaks v${PROTOCOL_VERSION}`,
      opId: meta.data.opId,
    };
  }
  const type = meta.data.t as ClientMessageType;
  if (!Object.prototype.hasOwnProperty.call(clientMessageSchemas, type)) {
    return {
      ok: false,
      code: ErrorCode.INVALID_PAYLOAD,
      message: `Unknown event type "${meta.data.t}"`,
      opId: meta.data.opId,
    };
  }
  const frame = raw as { payload?: unknown };
  const size = payloadSize(frame.payload);
  if (size > LIMITS.MAX_MESSAGE_BYTES) {
    return {
      ok: false,
      code: ErrorCode.PAYLOAD_TOO_LARGE,
      message: `Payload too large (${size} bytes)`,
      opId: meta.data.opId,
    };
  }
  const schema = clientMessageSchemas[type];
  const payload = (schema as z.ZodTypeAny).safeParse(frame.payload);
  if (!payload.success) {
    return {
      ok: false,
      code: ErrorCode.INVALID_PAYLOAD,
      message: `Invalid payload for ${type}`,
      issues: payload.error.issues,
      opId: meta.data.opId,
    };
  }
  return {
    ok: true,
    message: {
      v: PROTOCOL_VERSION,
      t: type,
      ...(meta.data.opId ? { opId: meta.data.opId } : {}),
      payload: payload.data as never,
    },
  };
}

/** Validates an inbound server frame on the client. */
export function parseServerMessage<T = unknown>(raw: unknown): ParseServerResult<T> {
  const meta = envelopeMetaSchema.safeParse(raw);
  if (!meta.success) {
    return {
      ok: false,
      code: ErrorCode.INVALID_PAYLOAD,
      message: 'Malformed envelope',
      issues: meta.error.issues,
    };
  }
  const type = meta.data.t as ServerMessageType;
  if (!Object.prototype.hasOwnProperty.call(serverMessageSchemas, type)) {
    return {
      ok: false,
      code: ErrorCode.INVALID_PAYLOAD,
      message: `Unknown event type "${meta.data.t}"`,
    };
  }
  const frame = raw as { payload?: unknown };
  const schema = serverMessageSchemas[type];
  const payload = (schema as z.ZodTypeAny).safeParse(frame.payload);
  if (!payload.success) {
    return {
      ok: false,
      code: ErrorCode.INVALID_PAYLOAD,
      message: `Invalid payload for ${type}`,
      issues: payload.error.issues,
    };
  }
  return {
    ok: true,
    message: {
      v: meta.data.v,
      t: type,
      ...(meta.data.opId ? { opId: meta.data.opId } : {}),
      payload: payload.data as T,
    },
  };
}
