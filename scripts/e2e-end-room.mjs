/**
 * End room, the full set of cases, asserted rather than eyeballed.
 *
 *   1. end from the lobby            -> host returns to the create screen
 *   2. end while a game is running   -> host returns to the create screen
 *   3. create a new room afterwards  -> works, and does not inherit the old room's code or scores
 *   4. a player in the room          -> shows the ended state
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
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const host = await ctx.newPage();
const errors = [];
host.on('pageerror', (e) => errors.push(e.message.slice(0, 120)));

const hostState = () =>
  host.evaluate(() => ({
    create: [...document.querySelectorAll('button')].some((b) =>
      /create room/i.test(b.textContent.trim()),
    ),
    body: document.body.innerText.replace(/\s+/g, ' ').slice(0, 200),
    code: document.querySelector('[data-testid="room-code"]')?.textContent?.trim() ?? null,
  }));

const signInAndCreate = async () => {
  await host.getByRole('button', { name: /^create room$/i }).click();
  await host.waitForSelector('[data-testid="room-code"]', { timeout: 20000 });
  return (await host.locator('[data-testid="room-code"]').innerText()).trim();
};

const endRoom = async () => {
  await host
    .getByRole('button', { name: /^end room$/i })
    .first()
    .click();
  await sleep(600);
  await host
    .getByRole('dialog')
    .getByRole('button', { name: /^end room$/i })
    .click();
  await sleep(2500);
};

await host.goto(`${BASE}/host`, { waitUntil: 'load' });
await sleep(1200);
await host.getByLabel(/host username/i).fill('host');
await host.getByLabel(/^password$/i).fill('party2026');
await host.getByRole('button', { name: /^sign in$/i }).click();
await sleep(2000);

console.log('\n1. end from the lobby');
const code1 = await signInAndCreate();
const pctx = await browser.newContext({ ...devices['Pixel 7'] });
const player = await pctx.newPage();
await player.goto(`${BASE}/play?code=${code1}`, { waitUntil: 'load' });
await sleep(2500);
await player
  .getByLabel(/your name|name/i)
  .first()
  .fill('Ravi');
await player
  .getByRole('button', { name: /^join$/i })
  .first()
  .click({ timeout: 20000 })
  .catch(() => {});
await sleep(1500);
await endRoom();
const s1 = await hostState();
check('host returns to the create screen', s1.create, '');
check('the old room code is gone', s1.code === null, s1.code ?? '');

const playerText = await player.evaluate(() =>
  document.body.innerText.replace(/\s+/g, ' ').slice(0, 120),
);
check(
  'the player sees the room is closed',
  // The copy reads "The party's over" - assert the meaning rather than one specific word.
  /party's over|closed this room|ended/i.test(playerText),
  playerText.slice(0, 70),
);

console.log('\n2. end while a game is running');
const code2 = await signInAndCreate();
const p2 = await pctx.newPage();
await p2.goto(`${BASE}/play?code=${code2}`, { waitUntil: 'load' });
await sleep(2500);
await p2
  .getByLabel(/your name|name/i)
  .first()
  .fill('Sara')
  .catch(() => {});
await p2
  .getByRole('button', { name: /^join$/i })
  .first()
  .click({ timeout: 20000 })
  .catch(() => {});
await sleep(1500);
await host
  .getByRole('button', { name: /add game/i })
  .first()
  .click();
await sleep(800);
await host
  .getByRole('dialog')
  .getByRole('button', { name: /christmas/i })
  .first()
  .click({ timeout: 20000 });
await sleep(3000);
const intro = host.getByRole('button', { name: /^start the game$/i }).first();
if (await intro.isVisible().catch(() => false)) await intro.click();
await sleep(2500);
const inGame = await hostState();
check('a game is actually running before ending', /question/i.test(inGame.body), '');
await endRoom();
const s2 = await hostState();
check('host returns to the create screen mid-game', s2.create, '');

console.log('\n3. create a new room after ending');
const code3 = await signInAndCreate();
check('a new room is created', /^[A-Z0-9]{4}$/.test(code3), code3);
check('it is a different code from the ended room', code3 !== code2, `${code2} -> ${code3}`);
const s3 = await hostState();
check('the new room is empty, with no inherited players', !/Ravi|Sara/.test(s3.body), '');
check('the new room is not showing a game', !/question/i.test(s3.body), '');

console.log(`\npage errors: ${errors.length ? errors.join(' | ') : 'none'}`);

const passed = results.filter(Boolean).length;
console.log(`\n${String(passed)}/${String(results.length)} checks passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
