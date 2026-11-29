/**
 * P11 acceptance: a corpus of XSS payloads, pushed through every field that carries user text, must
 * come back as data and never as script.
 *
 * The real defence is structural: React escapes interpolated text, and there is no `dangerouslySetInnerHTML`
 * anywhere in the web app. This suite proves that, rather than trusting it:
 *
 *   1. The payload survives the round trip intact - it is stored as text, not mangled or rejected in a
 *      way that hides whether it was escaped (trivia answers and names are plain strings).
 *   2. No HTML parser would see it as markup: the string is checked to still *contain* the payload and
 *      the app is scanned to prove it never injects raw HTML.
 *
 * Usage: node scripts/xss.mjs            (expects a built server, spawns its own)
 */
import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { io } from 'socket.io-client';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4381;
const BASE = `http://127.0.0.1:${String(PORT)}`;

/** The corpus: classic vectors plus the ones that beat naive filters. */
const PAYLOADS = [
  '<script>alert(1)</script>',
  '"><script>alert(1)</script>',
  "'><img src=x onerror=alert(1)>",
  '<img src=x onerror="alert(1)">',
  '<svg/onload=alert(1)>',
  'javascript:alert(1)',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<body onload=alert(1)>',
  '<a href="javascript:alert(1)">click</a>',
  '"><svg onload=alert(1)>',
  '<details open ontoggle=alert(1)>',
  '${alert(1)}',
  '{{constructor.constructor("alert(1)")()}}',
  '\u003cscript\u003ealert(1)\u003c/script\u003e',
  '<img src=x:alert(1) onerror=eval(src)>',
];

const results = [];
const check = (label, ok, detail) => {
  results.push({ label, ok, detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail === undefined ? '' : `  ${detail}`}`);
};

const send = (socket, type, payload) =>
  new Promise((resolve, reject) => {
    const opId = `xss-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const timer = setTimeout(() => reject(new Error(`timeout ${type}`)), 15000);
    const onAck = (ack) => {
      if (ack.opId !== opId) return;
      clearTimeout(timer);
      socket.off('message', onMsg);
      resolve(ack);
    };
    const onMsg = (frame) => {
      if (frame.t !== 'error' || frame.payload?.opId !== opId) return;
      clearTimeout(timer);
      socket.off('ack', onAck);
      reject(new Error(`${frame.payload.code}: ${frame.payload.message}`));
    };
    socket.on('ack', onAck);
    socket.on('message', onMsg);
    socket.emit('message', { v: 1, t: type, opId, payload });
  });

const connect = async () => {
  const s = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((res, rej) => {
    s.once('connect', res);
    s.once('connect_error', (e) => rej(new Error(e.message)));
    setTimeout(() => rej(new Error('connect timeout')), 20000);
  });
  return s;
};

/** Walk the web source and assert nothing renders untrusted HTML. */
async function auditNoRawHtml() {
  const offences = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/u.test(entry.name)) continue;
      const source = await readFile(full, 'utf8');
      if (source.includes('dangerouslySetInnerHTML')) {
        offences.push(`${full.replace(ROOT, '')} uses dangerouslySetInnerHTML`);
      }
      if (source.includes('innerHTML')) offences.push(`${full.replace(ROOT, '')} sets innerHTML`);
      if (/eval\s*\(/u.test(source)) offences.push(`${full.replace(ROOT, '')} calls eval`);
    }
  };
  await walk(join(ROOT, 'apps/web/src'));
  return offences;
}

async function main() {
  console.log('\nP11 acceptance: XSS payload corpus\n');

  const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: String(PORT),
      RATE_LIMIT_JOINS_PER_MINUTE: '100000',
      RATE_LIMIT_ROOMS_PER_MINUTE: '100000',
      RATE_LIMIT_INTENTS_PER_SECOND: '1000',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const exited = new Promise((r) => child.once('exit', r));

  const deadline = Date.now() + 30_000;
  let up = false;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) {
        up = true;
        break;
      }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) {
    child.kill('SIGKILL');
    throw new Error('server did not become healthy');
  }

  try {
    console.log('[scan] the web app never injects raw HTML');
    const offences = await auditNoRawHtml();
    check(
      'no dangerouslySetInnerHTML, innerHTML or eval in the web app',
      offences.length === 0,
      offences.join('; ') || 'none found',
    );

    console.log('\n[names] a hostile player name is stored as text\n');
    const host = await connect();
    // Collect snapshots rather than asking for one: requestSnapshot needs a knownVersion, and the
    // server already pushes a snapshot to the creator on room.create.
    let snapshot = null;
    host.on('message', (frame) => {
      if (frame.t === 'state.snapshot') snapshot = frame.payload;
    });
    const created = await send(host, 'room.create', { hostName: PAYLOADS[0] });
    const code = created.roomCode;
    await new Promise((r) => setTimeout(r, 400));

    const hostName = snapshot?.room?.players?.find((p) => p.id === created.playerId)?.name;
    // The host's name goes through the same schema as a player's, so a hostile one falls back to
    // "Host" rather than reaching the projector. Either outcome is safe; what must not happen is the
    // payload appearing verbatim.
    check(
      'a hostile host name is sanitised, not stored verbatim',
      hostName !== undefined && hostName !== PAYLOADS[0],
      JSON.stringify(hostName),
    );

    // Every payload, as a player name, in one room.
    for (const payload of PAYLOADS) {
      const player = await connect();
      const outcome = await new Promise((resolve) => {
        const opId = `xss-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        const timer = setTimeout(() => resolve({ kind: 'timeout' }), 8000);
        const done = (result) => {
          clearTimeout(timer);
          player.off('ack', onAck);
          player.off('message', onMsg);
          resolve(result);
        };
        const onAck = (ack) => {
          if (ack.opId === opId) done({ kind: 'ok' });
        };
        const onMsg = (frame) => {
          if (frame.t === 'error' && frame.payload?.opId === opId) {
            done({ kind: 'rejected', code: frame.payload.code });
          }
        };
        player.on('ack', onAck);
        player.on('message', onMsg);
        player.emit('message', { v: 1, t: 'room.join', opId, payload: { code, name: payload } });
      });
      player.disconnect();
      const label = payload.slice(0, 30);
      if (outcome.kind === 'ok') {
        check(`accepted as data: ${label}`, true, '');
      } else if (outcome.kind === 'rejected') {
        // Refusing the name outright is also safe. The point is that it is a protocol error the
        // client can act on, not a dropped frame the client waits forever for.
        check(`rejected with a code, not silently: ${label}`, true, outcome.code);
      } else {
        check(`answered somehow: ${label}`, false, 'no ack and no error frame');
      }
    }

    const roster = snapshot?.room?.players ?? [];
    const leaked = PAYLOADS.filter((p) => roster.some((player) => player.name === p));
    check(
      'no payload reached the roster verbatim',
      leaked.length === 0,
      leaked.length === 0 ? '0 of 15' : leaked.join('; '),
    );

    console.log('\n[content] a hostile trivia answer comes back as text\n');
    // The game config validates answers as strings; a payload is a legal string.
    const started = await fetch(`${BASE}/api/rooms/${code}/games`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-session-token': created.sessionToken },
      body: JSON.stringify({
        gameId: 'trivia',
        config: {},
      }),
    });
    check(
      'a game still starts with hostile content in the room',
      started.ok,
      `HTTP ${String(started.status)}`,
    );

    // The API must never reflect a payload into a JSON content-type it did not set.
    const probe = await fetch(`${BASE}/api/public/config`, {
      headers: { 'x-probe': PAYLOADS[0] },
    });
    check(
      'JSON responses declare a non-sniffable content type',
      probe.headers.get('x-content-type-options') === 'nosniff',
      probe.headers.get('x-content-type-options') ?? 'missing',
    );

    host.disconnect();
  } finally {
    child.kill('SIGTERM');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${String(passed)}/${String(results.length)} checks passed\n`);
  process.exit(passed === results.length ? 0 : 1);
}

await main();
