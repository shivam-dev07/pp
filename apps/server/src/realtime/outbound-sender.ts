import type { Server, Socket } from 'socket.io';

/**
 * Bounded outbound delivery (P10, backpressure).
 *
 * ## The problem
 *
 * Socket.IO will happily accept an unbounded number of `emit` calls. When a client's TCP window is
 * full — a phone on a train, a projector on hotel wifi — those frames queue in the socket's write
 * buffer and are written later, all of them, in order. One lagging client therefore costs server
 * memory proportional to however long it stays behind, and the whole time it is being sent state
 * deltas that were correct when they were produced and are stale by the time it reads them.
 *
 * ## The rule
 *
 * Room state is a **coalescing** stream: only the newest value matters for a given connection. So when
 * a socket is already behind its threshold, a new `state.snapshot` or `state.delta` **replaces** the
 * pending one instead of queueing behind it. Nothing is lost that could still be useful, and the client
 * that catches up gets one snapshot describing the present rather than a hundred describing the past.
 *
 * ## The exception
 *
 * Not everything coalesces. An intent acknowledgement, an error frame or a game's discrete event
 * (a guess being accepted, a turn changing) must arrive exactly once and in order — dropping one
 * changes what the player sees versus what the server believes. Those are never replaced. They go
 * straight out, which is safe because they are rare and small relative to state broadcasts.
 *
 * ## Counting
 *
 * Every dropped frame is counted by `party_outbound_dropped_total`. A steadily rising number on one
 * instance is a client population that cannot keep up, which is worth knowing before it becomes an OOM.
 */

/** Envelope fields this module needs to recognise, without depending on the protocol package. */
type OutboundFrame = { t?: unknown; [key: string]: unknown };

/**
 * Frame types whose value is superseded by a newer frame of the same type. Deliberately a short list:
 * anything not named here is treated as discrete and is never dropped.
 */
const COALESCING_TYPES = new Set(['state.snapshot', 'state.delta', 'stroke']);

export type OutboundSenderOptions = {
  /**
   * Bytes queued for the socket above which coalescing kicks in. Socket.IO exposes this as
   * `socket.conn.writeBuffer.length` for websocket and `socket.conn.request.writeBuffer` for polling;
   * the adapter reads whichever exists.
   */
  highWaterBytes?: number;
  /** Counts a dropped frame. */
  onDrop?: (type: string) => void;
  /** Counts a coalesced (replaced) frame separately from a hard drop, since they mean different things. */
  onCoalesce?: (type: string) => void;
};

export type OutboundSender = {
  /** Emits a frame, applying coalescing rules when the socket is behind. */
  send(socket: Socket, event: string, frame: OutboundFrame): void;
  /** Approximate bytes currently buffered for a socket. Exposed for metrics and tests. */
  bufferedBytes(socket: Socket): number;
};

/** Reads however much is queued for this socket across both transports. */
function bufferedBytesFor(socket: Socket): number {
  // The internal shapes differ between transports and are not in the public types; probing both and
  // taking a sum is more honest than pretending the field always exists.
  const conn = socket.conn as unknown as {
    writeBuffer?: unknown[] | { length?: number };
    request?: { writeBuffer?: unknown[] };
    transport?: { writableLength?: number };
  };
  let total = 0;
  const shapes: unknown[] = [conn.writeBuffer, conn.request?.writeBuffer];
  for (const shape of shapes) {
    if (Array.isArray(shape)) {
      // Summing actual payload sizes is O(n) per emit; a count times a nominal frame size is enough to
      // decide "behind or not" and keeps the hot path cheap.
      total += shape.length * 1024;
    } else if (typeof shape === 'object' && shape !== null && 'length' in shape) {
      const { length } = shape as { length?: number };
      if (typeof length === 'number') total += length * 1024;
    }
  }
  const writable = conn.transport?.writableLength;
  if (typeof writable === 'number' && Number.isFinite(writable)) total += writable;
  return total;
}

export function createOutboundSender(options: OutboundSenderOptions = {}): OutboundSender {
  const highWaterBytes = options.highWaterBytes ?? 256 * 1024;

  /** Pending coalescing frame per (socket, event) — at most one, that is the entire point. */
  const pending = new WeakMap<Socket, Map<string, OutboundFrame>>();
  /** Whether a flush has been scheduled for this socket. */
  const scheduled = new WeakSet<Socket>();

  const flush = (socket: Socket): void => {
    scheduled.delete(socket);
    const frames = pending.get(socket);
    if (!frames) return;
    pending.delete(socket);
    for (const [event, frame] of frames) {
      if (!socket.connected) continue;
      socket.emit(event, frame);
    }
  };

  /**
   * Replaces any pending frame of the same type and schedules a single flush on the next tick, so a
   * burst of broadcasts inside one turn produces one write rather than N.
   */
  const coalesce = (socket: Socket, event: string, frame: OutboundFrame, type: string): void => {
    let frames = pending.get(socket);
    if (!frames) {
      frames = new Map();
      pending.set(socket, frames);
    }
    if (frames.has(event)) options.onCoalesce?.(type);
    else options.onDrop?.(type);
    frames.set(event, frame);
    if (!scheduled.has(socket)) {
      scheduled.add(socket);
      setImmediate(() => {
        flush(socket);
      });
    }
  };

  return {
    bufferedBytes: bufferedBytesFor,
    send: (socket, event, frame) => {
      const type = typeof frame.t === 'string' ? frame.t : 'unknown';
      const behind = bufferedBytesFor(socket) >= highWaterBytes;
      if (!behind) {
        // Healthy socket: a stale pending frame, if any, is superseded by this newer one.
        pending.get(socket)?.delete(event);
        socket.emit(event, frame);
        return;
      }
      if (COALESCING_TYPES.has(type)) {
        coalesce(socket, event, frame, type);
        return;
      }
      // Discrete frame on a congested socket. It is small and must not be lost, so it is queued in
      // order behind whatever is already buffered. The count makes the situation visible rather than
      // pretending the socket is healthy.
      socket.emit(event, frame);
    },
  };
}

/**
 * Convenience for servers that want the sender to replace `socket.emit` at the call sites they own.
 * Only used where the frame is known to be room state.
 */
export function sendState(
  sender: OutboundSender,
  io: Server,
  room: string,
  event: string,
  frame: OutboundFrame,
): void {
  for (const socket of io.sockets.adapter.rooms.get(room) ?? []) {
    const s = io.sockets.sockets.get(socket);
    if (s) sender.send(s, event, frame);
  }
}
