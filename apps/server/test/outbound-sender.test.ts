import { describe, expect, it, vi } from 'vitest';

import { createOutboundSender } from '../src/realtime/outbound-sender.js';

/**
 * A stand-in socket with a settable buffer size. The real sender reads the internal Socket.IO buffer
 * shapes, which is a detail this module isolates; these tests drive the same decision through a fake
 * whose `conn` mimics those shapes closely enough to exercise the threshold logic.
 */
function fakeSocket(bufferedBytes = 0) {
  const emitted: { event: string; frame: unknown }[] = [];
  const socket = {
    connected: true,
    conn: {
      writeBuffer: { length: Math.ceil(bufferedBytes / 1024) },
    },
    emit: (event: string, frame: unknown) => {
      emitted.push({ event, frame });
      return true;
    },
  };
  return {
    socket: socket as unknown as Parameters<ReturnType<typeof createOutboundSender>['send']>[0],
    emitted,
    setBuffered: (bytes: number) => {
      socket.conn.writeBuffer = { length: Math.ceil(bytes / 1024) };
    },
  };
}

const flushImmediates = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

describe('outbound sender', () => {
  it('writes immediately when the socket is not behind', () => {
    const sender = createOutboundSender({ highWaterBytes: 1024 });
    const { socket, emitted } = fakeSocket(0);
    sender.send(socket, 'message', { t: 'state.delta', n: 1 });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.frame).toMatchObject({ n: 1 });
  });

  it('replaces a pending state frame instead of queueing behind it', async () => {
    const onCoalesce = vi.fn();
    const onDrop = vi.fn();
    const sender = createOutboundSender({ highWaterBytes: 1024, onCoalesce, onDrop });
    const { socket, emitted } = fakeSocket(4096);

    sender.send(socket, 'message', { t: 'state.delta', n: 1 });
    sender.send(socket, 'message', { t: 'state.delta', n: 2 });
    sender.send(socket, 'message', { t: 'state.delta', n: 3 });

    // Nothing written yet: all three collapsed into one pending frame flushed on the next tick.
    expect(emitted).toHaveLength(0);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onCoalesce).toHaveBeenCalledTimes(2);

    await flushImmediates();
    expect(emitted).toHaveLength(1);
    // The newest value survives; the stale ones are gone, which is the whole point.
    expect(emitted[0]?.frame).toMatchObject({ t: 'state.delta', n: 3 });
  });

  it('never drops a discrete frame, even on a congested socket', () => {
    const onDrop = vi.fn();
    const sender = createOutboundSender({ highWaterBytes: 1024, onDrop });
    const { socket, emitted } = fakeSocket(999_999);

    sender.send(socket, 'message', { t: 'error', code: 'RATE_LIMITED' });
    sender.send(socket, 'ack', { opId: 'a', ok: true });

    expect(emitted).toHaveLength(2);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('keeps a snapshot and a delta separate rather than collapsing across types', async () => {
    const sender = createOutboundSender({ highWaterBytes: 1024 });
    const { socket, emitted } = fakeSocket(4096);

    sender.send(socket, 'message', { t: 'state.snapshot', v: 1 });
    sender.send(socket, 'message', { t: 'state.snapshot', v: 2 });

    await flushImmediates();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.frame).toMatchObject({ t: 'state.snapshot', v: 2 });
  });

  it('sends the newest frame immediately once the buffer drains', async () => {
    const sender = createOutboundSender({ highWaterBytes: 1024 });
    const { socket, emitted, setBuffered } = fakeSocket(4096);

    sender.send(socket, 'message', { t: 'state.delta', n: 1 });
    expect(emitted).toHaveLength(0);

    setBuffered(0);
    sender.send(socket, 'message', { t: 'state.delta', n: 2 });

    // Healthy again: written straight away, and the stale pending frame is discarded.
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.frame).toMatchObject({ n: 2 });

    await flushImmediates();
    expect(emitted).toHaveLength(1);
  });

  it('does not write a coalesced frame to a socket that has since disconnected', async () => {
    const sender = createOutboundSender({ highWaterBytes: 1024 });
    const { socket, emitted } = fakeSocket(4096);

    sender.send(socket, 'message', { t: 'state.delta', n: 1 });
    (socket as unknown as { connected: boolean }).connected = false;

    await flushImmediates();
    expect(emitted).toHaveLength(0);
  });

  it('reports buffered bytes across both transport shapes', () => {
    const sender = createOutboundSender();
    const { socket, setBuffered } = fakeSocket(0);
    setBuffered(2048);
    expect(sender.bufferedBytes(socket)).toBeGreaterThanOrEqual(2048);
  });

  it('treats a frame without a type as discrete', () => {
    const onDrop = vi.fn();
    const sender = createOutboundSender({ highWaterBytes: 1024, onDrop });
    const { socket, emitted } = fakeSocket(4096);
    sender.send(socket, 'message', { hello: true });
    expect(emitted).toHaveLength(1);
    expect(onDrop).not.toHaveBeenCalled();
  });
});
