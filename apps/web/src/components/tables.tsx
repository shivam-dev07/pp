import { useCallback, useEffect, useRef, useState } from 'react';

import { useSession } from '../net/session-provider';
import { loadSession } from '../net/session.js';
import { resolveApiBase } from '../net/socket-service.js';

import { PartyConsole } from './party-console';
import { RaceScreen } from './race-screen.js';

type Scores = [string, number][];
type Frame = {
  console?: boolean;
  racing?: boolean;
  data?: { g: number };
  names?: string[];
  rules?: string[];
  error?: string;
  id?: string;
  name?: string;
  rule?: string;
  results?: { done: string; scores: Scores; turn: string }[];
  scores?: Scores;
  turn?: string;
  done?: string;
  table?: number;
  prompt?: string;
  board?: string;
  choices?: string[];
  rev?: number;
  input?: string;
  art?: string;
  log?: string[];
  waiting?: boolean;
};
export const tableNames = [
  'Quick Bell',
  'Punchline Club',
  'Blackjack',
  'Four in a Row',
  'Crazy Eights',
  'Midnight Mela',
  'Sunset Relay',
];

export async function openTable(g: number) {
  const s = loadSession();
  if (!s) throw new Error('Join a room first.');
  const response = await fetch(resolveApiBase() + '/api/rooms/' + s.roomCode + '/tables', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': s.sessionToken },
    body: JSON.stringify({ action: 'open', g }),
  });
  if (!response.ok) throw new Error('Could not start the game.');
  const frame = (await response.json()) as Frame;
  if (!frame.id) throw new Error(frame.error ?? 'Return to the lobby to start a game.');
  window.dispatchEvent(new Event('table-opened'));
}

export function Tables({ host = false }: { host?: boolean }) {
  const [f, set] = useState<Frame>({});
  const [busy, lock] = useState(false);
  const [error, warn] = useState('');
  const screen = useRef<HTMLIFrameElement>(null);
  const seq = useRef(0);
  const sending = useRef(false);
  const { startGame } = useSession();
  const handingOff = useRef(false);
  const send = useCallback(
    async (body: Record<string, unknown> = {}) => {
      const s = loadSession();
      if (!s || sending.current) return;
      const ticket = ++seq.current;
      if (body.action) {
        sending.current = true;
        lock(true);
      }
      try {
        const r = await fetch(resolveApiBase() + '/api/rooms/' + s.roomCode + '/tables', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-session-token': s.sessionToken },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(6000),
        });
        if (!r.ok) throw Error();
        const frame = (await r.json()) as Frame;
        if (ticket !== seq.current) return;
        if (host && !frame.id && !frame.error && !handingOff.current) {
          try {
            if (sessionStorage.getItem('mela-return') === s.roomCode) {
              sessionStorage.removeItem('mela-return');
              await openTable(5);
            }
          } catch {
            // Storage is optional.
          }
        }
        if (frame.id || !frame.error) set(frame);
        if (body.action || frame.error) warn(frame.error ?? '');
        else warn((old) => (old.startsWith('Table unavailable') ? '' : old));
      } catch {
        if (ticket === seq.current) warn('Table unavailable. Retrying…');
      } finally {
        if (body.action) {
          sending.current = false;
          lock(false);
        }
      }
    },
    [host],
  );
  useEffect(() => {
    if (!host || !f.console || !f.id) return;
    const id = f.id;
    async function handoff(event: Event) {
      const slot = (event as CustomEvent<number>).detail;
      const seat = loadSession();
      if (!seat || handingOff.current || !Number.isInteger(slot) || slot < 0 || slot > 10) return;
      handingOff.current = true;
      try {
        await send({ action: 'close', id });
        const game = (['trivia', 'bluff', 'survey', 'draw', 'colleague', 'festive'] as const)[slot];
        if (game) {
          const result = await startGame(game);
          if (!result.ok) throw Error(result.message ?? 'Check the game setup.');
        } else await openTable(slot - 6);
        try {
          sessionStorage.setItem('mela-return', seat.roomCode);
        } catch {
          // Manual return remains available in the game picker.
        }
      } catch (cause) {
        warn(cause instanceof Error ? cause.message : 'Could not open that game.');
        await openTable(5).catch(() => undefined);
      } finally {
        handingOff.current = false;
      }
    }
    const launch = (e: Event) => void handoff(e);
    window.addEventListener('mela-launch', launch);
    return () => window.removeEventListener('mela-launch', launch);
  }, [f.console, f.id, host, startGame, send]);
  useEffect(() => {
    let live = true;
    let timer: number;
    // `seq` is a numeric ticket counter, not a DOM node: alias the ref inside the effect so the
    // cleanup invalidates in-flight polls against the same object the poller writes to.
    const ticket = seq;
    async function poll() {
      await send();
      if (live) timer = window.setTimeout(() => void poll(), 1200 + Math.random() * 400);
    }
    void poll();
    const refresh = () => void send();
    window.addEventListener('table-opened', refresh);
    return () => {
      live = false;
      window.removeEventListener('table-opened', refresh);
      window.clearTimeout(timer);
      ticket.current++;
    };
  }, [send]);

  useEffect(() => {
    if (!f.data || host) return;
    const child = screen.current?.contentWindow;
    const sync = () => child?.postMessage({ kind: 'night-frame', frame: f }, location.origin);
    /** Message posted by the Nightshift iframe. Same-origin and child-checked below. */
    type NightMessage = {
      kind?: string;
      id?: string;
      index?: number;
      value?: string;
      rev?: number;
    };
    function receive(e: MessageEvent) {
      if (!child || e.source !== child || e.origin !== location.origin) return;
      const data = e.data as NightMessage | null | undefined;
      if (data?.kind === 'night-ready') sync();
      if (data?.kind === 'night-play' && data.id === f.id && !sending.current) {
        const { index, value, rev } = data;
        void send({ action: 'play', id: f.id, index, value, rev });
      }
    }
    window.addEventListener('message', receive);
    sync();
    return () => window.removeEventListener('message', receive);
  }, [f, host, send]);
  if (f.racing && f.id) {
    return (
      <div>
        {error && <p role="alert">{error}</p>}
        <strong>Sunset Relay · 20-car grid</strong>
        {host && (
          <button
            className="min-h-tap px-4 font-bold"
            disabled={busy}
            onClick={() => void send({ action: 'close', id: f.id })}
          >
            End race
          </button>
        )}
        <RaceScreen host={host} key={f.id} id={f.id} />
      </div>
    );
  }
  if (f.console && f.id) {
    return (
      <PartyConsole id={f.id} host={host} close={() => void send({ action: 'close', id: f.id })} />
    );
  }
  if (!host && f.data)
    return (
      <div>
        {error && <p role="alert">{error}</p>}
        <iframe
          ref={screen}
          title={f.name ?? 'Game table'}
          src="/nightshift.html#live"
          style={{ width: '100%', height: '82dvh', border: 0, borderRadius: 18 }}
        />
      </div>
    );
  if (!f.id) return null;
  if (!host) return <p>Join the next round of {f.name}.</p>;
  return (
    <section className="rounded-xl border border-border bg-surface-raised p-4">
      <h3 className="text-h3 font-bold">{f.name}</h3>
      {error && <p role="alert">{error}</p>}
      <p>{f.rule}</p>
      <button
        className="my-3 rounded-xl bg-brand px-4 py-3 text-brand-contrast"
        disabled={busy}
        onClick={() => void send({ action: 'close', id: f.id })}
      >
        End tables
      </button>
      <ol className="max-h-64 overflow-y-auto">
        {f.results?.map((r, i) => (
          <li key={i}>
            Table {i + 1} · {r.done || 'Playing'} ·{' '}
            {r.scores.map(([name, score]) => name + ' ' + String(score)).join(' · ')}
          </li>
        ))}
      </ol>
    </section>
  );
}
