import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { io } from 'socket.io-client';

import { useSession } from '../net/session-provider';
import { resolveApiBase } from '../net/socket-service';

type Props = { id: string; host: boolean; close: () => void };

export function PartyConsole({ id, host, close }: Props) {
  const { session } = useSession();
  const token = session?.sessionToken;
  const frame = useRef<HTMLIFrameElement>(null);
  const [menu, showMenu] = useState(true);
  const [notice, setNotice] = useState('Connecting…');
  const origin = window.location.origin;
  const code = session?.roomCode ?? '';
  const role = host ? 'tv' : session?.role === 'facilitator' ? 'operator' : 'phone';

  useEffect(() => {
    if (!token) return;
    const url = new URL('/mela', new URL(resolveApiBase(), origin));
    const socket = io(url.href, {
      forceNew: true,
      auth: { id, token },
      transports: ['websocket', 'polling'],
      reconnectionDelay: 250,
      reconnectionDelayMax: 4000,
    });
    let stopped = false;
    let timer: number | undefined;
    function receive(e: MessageEvent) {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow) return;
      const data = e.data as { kind?: string; input?: { op?: string } } | null;
      if (data?.kind !== 'act' || !socket.connected) return;
      if (data.input?.op === 'move') socket.volatile.emit('act', data.input);
      else socket.emit('act', data.input);
    }
    function reconnect() {
      if (!stopped && !socket.connected) socket.connect();
    }
    socket.on('state', (v: { phase: string }) => {
      showMenu(v.phase === 'menu');
      setNotice('');
      frame.current?.contentWindow?.postMessage({ kind: 'state', v }, origin);
    });
    socket.on('launch', (slot: number) => {
      if (host && Number.isInteger(slot) && slot >= 0 && slot < 11)
        window.dispatchEvent(new CustomEvent('mela-launch', { detail: slot }));
    });
    socket.on('photo', (data: { id: string; url?: string }) => {
      frame.current?.contentWindow?.postMessage({ ...data, kind: 'photo' }, origin);
    });
    socket.on('replaced', () => {
      stopped = true;
      setNotice('This seat is active in another tab.');
    });
    socket.on('full', () => {
      stopped = true;
      setNotice('The 24 player stage is full.');
    });
    socket.on('disconnect', () => {
      if (stopped) return;
      setNotice('Reconnecting…');
      window.clearTimeout(timer);
      timer = window.setTimeout(reconnect, 450);
    });
    socket.on('connect_error', () => {
      if (stopped || socket.active) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(reconnect, 700);
    });
    window.addEventListener('message', receive);
    window.addEventListener('online', reconnect);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
      window.removeEventListener('online', reconnect);
      socket.disconnect();
    };
  }, [id, token, origin, host]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      {host && (
        <div className="flex items-center justify-between px-5">
          <strong>Midnight Mela · {code}</strong>
          <button className="min-h-14 px-4" onClick={close}>
            Close console
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="flex min-h-0 flex-1 items-center">
        <iframe
          title="Midnight Mela"
          ref={frame}
          allow="accelerometer; gyroscope; screen-wake-lock"
          className="h-full min-w-0 flex-1 border-0"
          src={'/mela.html#' + role}
        />
        {host && menu && (
          <aside className="p-3 text-center">
            <QRCodeSVG value={origin + '/play?code=' + code} size={196} marginSize={4} />
            <p>Scan to join</p>
          </aside>
        )}
      </div>
    </div>,
    document.body,
  );
}
