/**
 * P2 acceptance: screenshot + accessibility check of the styleguide.
 *
 * Usage: node scripts/screenshot-styleguide.mjs [baseUrl]
 *
 * Captures 360x800 (phone) and 1920x1080 (host) in light and dark, plus a tenant theme, and runs a
 * focused accessibility audit on each. Exits non-zero when a shot fails or an audit finds a
 * problem, so it can gate CI later (P12 promotes it to a Playwright project).
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const OUT = join(process.cwd(), 'artifacts', 'styleguide');

const VIEWPORTS = [
  { name: 'phone', width: 360, height: 800, deviceScaleFactor: 2 },
  { name: 'host', width: 1920, height: 1080, deviceScaleFactor: 1 },
];

const VARIANTS = [
  { name: 'light', dark: false, tenant: 0 },
  { name: 'dark', dark: true, tenant: 0 },
  { name: 'light-yellow-tenant', dark: false, tenant: 1 },
  { name: 'dark-navy-tenant', dark: true, tenant: 2 },
];

/** Audience-grade checks (axe-full is P12's job; these are the P2 blockers). */
const AUDIT = () => {
  const problems = [];
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };

  // 1. Every interactive control has an accessible name.
  for (const el of document.querySelectorAll(
    'button, a[href], input, select, textarea, [tabindex]',
  )) {
    if (!visible(el)) continue;
    const fromLabels =
      el.labels && el.labels.length
        ? Array.from(el.labels)
            .map((l) => l.textContent ?? '')
            .join(' ')
        : '';
    const candidates = [
      el.getAttribute('aria-label'),
      el.getAttribute('aria-labelledby')
        ? (document.getElementById(el.getAttribute('aria-labelledby'))?.textContent ?? '')
        : null,
      el.getAttribute('title'),
      el.getAttribute('alt'),
      el.getAttribute('placeholder'),
      fromLabels,
      el.textContent,
      el.getAttribute('type') === 'hidden' ? 'hidden' : null,
    ];
    const name = candidates.find((c) => c !== null && String(c).trim().length > 0);
    if (!name) {
      problems.push(`unnamed control: <${el.tagName.toLowerCase()} class="${el.className}">`);
    }
  }

  // 2. Touch targets are at least 44x44 CSS px (the design-system rule).
  for (const el of document.querySelectorAll('button')) {
    if (!visible(el)) continue;
    if (el.disabled) continue; // Disabled controls are not tappable.
    const r = el.getBoundingClientRect();
    if (r.height < 43.5 || r.width < 43.5) {
      problems.push(
        `small target ${Math.round(r.width)}x${Math.round(r.height)}: "${(el.textContent ?? '').trim().slice(0, 24)}"`,
      );
    }
  }

  // 3. No horizontal overflow at this width.
  if (document.documentElement.scrollWidth > window.innerWidth + 1) {
    problems.push(
      `horizontal overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`,
    );
  }

  // 4. Text colour must differ from its background (catches a broken token wiring).
  //    Elements with reduced opacity are excluded: opacity is a intentional state treatment
  //    (dimmed answers, disabled buttons) and is re-checked visually in the screenshots.
  const parse = (rgb) => (rgb.match(/[\d.]+/g) ?? []).map(Number);
  const opacityOf = (el) => {
    let o = 1;
    for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
    return o;
  };
  for (const el of document.querySelectorAll('p, h1, h2, h3, span, li, label')) {
    if (!visible(el) || !(el.textContent ?? '').trim()) continue;
    if (el.closest('[aria-hidden="true"]')) continue;
    if (opacityOf(el) < 0.95) continue;
    const style = getComputedStyle(el);
    const fg = parse(style.color);
    let node = el;
    let bg = null;
    while (node && !bg) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c.length >= 3 && (c[3] === undefined || c[3] > 0.05)) bg = c;
      node = node.parentElement;
    }
    if (!bg || !fg) continue;
    const lum = (c) => {
      const f = c.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
    };
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const px = parseFloat(style.fontSize);
    const large = px >= 24 || (px >= 18.66 && parseInt(style.fontWeight, 10) >= 700);
    if (ratio < (large ? 3 : 4.5)) {
      problems.push(
        `contrast ${ratio.toFixed(2)} (need ${large ? 3 : 4.5}) ${px}px: "${(el.textContent ?? '').trim().slice(0, 32)}"`,
      );
    }
  }

  return [...new Set(problems)].slice(0, 25);
};

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const results = [];

for (const vp of VIEWPORTS) {
  for (const variant of VARIANTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: vp.deviceScaleFactor,
      reducedMotion: 'no-preference',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 160)}`);
    });

    await page.goto(`${BASE}/styleguide`, { waitUntil: 'networkidle' });

    // Drive the on-page controls exactly as a user would.
    if (variant.tenant > 0) {
      await page
        .getByRole('button', { name: variant.tenant === 1 ? /Acme Corp/ : /Ocean Bank/ })
        .click();
    }
    const isDark = await page.locator('html').evaluate((el) => el.classList.contains('dark'));
    if (isDark !== variant.dark) {
      await page.getByRole('button', { name: /^(Dark|Light|उजला|गहरा)$/ }).click();
    }
    await page.waitForTimeout(250);

    const audit = await page.evaluate(AUDIT);
    const file = join(OUT, `${variant.name}-${vp.name}.png`);
    await page.screenshot({ path: file, fullPage: false });
    const fullFile = join(OUT, `${variant.name}-${vp.name}-full.png`);
    await page.screenshot({ path: fullFile, fullPage: true });

    results.push({
      shot: `${variant.name} @ ${vp.name}`,
      file,
      dark: await page.locator('html').evaluate((el) => el.classList.contains('dark')),
      brand: await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--brand').trim(),
      ),
      audit,
      errors,
    });
    await context.close();
  }
}

await browser.close();

let failed = false;
for (const r of results) {
  const ok = r.audit.length === 0 && r.errors.length === 0;
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${r.shot}  (dark=${String(r.dark)}, --brand=${r.brand})`);
  for (const p of r.audit) console.log(`   ! ${p}`);
  for (const e of r.errors) console.log(`   ! ${e}`);
}
console.log(`\n${String(results.length)} screenshots written to ${OUT}`);
process.exit(failed ? 1 : 0);
