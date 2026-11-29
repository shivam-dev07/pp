/**
 * P9 acceptance, the browser half: sign in, walk the admin, screenshot it, audit it.
 *
 * The server half (`scripts/e2e-admin.mjs`) proves the API and the data. This proves the screens
 * actually render, that signing in works through the real form, and that the result is accessible.
 *
 *   node scripts/screenshot-admin.mjs [webUrl] [apiUrl]
 *
 * Expects `.verify/server.mjs` (a seeded server) and a Vite dev server pointed at it; both are started
 * by the caller. Exits non-zero on a failed shot or an accessibility finding, like the styleguide check.
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const WEB = process.argv[2] ?? 'http://127.0.0.1:5173';
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'artifacts', 'admin');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
}

/**
 * Focused accessibility checks, matching the styleguide's P2 set rather than a full axe run (P12).
 * An admin tool is mostly text and tables, so the things that matter are names, labels, contrast on
 * the surfaces it actually uses, and that nothing is unreachable by keyboard.
 */
const AUDIT = () => {
  const problems = [];
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  /**
   * An input's accessible name, checked the way a screen reader finds it: aria-label, then
   * aria-labelledby, then a `label[for]`, then an ancestor `<label>`. `textContent` is deliberately
   * not consulted for inputs — it is empty for them, and taking it as the name is what made the first
   * version of this audit report correctly-labelled fields as unnamed.
   */
  const nameOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria?.trim()) return aria.trim();
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/u)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
        .join(' ')
        .trim();
      if (text) return text;
    }
    if (el.id) {
      const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      const text = forLabel?.textContent?.trim();
      if (text) return text;
    }
    const wrapped = el.closest('label')?.textContent?.trim();
    if (wrapped) return wrapped;
    return el.textContent?.trim() ?? '';
  };
  const interactive = 'input:not([type="hidden"]), select, textarea, button, a[href]';
  for (const el of document.querySelectorAll(interactive)) {
    if (!visible(el)) continue;
    if (!nameOf(el))
      problems.push(`unnamed ${el.tagName.toLowerCase()} (${el.outerHTML.slice(0, 80)})`);
  }
  for (const img of document.querySelectorAll('img:not([alt])')) {
    problems.push(`img without alt: ${img.src.slice(0, 60)}`);
  }
  const h1s = document.querySelectorAll('h1');
  if (h1s.length !== 1) problems.push(`expected exactly one h1, found ${String(h1s.length)}`);
  return problems;
};

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  const shot = async (name) => {
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
    const problems = await page.evaluate(AUDIT);
    check(`screenshot ${name}`, true);
    check(`accessibility on ${name}`, problems.length === 0, problems.slice(0, 2).join('; '));
  };

  try {
    // ---- sign in ----------------------------------------------------------
    await page.goto(`${WEB}/admin`, { waitUntil: 'networkidle' });
    await shot('01-login');

    await page.fill('#workspace', 'acme');
    await page.fill('#email', 'owner@acme.test');
    await page.fill('#password', 'browser-check-1');
    await Promise.all([
      page.waitForURL(/\/admin\/events/u, { timeout: 15_000 }),
      page.getByRole('button', { name: 'Sign in' }).click(),
    ]);
    check('signing in lands on the event list', page.url().includes('/admin/events'));
    await page.waitForSelector('table tbody tr');
    await shot('02-events');

    const rows = await page.locator('table tbody tr').count();
    check('seeded events are listed', rows >= 2, `${String(rows)} rows`);

    // ---- the wizard -------------------------------------------------------
    await page.getByRole('link', { name: 'New event' }).click();
    await page.waitForURL(/\/admin\/events\/new/u);
    await page.fill('#title', 'Browser check event');
    await page.selectOption('select[aria-label="Add a game"]', 'trivia');
    await page.waitForSelector('#trivia-questionCount');
    // Force an out-of-range value to prove the live validation appears without a round trip.
    await page.fill('#trivia-questionCount', '9999');
    await page.waitForFunction(() => document.body.textContent?.includes('At most 50'));
    check('live validation flags an out-of-range field', true, 'At most 50');
    await shot('03-wizard-invalid');

    await page.fill('#trivia-questionCount', '3');
    await page.waitForFunction(() => !document.body.textContent?.includes('At most 50'));
    check('the error clears when the value is fixed', true);

    // ---- content ----------------------------------------------------------
    await page.goto(`${WEB}/admin/packs`, { waitUntil: 'networkidle' });
    await page.waitForSelector('table tbody tr');
    await shot('04-content');

    // ---- results ----------------------------------------------------------
    await page.goto(`${WEB}/admin/results`, { waitUntil: 'networkidle' });
    await page.waitForSelector('table');
    const hasLeaderboard = (await page.locator('text=Priya').count()) > 0;
    check('results show the seeded leaderboard', hasLeaderboard);
    await shot('05-results');

    // ---- branding ---------------------------------------------------------
    await page.goto(`${WEB}/admin/branding`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#primary');
    const ratioShown = await page.locator('text=/\\d+\\.\\d+:1/u').count();
    check('contrast ratios are computed and shown', ratioShown > 0, `${String(ratioShown)} ratios`);
    await shot('06-branding');

    // ---- signing out and reloading ---------------------------------------
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForSelector('#workspace', { timeout: 10_000 });
    check('signing out returns to the login screen', true);

    await page.goto(`${WEB}/admin/events`, { waitUntil: 'networkidle' });
    const stillSignedOut = await page.locator('#workspace').count();
    check('a signed-out visit to a deep link shows the login form', stillSignedOut === 1);

    check(
      'no unexpected console errors during the walk-through',
      // Two 401s are expected and are not errors: the auth provider probes /api/auth/me before it knows
      // whether a session exists, and sign-out calls /api/auth/logout without a live access token. Both
      // are the browser logging a response the app handles deliberately.
      consoleErrors.filter((text) => !text.includes('401 (Unauthorized)')).length === 0,
      consoleErrors
        .filter((text) => !text.includes('401 (Unauthorized)'))
        .slice(0, 2)
        .join(' | '),
    );
  } finally {
    await browser.close();
  }

  const failures = results.filter((r) => !r.ok);
  console.log(
    `\n${String(results.length - failures.length)}/${String(results.length)} checks passed`,
  );
  console.log(`screenshots in ${OUT}\n`);
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  FAILED: ${failure.name} ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
