import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

import { loadSession } from '../net/session.js';
import { resolveApiBase } from '../net/socket-service.js';

export function RaceScreen({ id, host }: { id: string; host: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [expanded, expand] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const session = loadSession();
    if (!session) return;
    const socket = io(new URL('/sunset', new URL(resolveApiBase(), window.location.href)).href, {
      auth: { token: session.sessionToken, id },
      transports: ['websocket'],
      forceNew: true,
    });
    const origin = window.location.origin;
    function onDrive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return;
      const message = event.data as { kind?: string; input?: unknown } | null;
      if (message?.kind === 'garage') socket.emit('garage', message.input);
      if (message?.kind === 'drive' && socket.connected) {
        socket.volatile.emit('drive', message.input);
      }
    }
    function reconnect() {
      if (!socket.connected) socket.connect();
    }
    socket.on('garage', (data: { drivers: unknown; seat: number }) => {
      frame.current?.contentWindow?.postMessage({ ...data, kind: 'garage' }, origin);
    });
    socket.on('closed', (reason: string) => {
      frame.current?.contentWindow?.postMessage({ reason, kind: 'closed' }, origin);
    });
    socket.on('frame', (data: { race: unknown; seat: number }) => {
      frame.current?.contentWindow?.postMessage({ ...data, kind: 'track' }, origin);
    });
    socket.on('connect', () => setOffline(false));
    socket.on('disconnect', () => setOffline(true));
    socket.on('connect_error', () => setOffline(true));
    const retry = window.setInterval(reconnect, 3000);
    window.addEventListener('message', onDrive);
    return () => {
      window.removeEventListener('message', onDrive);
      window.clearInterval(retry);
      socket.disconnect();
    };
  }, [id]);

  return (
    <div className={expanded ? "fixed inset-0 z-50 flex flex-col bg-black text-white" : ""}>
      <button className="min-h-tap px-4 font-bold" onClick={() => expand(!expanded)}>
        {expanded ? "Exit wide view" : "Expand race"}
      </button>
      {offline && <p role="status">Reconnecting to the race…</p>}
      <iframe
        ref={frame}
        title="Sunset Relay"
        allowFullScreen
        src={host ? '/sunset.html?host#race' : '/sunset.html#race'}
        className="w-full rounded-2xl border-0"
        style={{ height: expanded ? '100%' : '76dvh', minHeight: 0 }}
      />
    </div>
  );
}

