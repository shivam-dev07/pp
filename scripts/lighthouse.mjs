/**
 * P3 acceptance: Lighthouse on the controller join screen under throttled mobile conditions.
 *
 * Runs the built app against a real server, then runs Lighthouse with its built-in "mobile" preset
 * (Moto-class CPU throttle + slow 4G). Fails the build when the PWA or accessibility categories drop
 * below 100 or performance falls under the agreed floor.
 *
 * Usage: node scripts/lighthouse.mjs
 */
import { execFile, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { promisify } from 'node:util';

import { createStack, waitForHttp } from './e2e-stack.mjs';

const run = promisify(execFile);

const SERVER_PORT = 4321;
const WEB_PORT = 4320;
const WEB = `http://localhost:${String(WEB_PORT)}`;
const REPORT = 'artifacts/lighthouse/play-mobile.report.json';

// Lighthouse 12 removed the pwa category, so installability is asserted by scripts/e2e-pwa.mjs
// (manifest, icons, service worker, precache, offline reload). These are the scoring floors.
const THRESHOLDS = { performance: 0.9, accessibility: 1, 'best-practices': 0.95 };

const stack = createStack();

function chromePath() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found; install Chrome or set CHROME_PATH');
  return process.env.CHROME_PATH ?? found;
}

async function main() {
  mkdirSync('artifacts/lighthouse', { recursive: true });
  // Always audit the current source: ite preview serves whatever is in dist, and a stale dist
  // once made a font fix look ineffective.
  execSync('node node_modules/vite/bin/vite.js build', { cwd: 'apps/web', stdio: 'ignore' });
  stack.start({
    args: ['apps/server/dist/index.js'],
    env: {
      PORT: String(SERVER_PORT),
      NODE_ENV: 'production',
      JWT_SECRET: 'lighthouse-secret-0123456789abcdef',
      CORS_ORIGINS: WEB,
      LOG_LEVEL: 'warn',
    },
    label: 'server',
  });
  stack.start({
    args: ['node_modules/vite/bin/vite.js', 'preview', '--port', String(WEB_PORT), '--strictPort'],
    env: { PARTY_API_URL: `http://127.0.0.1:${String(SERVER_PORT)}` },
    cwd: 'apps/web',
    label: 'preview',
  });
  await waitForHttp(WEB);

  console.log('running Lighthouse (throttled mobile)…');
  try {
    await run(
      process.execPath,
      [
        'node_modules/lighthouse/cli/index.js',
        `${WEB}/play`,
        '--output=json',
        '--output=html',
        '--output-path=artifacts/lighthouse/play-mobile',
        '--only-categories=performance,accessibility,best-practices',
        '--chrome-flags=--headless=new --no-sandbox --disable-gpu',
        '--quiet',
      ],
      { env: { ...process.env, CHROME_PATH: chromePath() }, maxBuffer: 64 * 1024 * 1024 },
    );
  } catch (err) {
    console.log(err.stdout?.slice(-2000) ?? '');
    throw err;
  } finally {
    stack.stopAll();
  }

  const report = JSON.parse(readFileSync(REPORT, 'utf8'));
  let failed = 0;
  for (const [category, floor] of Object.entries(THRESHOLDS)) {
    const score = report.categories[category]?.score ?? 0;
    const ok = score >= floor;
    if (!ok) failed++;
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${category}: ${String(Math.round(score * 100))} (floor ${String(floor * 100)})`,
    );
  }

  // Surface the measurements that matter for a phone-on-venue-wifi audience.
  const audit = (id) => report.audits[id]?.displayValue ?? 'n/a';
  console.log('');
  console.log('first contentful paint :', audit('first-contentful-paint'));
  console.log('largest contentful paint:', audit('largest-contentful-paint'));
  console.log('total blocking time     :', audit('total-blocking-time'));
  console.log('cumulative layout shift :', audit('cumulative-layout-shift'));
  console.log('speed index             :', audit('speed-index'));

  const failing = Object.values(report.audits).filter(
    (a) => a.score !== null && a.score < 1 && a.scoreDisplayMode === 'binary',
  );
  for (const a of failing) console.log(`  failed audit: ${a.id} — ${a.title}`);

  console.log(`\nreports: artifacts/lighthouse/play-mobile.{report.json,report.html}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Lighthouse run failed:', err instanceof Error ? err.message : err);
  stack.stopAll();
  process.exit(1);
});
