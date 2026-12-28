/**
 * All five Nightshift table games, through the real UI, in one room.
 *
 * The sequence mirrors what a host actually does:
 *   - host signs in, creates a room, sees the QR; three phones open the URL printed on the QR
 *   - host starts each of the five games from "Add game"
 *   - each guest gets the live Nightshift iframe and plays its legal moves until the game ends
 *   - host sees a result and "End tables" returns everyone to the lobby for the next game
 *
 * Plays are chosen from the guest's own rendered view (button labels, prompts), not from the
 * server state, so a rendering bug that hides the right control fails the test.
 *
 *   BASE=http://127.0.0.1:8080 node scripts/e2e-nightshift-games.mjs
 */
import { readFileSync } from 'node:fs';

import { chromium, devices } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (label, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`);
};

/** Correct answers, read from the same source the server uses (quiet Bell only). */
const serverSource = readFileSync(
  new URL('../apps/server/src/party-tables.js', import.meta.url),
  'utf8',
);
const bankLiteral = /const bank5 = (\[[\s\S]*?\n\]);/.exec(serverSource)?.[1];
if (!bankLiteral) throw new Error('bank5 not found in party-tables.js');
const bank = new Function(`return ${bankLiteral}`)();
const answerFor = new Map(bank.map(([q, a]) => [q, a]));

const browser = await chromium.launch();
const hostCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const host = await hostCtx.newPage();
const hostErrors = [];
host.on('pageerror', (e) => hostErrors.push(e.message.slice(0, 120)));

// ------------------------------------------------------------------ host: sign in + room + QR

await host.goto(`${BASE}/host`, { waitUntil: 'load' });
await sleep(1500);
await host.getByLabel(/host username/i).fill('host');
await host.getByLabel(/^password$/i).fill('party2026');
await host.getByRole('button', { name: /^sign in$/i }).click();
await sleep(2000);
await host.getByRole('button', { name: /^create room$/i }).click();
await host.waitForSelector('[data-testid="room-code"]', { timeout: 20000 });
const roomCode = (await host.locator('[data-testid="room-code"]').innerText()).trim();
console.log(`room: ${roomCode}`);

// The join URL is printed beside the QR and is the value passed to QRCodeSVG - read it from the
// rendered card and use it for the phones, so the test joins by exactly what a scan would open.
const joinUrl = await host.locator('p[title*="/play?code="]').first().getAttribute('title');
check(
  'QR join URL matches the room code',
  joinUrl === `${BASE}/play?code=${roomCode}`,
  joinUrl ?? '',
);
const qrRendered = await host.locator('svg.qr-code').count();
check('QR code is rendered', qrRendered > 0, `${String(qrRendered)} svg`);

// ------------------------------------------------------------------ three phones via the QR URL

const players = [];
for (const name of ['Ravi', 'Sara', 'Dev']) {
  const pc = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await pc.newPage();
  await page.goto(joinUrl, { waitUntil: 'load' });
  await sleep(2500);
  await page
    .getByLabel(/your name|name/i)
    .first()
    .fill(name);
  await page
    .getByRole('button', { name: /^join$/i })
    .first()
    .click({ timeout: 20000 });
  await sleep(1500);
  players.push({ name, page });
}
const joinedText = await players[0].page.locator('body').innerText();
// The room count includes the host, so three guests read as "4 players".
check(
  'three phones joined through the QR URL',
  /Ravi/.test(joinedText) && /4 players/i.test(joinedText),
);

// ------------------------------------------------------------------ helpers

const frameLoc = (page) => page.frameLocator('iframe').first();
const safeCount = async (loc) => {
  try {
    return await loc.count();
  } catch {
    return 0;
  }
};
const frameText = async (page) => {
  try {
    return (await frameLoc(page).locator('body').innerText()).replace(/\s+/g, ' ');
  } catch {
    return '';
  }
};
const hasResult = async (page) => (await safeCount(frameLoc(page).locator('.result'))) > 0;
const allDone = async () => {
  for (const p of players) if (!(await hasResult(p.page))) return false;
  return true;
};
const anyIframe = async () => {
  for (const p of players) if ((await safeCount(p.page.locator('iframe'))) > 0) return true;
  return false;
};
const waitForIframes = async (timeoutMs = 30000) => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await anyIframe()) {
      let all = true;
      for (const p of players) {
        if ((await safeCount(p.page.locator('iframe'))) === 0) all = false;
      }
      if (all) return true;
    }
    await sleep(250);
  }
  return false;
};

const startGame = async (name) => {
  await host
    .getByRole('button', { name: /add game/i })
    .first()
    .click();
  await sleep(700);
  const dlg = host.getByRole('dialog');
  await dlg.getByRole('button', { name: new RegExp(`^${name}$`) }).click();
  await sleep(1200);
  const ok = await waitForIframes();
  if (!ok) console.log(`  (no iframe yet for ${name})`);
  await sleep(800);
  return ok;
};

const endTables = async () => {
  const btn = host.getByRole('button', { name: /^End tables$/i });
  await btn.first().click({ timeout: 15000 });
  await sleep(800);
  // Wait until the guests' iframes go away (the polling loop notices the closed game).
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    let left = 0;
    for (const p of players) left += await safeCount(p.page.locator('iframe'));
    if (left === 0) break;
    await sleep(300);
  }
};

const expect = (label, v) => check(label, v);

// ------------------------------------------------------------------ 1. Quick Bell (g = 0)

let started = await startGame('Quick Bell');
check('Quick Bell: host can start it from the picker', started);
check(
  'Quick Bell: host panel shows the game and End tables',
  /End tables/.test(await host.locator('body').innerText()),
);

// While a table game is live, a stage game must be refused rather than silently started.
{
  await host
    .getByRole('button', { name: /add game/i })
    .first()
    .click();
  await sleep(600);
  await host
    .getByRole('dialog')
    .getByRole('button', { name: /^Trivia Blitz$/ })
    .click();
  await sleep(900);
  const b = (await host.locator('body').innerText()).replace(/\s+/g, ' ');
  check(
    'a stage game is refused while tables are live',
    /End the tables first/i.test(b),
    b.slice(0, 80),
  );
}

{
  let guard = 0;
  while (!(await allDone()) && guard++ < 600) {
    let acted = false;
    // Prefer answering: the buzz holder has answer buttons in .action.
    for (const p of players) {
      if (await hasResult(p.page)) continue;
      const options = frameLoc(p.page).locator('.action button');
      if ((await safeCount(options)) >= 2) {
        const q = (await frameLoc(p.page).locator('h2').innerText()).trim();
        const ans = answerFor.get(q);
        const target = ans
          ? options.filter({
              hasText: new RegExp(`^${ans.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
            })
          : options.first();
        await target
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
    }
    if (!acted) {
      for (const p of players) {
        if (await hasResult(p.page)) continue;
        const buzz = frameLoc(p.page).locator('button.bell');
        if ((await safeCount(buzz)) > 0) {
          await buzz
            .first()
            .click({ timeout: 5000 })
            .catch(() => {});
          acted = true;
          break;
        }
      }
    }
    await sleep(acted ? 450 : 300);
  }
  check('Quick Bell: all guests reached a result', await allDone());
  const t = await frameText(players[0].page);
  check('Quick Bell: result names a winner or draw', /win|Draw/i.test(t), t.slice(-80));
}

await endTables();

// ------------------------------------------------------------------ 2. Punchline Club (g = 1)

started = await startGame('Punchline Club');
check('Punchline Club: host can start it from the picker', started);

{
  let guard = 0;
  while (!(await allDone()) && guard++ < 600) {
    let acted = false;
    for (const p of players) {
      if (await hasResult(p.page)) continue;
      const input = frameLoc(p.page).locator('input.write');
      if ((await safeCount(input)) > 0) {
        await input.fill(`${p.name}'s line ${String(guard)}`).catch(() => {});
        const submit = frameLoc(p.page).getByRole('button', { name: /^Submit line$/ });
        await submit
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
      const votes = frameLoc(p.page).locator('button.paper');
      if ((await safeCount(votes)) > 0) {
        await votes
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
    }
    await sleep(acted ? 500 : 300);
  }
  check('Punchline Club: all guests reached a result', await allDone());
}

await endTables();

// ------------------------------------------------------------------ 3. Blackjack (g = 2)

started = await startGame('Blackjack');
check('Blackjack: host can start it from the picker', started);

{
  let guard = 0;
  while (!(await allDone()) && guard++ < 300) {
    let acted = false;
    for (const p of players) {
      if (await hasResult(p.page)) continue;
      const txt = await frameText(p.page);
      const total = Number(/Your hand · (\d+)/.exec(txt)?.[1] ?? 0);
      const hit = frameLoc(p.page).getByRole('button', { name: /^Hit$/ });
      const stand = frameLoc(p.page).getByRole('button', { name: /^Stand$/ });
      if (total > 0 && total < 17 && (await safeCount(hit)) > 0) {
        await hit
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
      if ((await safeCount(stand)) > 0) {
        await stand
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
    }
    await sleep(acted ? 450 : 300);
  }
  check('Blackjack: all guests reached a result', await allDone());
}

await endTables();

// ------------------------------------------------------------------ 4. Four in a Row (g = 3)

started = await startGame('Four in a Row');
check('Four in a Row: host can start it from the picker', started);

{
  let guard = 0;
  while (!(await allDone()) && guard++ < 400) {
    let acted = false;
    for (const p of players) {
      if (await hasResult(p.page)) continue;
      const cols = frameLoc(p.page).locator('button.column:not([disabled])');
      const n = await safeCount(cols);
      if (n > 0) {
        const idx = Math.floor(Math.random() * n);
        await cols
          .nth(idx)
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
    }
    await sleep(acted ? 400 : 250);
  }
  check('Four in a Row: all guests reached a result', await allDone());
  const hostText = (await host.locator('body').innerText()).replace(/\s+/g, ' ');
  check('Four in a Row: the bot seat is shown for the odd guest', /Robot/.test(hostText));
}

await endTables();

// ------------------------------------------------------------------ 5. Crazy Eights (g = 4)

started = await startGame('Crazy Eights');
check('Crazy Eights: host can start it from the picker', started);

{
  let guard = 0;
  while (!(await allDone()) && guard++ < 800) {
    let acted = false;
    for (const p of players) {
      if (await hasResult(p.page)) continue;
      const fl = frameLoc(p.page);
      const suits = fl.locator('button.primary').filter({ hasText: /^[♠♥♦♣]$/ });
      const legal = fl.locator('button.legal');
      const draw = fl.locator('button.primary').filter({ hasText: /pass/i });
      if ((await safeCount(suits)) > 0) {
        await suits
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
      if ((await safeCount(legal)) > 0) {
        await legal
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
      if ((await safeCount(draw)) > 0) {
        await draw
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
        acted = true;
        break;
      }
    }
    await sleep(acted ? 400 : 250);
  }
  check('Crazy Eights: all guests reached a result', await allDone());
}

await endTables();

// ------------------------------------------------------------------ wrap up

check('host page had no runtime errors', hostErrors.length === 0, hostErrors.join(' | '));
const addAgain = await host
  .getByRole('button', { name: /add game/i })
  .first()
  .isVisible();
check('after five games the room is back in the lobby', addAgain);

// And the room is usable for a normal stage game again (the 409 TABLES_ACTIVE guard must clear).
{
  await host
    .getByRole('button', { name: /add game/i })
    .first()
    .click();
  await sleep(600);
  await host
    .getByRole('dialog')
    .getByRole('button', { name: /^Trivia Blitz$/ })
    .click();
  await sleep(2500);
  const b = (await host.locator('body').innerText()).replace(/\s+/g, ' ');
  check(
    'a stage game starts after tables are closed',
    /Get ready to play|Start the game/i.test(b),
    b.slice(0, 80),
  );
}

const passed = results.filter(Boolean).length;
console.log(`\n${String(passed)}/${String(results.length)} checks passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
