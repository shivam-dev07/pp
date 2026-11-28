/**
 * P3 PWA acceptance: verifies the real service worker behaviour in a browser.
 *
 * Checks that the install is offered (manifest + icons + HTTPS-equivalent localhost), that the
 * service worker takes control and precaches the shell, and — critically — that offline navigations
 * still load the app shell rather than the browser error page.
 */
import { chromium } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

import { createStack, sleep, waitForHttp } from './e2e-stack.mjs';

const SERVER_PORT = 4301;
const WEB_PORT = 4300;
// `localhost`, not 127.0.0.1: Node's fetch (undici) prefers the ::1 record and does not retry the IPv4 one, so a probe against 127.0.0.1 fails even though the server is up. Chromium is happy with either.
const WEB = `http://localhost:${String(WEB_PORT)}`;
const API = `http://127.0.0.1:${String(SERVER_PORT)}`;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`);
}

const stack = createStack();

async function main() {
  execSync('node node_modules/vite/bin/vite.js build', { cwd: 'apps/web', stdio: 'ignore' });
  mkdirSync('artifacts/pwa', { recursive: true });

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
  console.log('waiting for', WEB);
  const wStarted = Date.now();
  await waitForHttp(WEB);
  console.log('web up after', Date.now() - wStarted, 'ms');

  /* ---------- manifest is served and installable ---------- */
  const manifestRes = await fetch(`${WEB}/manifest.webmanifest`);
  const manifest = await manifestRes.json();
  check('manifest is served', manifestRes.ok, `status ${String(manifestRes.status)}`);
  check('manifest has a name and short_name', Boolean(manifest.name && manifest.short_name));
  check('manifest starts in standalone display', manifest.display === 'standalone');
  check('manifest declares a start_url', typeof manifest.start_url === 'string');

  const iconChecks = [];
  for (const icon of manifest.icons ?? []) {
    const res = await fetch(`${WEB}${icon.src}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // PNG magic number: proves a real image, not an HTML error page.
    const isPng = buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG';
    iconChecks.push({ src: icon.src, ok: res.ok && isPng, bytes: buf.length });
  }
  check(
    'every manifest icon is a real PNG',
    iconChecks.length >= 2 && iconChecks.every((i) => i.ok),
    iconChecks.map((i) => `${i.src.replace('/icons/', '')}=${String(i.bytes)}B`).join(' '),
  );
  const maskable = (manifest.icons ?? []).some((i) => String(i.purpose).includes('maskable'));
  check('manifest provides a maskable icon', maskable);

  /* ---------- service worker controls the page and precaches ---------- */
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto(`${WEB}/play`, { waitUntil: 'load' });

    // Wait for the SW to install and activate.
    // `navigator.serviceWorker.ready` resolves while the worker may still be in `activating` (the
    // activate event runs in the worker thread), so poll for the settled state instead of sampling once.
    const swState = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { supported: false, active: null, scope: null };
      const reg = await navigator.serviceWorker.ready.catch(() => null);
      const worker = reg?.active ?? null;
      for (let i = 0; i < 40 && worker?.state !== 'activated'; i++) {
        await new Promise((r) => setTimeout(r, 250));
      }
      return { supported: true, active: worker?.state ?? null, scope: reg?.scope ?? null };
    });
    check('a service worker activates', swState.active === 'activated', JSON.stringify(swState));

    // Give the precache time to finish on this (cold) profile, then reload so the page is controlled.
    await page.waitForTimeout(2500);
    await page.reload({ waitUntil: 'load' });
    const controlled = await page.evaluate(() => navigator.serviceWorker.controller !== null);
    check('the page is controlled by the service worker', controlled);

    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const out = [];
      for (const name of names) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) out.push(req.url);
      }
      return { names, urls: out };
    });
    // Precache keys carry a revision query (`index.html?__WB_REVISION__=...`), so match on the path.
    const hasShell = cached.urls.some((u) => new URL(u).pathname.endsWith('/index.html'));
    const hasCss = cached.urls.some((u) => u.includes('.css'));
    const hasJs = cached.urls.some((u) => u.includes('/assets/') && u.includes('.js'));
    check(
      'the shell (index.html) is cached',
      hasShell,
      `${String(cached.urls.length)} URLs in ${cached.names.join(',')}`,
    );
    check('CSS and JS are cached', hasCss && hasJs);
    check(
      'the realtime endpoint is never cached',
      !cached.urls.some((u) => u.includes('/socket.io') || u.includes('/api/')),
    );

    /* ---------- offline navigation still serves the shell ---------- */
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    const offlineBody = await page.evaluate(() => document.body.innerText).catch(() => '');
    const shellSurvived =
      offlineBody.includes('Join the game') ||
      offlineBody.includes('Join') ||
      offlineBody.includes('Reconnecting');
    check(
      'an offline reload still serves the app shell',
      shellSurvived,
      offlineBody.replace(/\n+/g, ' | ').slice(0, 120),
    );
    await page.screenshot({ path: 'artifacts/pwa/offline-shell.png' }).catch(() => {});
    await ctx.setOffline(false);
  } finally {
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
  console.error('PWA check crashed:', err instanceof Error ? err.message : err);
  stack.stopAll();
  process.exit(1);
});
