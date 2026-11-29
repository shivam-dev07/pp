import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
let failures = 0;

for (const width of [320, 390, 768, 1280]) {
  const page = await browser.newPage({
    viewport: { width, height: 844 },
    isMobile: width < 768,
    hasTouch: width < 768,
  });
  await page.goto(`${BASE}/host`, { waitUntil: 'load' });
  await sleep(900);
  await page.getByLabel(/host username/i).fill('host');
  await page.getByLabel(/^password$/i).fill('party2026');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await sleep(1500);
  const create = page.getByRole('button', { name: /^create room$/i });
  if (await create.isVisible().catch(() => false)) await create.click();
  await page.waitForSelector('[data-testid="room-code"]', { timeout: 20000 });
  await sleep(1200);

  // Start trivia so we land on the in-game stage, which is the other HostStage consumer.
  const addGame = page.getByRole('button', { name: /add game/i }).first();
  await addGame.waitFor({ state: 'visible', timeout: 15000 });
  await addGame.click();
  await sleep(800);
  const tile = page
    .getByRole('dialog')
    .getByRole('button', { name: /trivia/i })
    .first();
  await tile.scrollIntoViewIfNeeded().catch(() => {});
  await tile.click({ timeout: 20000 });
  await sleep(3000);
  const intro = page.getByRole('button', { name: /start the game/i }).first();
  if (await intro.isVisible().catch(() => false)) {
    await intro.click();
    await sleep(2500);
  }

  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const overflowX = document.documentElement.scrollWidth > vw + 1;
    // No element with visible text may extend past the viewport horizontally.
    let wide = [];
    for (const el of document.querySelectorAll('main *, footer *')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.right > vw + 2) {
        const t = (el.textContent ?? '').trim().slice(0, 20);
        if (t) wide.push(`<${el.tagName.toLowerCase()}> "${t}" r=${String(Math.round(b.right))}`);
      }
    }
    const back = document.querySelector('[data-testid="back-to-lobby"]');
    return {
      overflowX,
      wide: wide.slice(0, 3),
      backVisible: back ? back.getBoundingClientRect().width > 0 : null,
      backOnScreen: back ? back.getBoundingClientRect().bottom <= vh + 1 : null,
      stageText: (document.querySelector('main')?.textContent ?? '').trim().slice(0, 50),
    };
  });

  const bad = [];
  if (r.overflowX) bad.push('horizontal overflow');
  if (r.wide.length > 0) bad.push(`content past viewport: ${r.wide.join('; ')}`);
  if (bad.length > 0) failures += 1;
  console.log(
    `${String(width)}px  backToLobby=${String(r.backVisible)}  ${bad.length === 0 ? 'OK' : 'PROBLEM: ' + bad.join(' | ')}`,
  );
  await page.close();
}

console.log(
  failures === 0
    ? '\nin-game stage clean at all widths'
    : `\n${String(failures)} widths with problems`,
);
await browser.close();
process.exit(failures === 0 ? 0 : 1);
