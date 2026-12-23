/**
 * Verifies the redesigned cards render as intended, in both themes.
 *
 * Checks that the gradient art header actually paints, the icon sits inside it, the meta row aligns
 * across every card, and nothing collapses in dark mode.
 */
import { chromium, devices } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (label, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`);
};

const browser = await chromium.launch();

const inspect = async (page, label) => {
  console.log(`\n=== ${label} ===`);
  const d = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#games article')];
    return cards.map((c) => {
      const header = c.querySelector('div');
      const hs = header ? getComputedStyle(header) : null;
      const svgs = c.querySelectorAll('svg').length;
      const rect = c.getBoundingClientRect();
      const meta = c.querySelector('dl');
      const mr = meta ? meta.getBoundingClientRect() : null;
      return {
        title: c.querySelector('h3')?.textContent?.trim() ?? '',
        h: Math.round(rect.height),
        headerBg: hs ? hs.backgroundImage.slice(0, 46) : 'none',
        headerH: header ? Math.round(header.getBoundingClientRect().height) : 0,
        svgCount: svgs,
        metaOffset: mr ? Math.round(mr.top - rect.top) : null,
        cardBg: getComputedStyle(c).backgroundColor,
      };
    });
  });
  for (const c of d) {
    console.log(
      `  ${String(c.h)}px hdr=${String(c.headerH)} svg=${String(c.svgCount)} metaAt=+${String(c.metaOffset)} bg=${c.cardBg} "${c.title}"`,
    );
  }
  check(
    'every card has a gradient header',
    d.every((c) => c.headerBg.includes('gradient')),
    '',
  );
  check(
    'every card has an icon SVG',
    d.every((c) => c.svgCount >= 2),
    '',
  );
  check('all card heights equal', new Set(d.map((c) => c.h)).size === 1, `${String(d[0]?.h)}px`);
  check('meta rows align across cards', new Set(d.map((c) => c.metaOffset)).size === 1, '');
};

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(BASE, { waitUntil: 'load' });
await sleep(1500);
await inspect(page, 'desktop light');

// Dark mode: the token file defines a `.dark` block; toggle the class and re-measure.
await page.evaluate(() => document.documentElement.classList.add('dark'));
await sleep(600);
await inspect(page, 'desktop dark');

const mctx = await browser.newContext({ ...devices['Pixel 7'] });
const mpage = await mctx.newPage();
await mpage.goto(BASE, { waitUntil: 'load' });
await sleep(1500);
await inspect(mpage, 'mobile');

const passed = results.filter(Boolean).length;
console.log(`\n${String(passed)}/${String(results.length)} checks passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
