/**
 * Desktop join-card checks: is the QR big enough to scan from a room away, and is it centred?
 *
 * The host lobby is held up to a room, so the QR has to be the largest thing on the screen and it has
 * to be centred - an off-centre card is what makes people walk up to the screen to scan it. A QR that
 * has been stretched out of square is worse than a small one, because it silently will not scan, so
 * that is asserted too.
 *
 *   BASE=http://127.0.0.1:8080 node scripts/e2e-desktop-join-card.mjs
 */
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080';
const HOST_USER = process.env.HOST_USER ?? 'host';
const HOST_PASS = process.env.HOST_PASS ?? 'party2026';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (label, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}  ${detail}`);
};

/** Phone and tablet widths are held at arm's length; desktop widths are the ones held up to a room. */
const DESKTOP_WIDTHS = [1024, 1280, 1440, 1920];
const SMALL_QR_MIN = 96;
const DESKTOP_QR_MIN = 180;

async function openLobby(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${BASE}/host`, { waitUntil: 'load' });
  await sleep(900);
  await page.getByLabel(/host username/i).fill(HOST_USER);
  await page.getByLabel(/^password$/i).fill(HOST_PASS);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await sleep(1500);
  const create = page.getByRole('button', { name: /^create room$/i });
  if (await create.isVisible().catch(() => false)) await create.click();
  await page.waitForSelector('[data-testid="room-code"]', { timeout: 20000 });
  await sleep(1400);
  return page;
}

const measure = async (page) =>
  page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const svg = document.querySelector('svg[aria-label]');
    const card = document.querySelector('[aria-label^="Room code"]')?.closest('div.rounded-xl');
    const sb = svg?.getBoundingClientRect();
    const cb = card?.getBoundingClientRect();
    return {
      vw,
      vh,
      qrW: sb ? Math.round(sb.width) : null,
      qrH: sb ? Math.round(sb.height) : null,
      drift: cb ? Math.round(cb.left + cb.width / 2 - vw / 2) : null,
      onScreen: cb ? cb.top >= -1 && cb.bottom <= vh + 1 : null,
      pageScrolls: document.documentElement.scrollHeight > vh + 1,
    };
  });

const browser = await chromium.launch();

console.log(`\nDesktop join card against ${BASE}\n`);

console.log('[desktop: QR large, centred, on screen]');
for (const width of DESKTOP_WIDTHS) {
  const page = await openLobby(browser, width, 900);
  const r = await measure(page);

  check(
    `${String(width)}px: QR is at least ${String(DESKTOP_QR_MIN)}px`,
    r.qrW !== null && r.qrW >= DESKTOP_QR_MIN,
    `${String(r.qrW)}px`,
  );
  // A QR that is not square will not scan. This is the failure a size-only check would miss.
  check(
    `${String(width)}px: the QR is square`,
    r.qrW !== null && r.qrH !== null && Math.abs(r.qrW - r.qrH) <= 1,
    `${String(r.qrW)}x${String(r.qrH)}`,
  );
  check(
    `${String(width)}px: the join card is centred`,
    r.drift !== null && Math.abs(r.drift) <= 4,
    `off centre by ${String(r.drift)}px`,
  );
  check(`${String(width)}px: the QR is fully on screen`, r.onScreen === true, '');
  check(
    `${String(width)}px: the page does not scroll away from the QR`,
    r.pageScrolls === false,
    '',
  );
  await page.close();
}

console.log('\n[scaling: a projector gets a bigger QR than a TV]');
{
  const tv = await openLobby(browser, 1280, 900);
  const tvR = await measure(tv);
  await tv.close();
  const projector = await openLobby(browser, 1440, 900);
  const projR = await measure(projector);
  await projector.close();
  check(
    'a 1440px projector shows a larger QR than a 1280px TV',
    (projR.qrW ?? 0) > (tvR.qrW ?? 0),
    `${String(tvR.qrW)}px -> ${String(projR.qrW)}px`,
  );
}

console.log('\n[small screens keep a compact card]');
for (const width of [390, 768]) {
  const page = await openLobby(browser, width, 844);
  const r = await measure(page);
  check(
    `${String(width)}px: QR stays compact (>=${String(SMALL_QR_MIN)}px)`,
    r.qrW !== null && r.qrW >= SMALL_QR_MIN,
    `${String(r.qrW)}px`,
  );
  check(
    `${String(width)}px: the QR is square`,
    r.qrW === r.qrH,
    `${String(r.qrW)}x${String(r.qrH)}`,
  );
  check(`${String(width)}px: the QR is fully on screen`, r.onScreen === true, '');
  await page.close();
}

await browser.close();

const passed = results.filter(Boolean).length;
console.log(`\n${String(passed)}/${String(results.length)} checks passed`);
process.exit(passed === results.length ? 0 : 1);
