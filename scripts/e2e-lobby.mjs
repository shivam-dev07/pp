/**
 * P3 acceptance E2E: 1 host + 20 players, refresh-resume, kick, lock, axe-lite.
 *
 * Usage: node scripts/e2e-lobby.mjs
 *
 * Builds the web bundle first so the test always exercises current source, then runs a server and a
 * preview proxy on dedicated ports. All child processes are killed as trees on exit.
 */
import { chromium } from '@playwright/test';
import { execSync } from 'node:child_process';

import { createStack, sleep, waitForHttp } from './e2e-stack.mjs';

const SERVER_PORT = 4311;
const WEB_PORT = 4310;
const WEB = `http://127.0.0.1:${String(WEB_PORT)}`;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`);
}

const stack = createStack();

async function playerCount(page) {
  return page.locator('ul[aria-label="Players"] > li').count();
}

async function main() {
  console.log('building web bundle…');
  execSync('node node_modules/vite/bin/vite.js build', { cwd: 'apps/web', stdio: 'ignore' });

  console.log('starting server + preview…');
  stack.start({
    args: ['apps/server/dist/index.js'],
    env: {
      PORT: String(SERVER_PORT),
      NODE_ENV: 'development',
      JWT_SECRET: 'e2e-secret-0123456789abcdef0123456789',
      CORS_ORIGINS: WEB,
      LOG_LEVEL: 'warn',
    },
    label: 'server',
  });
  stack.start({
    args: ['node_modules/vite/bin/vite.js', 'preview', '--port', String(WEB_PORT), '--strictPort'],
    env: { PARTY_API_URL: API },
    cwd: 'apps/web',
    label: 'preview',
  });

  await waitForHttp(`${API}/healthz`);
  await waitForHttp(WEB);
  const probe = await fetch(`${WEB}/socket.io/?EIO=4&transport=polling`);
  if (!probe.ok) throw new Error(`preview proxy cannot reach socket.io (${String(probe.status)})`);
  console.log('proxy socket.io reachable');

  const browser = await chromium.launch();
  const contexts = [];

  try {
    /* 1. host creates a room */
    const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(hostContext);
    const host = await hostContext.newPage();
    host.on('pageerror', (e) => console.log('   host pageerror:', e.message));
    await host.goto(`${WEB}/host`, { waitUntil: 'networkidle' });
    await host.getByLabel('Your name').fill('Facilitator');
    await host.getByRole('button', { name: /Create room/ }).click();

    const codeLocator = host.locator('h1.font-mono').first();
    try {
      await codeLocator.waitFor({ state: 'visible', timeout: 20_000 });
    } catch {
      console.log('   host body:', (await host.locator('body').innerText()).replace(/\n+/g, ' | '));
      throw new Error('room code never rendered');
    }
    const roomCode = (await codeLocator.innerText()).trim();
    check('host creates a room and sees the room code', /^[A-Z2-9]{4}$/.test(roomCode), roomCode);

    /* 2. 20 players join via the QR URL */
    const players = [];
    for (let i = 1; i <= 20; i++) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(ctx);
      const page = await ctx.newPage();
      await page.goto(`${WEB}/play?code=${roomCode}`, { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Your name').fill(`Player${String(i)}`);
      await page.getByRole('button', { name: 'Join' }).click();
      await page.getByText('You are in!').waitFor({ state: 'visible', timeout: 20_000 });
      players.push(page);
    }
    check('20 players join and reach the waiting room', players.length === 20);

    /* 3. all 20 appear on the host */
    await host.waitForFunction(
      () => document.querySelectorAll('ul[aria-label="Players"] > li').length >= 20,
      undefined,
      { timeout: 25_000 },
    );
    const roster = await playerCount(host);
    check('host lobby shows all 20 players', roster >= 20, `${String(roster)} rows`);

    /* 4. refresh returns to the same seat (no duplicate) */
    const returning = players[0];
    const before = await returning.evaluate(() =>
      JSON.parse(window.sessionStorage.getItem('party.session') ?? 'null'),
    );
    await returning.reload({ waitUntil: 'domcontentloaded' });
    await returning.getByText('You are in!').waitFor({ state: 'visible', timeout: 20_000 });
    const after = await returning.evaluate(() =>
      JSON.parse(window.sessionStorage.getItem('party.session') ?? 'null'),
    );
    check(
      'a refreshing player returns to the same seat',
      Boolean(before?.playerId) && before.playerId === after?.playerId,
      `${String(before?.playerId)} -> ${String(after?.playerId)}`,
    );
    await sleep(700);
    const rosterAfterReload = await playerCount(host);
    check(
      'refresh does not duplicate the seat',
      rosterAfterReload === roster,
      `${String(rosterAfterReload)} rows`,
    );

    /* 5. lock the room refuses a new join */
    await host.getByRole('button', { name: 'Lock room' }).click();
    await host
      .getByRole('button', { name: 'Unlock room' })
      .waitFor({ state: 'visible', timeout: 15_000 });
    check('host can lock the room', true);

    const lateCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    contexts.push(lateCtx);
    const late = await lateCtx.newPage();
    await late.goto(`${WEB}/play?code=${roomCode}`, { waitUntil: 'domcontentloaded' });
    await late.getByLabel('Your name').fill('Latecomer');
    await late.getByRole('button', { name: 'Join' }).click();
    const lockedMsg = late.getByText(/locked/i).first();
    try {
      await lockedMsg.waitFor({ state: 'visible', timeout: 15_000 });
    } catch {
      console.log('   late body:', (await late.locator('body').innerText()).replace(/\n+/g, ' | '));
      throw new Error('locked join showed no lock message');
    }
    check('locked room refuses a new join with a clear message', true, await lockedMsg.innerText());

    await host.getByRole('button', { name: 'Unlock room' }).click();
    await host
      .getByRole('button', { name: 'Lock room' })
      .waitFor({ state: 'visible', timeout: 15_000 });

    /* 6. kick a player; they see the kicked screen */
    const kicked = players[1];
    await host.getByRole('button', { name: 'Remove Player2 from the room' }).click();
    await kicked
      .getByText(/removed you from this room/i)
      .waitFor({ state: 'visible', timeout: 20_000 });
    check('a kicked player sees the kicked screen', true);
    await sleep(900);
    const rosterAfterKick = await playerCount(host);
    check(
      'kicked player is removed from the host roster',
      rosterAfterKick < rosterAfterReload,
      `${String(rosterAfterKick)} rows`,
    );

    /* 7. a kicked seat cannot resume by refreshing */
    await kicked.reload({ waitUntil: 'domcontentloaded' });
    await sleep(2000);
    const kickedState = await kicked.evaluate(() => ({
      sessionCleared: window.sessionStorage.getItem('party.session') === null,
      inRoom: (document.body.textContent ?? '').includes('You are in!'),
    }));
    check(
      'a kicked seat cannot resume by refreshing',
      !kickedState.inRoom,
      `cleared=${String(kickedState.sessionCleared)}`,
    );

    /* 8. axe-lite on both surfaces */
    const joinCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    contexts.push(joinCtx);
    const joinPage = await joinCtx.newPage();
    await joinPage.goto(`${WEB}/play`, { waitUntil: 'networkidle' });
    const joinProblems = await joinPage.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('button, a[href], input')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const fromLabels =
          el.labels && el.labels.length
            ? Array.from(el.labels)
                .map((l) => l.textContent)
                .join(' ')
            : '';
        // Candidate list, not `??`: textContent is '' (not null) for icon-only buttons, which
        // would otherwise mask a valid aria-label later in the chain.
        const candidates = [
          el.getAttribute('aria-label'),
          el.getAttribute('title'),
          fromLabels,
          el.textContent,
        ];
        const name = candidates.find((c) => typeof c === 'string' && c.trim().length > 0);
        if (!name) out.push(`unnamed ${el.tagName.toLowerCase()}`);
        if (el.tagName === 'BUTTON' && !el.disabled && (r.height < 43.5 || r.width < 43.5)) {
          out.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      }
      for (const el of document.querySelectorAll('input')) {
        if (!(el.labels && el.labels.length) && !el.getAttribute('aria-label'))
          out.push(`unlabelled input ${el.type}`);
      }
      return out;
    });
    check(
      'controller join screen passes the a11y audit',
      joinProblems.length === 0,
      joinProblems.join('; '),
    );

    const hostProblems = await host.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('button, a[href]')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const candidates = [
          el.getAttribute('aria-label'),
          el.getAttribute('title'),
          el.textContent,
        ];
        const name = candidates.find((c) => typeof c === 'string' && c.trim().length > 0);
        if (!name) out.push(`unnamed ${el.tagName.toLowerCase()}`);
      }
      const levels = [...document.querySelectorAll('h1,h2,h3')].map((h) =>
        Number(h.tagName.slice(1)),
      );
      let prev = 0;
      for (const level of levels) {
        if (prev !== 0 && level > prev + 1)
          out.push(`heading jump ${String(prev)}->${String(level)}`);
        prev = level;
      }
      return out;
    });
    check('host lobby passes the a11y audit', hostProblems.length === 0, hostProblems.join('; '));
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => {});
    await browser.close();
    stack.stopAll();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(
    `\n${String(results.length - failed.length)}/${String(results.length)} checks passed`,
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('E2E crashed:', err instanceof Error ? err.message : err);
  stack.stopAll();
  process.exit(1);
});
