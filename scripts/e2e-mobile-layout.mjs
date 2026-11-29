import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WIDTHS = [320, 360, 390, 414, 768, 1280];
const browser = await chromium.launch();
let failures = 0;

for (const width of WIDTHS) {
  const ctx = await browser.newContext({
    viewport: { width, height: width >= 768 ? 900 : 844 },
    screen: { width, height: width >= 768 ? 900 : 844 },
    isMobile: width < 768,
    hasTouch: width < 768,
  });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/host`, { waitUntil: 'load' });
  await sleep(900);
  await page.getByLabel(/host username/i).fill('host');
  await page.getByLabel(/^password$/i).fill('party2026');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await sleep(1500);
  const create = page.getByRole('button', { name: /^create room$/i });
  if (await create.isVisible().catch(() => false)) await create.click();
  await page.waitForSelector('[data-testid="room-code"]', { timeout: 20000 });
  await sleep(1400);

  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;

    /** Area of intersection between two elements, in px². */
    const overlap = (a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      return x > 0 && y > 0 ? Math.round(x * y) : 0;
    };

    // Whether the document scrolls sideways. Decorative backdrop circles are clipped by their own
    // wrapper, so this measures the page rather than the intent of the decoration.
    const overflowX = document.documentElement.scrollWidth > vw + 1;

    const qrCodeEl = document.querySelector('[aria-label^="Room code"]');
    const card = qrCodeEl?.closest('div.rounded-xl') ?? null;

    // The QR card must not overflow the viewport horizontally.
    const cardRect = card?.getBoundingClientRect();

    /*
     * Nothing must overlap the join card. Candidates come from both `main` and `footer`, because on a
     * phone the card now lives inside `main` instead of the footer.
     */
    let cardOverlaps = [];
    if (card) {
      const candidates = [...document.querySelectorAll('main *, footer *')];
      for (const sib of candidates) {
        if (sib === card || card.contains(sib) || sib.contains(card)) continue;
        if (['MAIN', 'SECTION', 'DIV', 'FOOTER'].includes(sib.tagName) && sib.children.length > 2) {
          continue; // layout container that also carries descendant text
        }
        const text = (sib.textContent ?? '').trim();
        if (text.length === 0) continue; // pure layout box, nothing painted
        if (card.contains(sib)) continue;
        const a = overlap(card, sib);
        if (a > 0) cardOverlaps.push(`<${sib.tagName.toLowerCase()}> "${text.slice(0, 24)}"`);
      }
    }

    return {
      vw,
      vh,
      overflowX,
      cardW: cardRect ? Math.round(cardRect.width) : null,
      cardH: cardRect ? Math.round(cardRect.height) : null,
      cardInsideViewport: cardRect ? cardRect.left >= -1 && cardRect.right <= vw + 1 : null,
      footerH: document.querySelector('footer')
        ? Math.round(document.querySelector('footer').getBoundingClientRect().height)
        : null,
      cardOverlaps,
      qrVisible: cardRect ? cardRect.top >= -1 && cardRect.bottom <= vh : null,
    };
  });

  const bad = [];
  if (r.overflowX) bad.push('horizontal overflow');
  if (!r.cardInsideViewport) bad.push('join card outside viewport');
  if (!r.qrVisible) bad.push('join card not fully on screen');
  /*
   * Deliberately NOT asserting "main does not overlap footer": on a phone the footer is sticky, so it
   * sits over scrolled content by design. The requirement is that nothing overlaps the join *card*,
   * because that is what the user reported seeing collide - and that is checked via cardOverlaps.
   */
  if (r.cardOverlaps.length > 0) bad.push(`card overlaps: ${r.cardOverlaps.join(', ')}`);

  if (bad.length > 0) failures += 1;
  console.log(
    `${String(width)}px  card=${String(r.cardW)}x${String(r.cardH)}  footer=${String(r.footerH)}  onScreen=${String(r.qrVisible)}  ${bad.length === 0 ? 'OK' : 'PROBLEM: ' + bad.join('; ')}`,
  );
  await ctx.close();
}

console.log(
  `\n${failures === 0 ? 'all widths clean' : String(failures) + ' widths with problems'}`,
);
await browser.close();
process.exit(failures === 0 ? 0 : 1);
