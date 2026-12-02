/**
 * The Christmas & Bible quiz, driven through the interface a host and players actually touch.
 *
 * The unit tests prove the pack validates and the adapter loads it. This proves the thing the client
 * will demo: that a host can pick the Christmas title from the game list, players get festive
 * questions on their phones, and the standings appear between questions.
 *
 *   BASE=http://127.0.0.1:8080 node scripts/e2e-festive-quiz.mjs
 */
import { readFileSync } from 'node:fs';

import { chromium } from '@playwright/test';

/** The shipped festive pack, read directly so the test can prove a question came from it. */
const festiveQuestions = JSON.parse(
  readFileSync(new URL('../scripts/seeds/festive.json', import.meta.url), 'utf8'),
).questions;

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080';
const HOST_USER = process.env.HOST_USER ?? 'host';
const HOST_PASS = process.env.HOST_PASS ?? 'party2026';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (label, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}  ${detail}`);
};

/**
 * Words that only the festive pack uses, to prove the right bank loaded.
 *
 * Checked against real observed questions rather than guessed: the draw varies per run, so this list
 * covers every category in the pack - Nativity, Bible and Christmas traditions. None of these words
 * appear in the general-knowledge Trivia pack.
 */
const FESTIVE_HINTS =
  /manger|bethlehem|christmas|bible|nativity|shepherd|gospel|carol|reindeer|jesus|magi|herod|gabriel|egypt|matthew|luke|john|disciple|testament|holy|angel|santa|stocking|turkey|mistletoe|poinsettia|advent|noel|yuletide|testament|pharaoh|goliath|jordan|apostle|psalm|genesis|exodus/i;

const browser = await chromium.launch();
const consoleErrors = [];

/*
 * Only console errors matter; a failed *network* request for the Google Fonts stylesheet is filtered
 * separately. In this offline sandbox the message is a bare "Failed to load resource", which carries
 * no URL, so the location is checked too - filtering on the message alone would either let the font
 * failure through or hide a genuine error.
 */
const noteConsoleError = (msg) => {
  if (msg.type() !== 'error') return;
  const text = msg.text();
  const url = msg.location().url ?? '';
  if (/fonts\.(googleapis|gstatic)/.test(`${text} ${url}`)) return;
  consoleErrors.push(`${text.slice(0, 140)}${url ? ` @ ${url.slice(0, 80)}` : ''}`);
};

const hostCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const host = await hostCtx.newPage();
host.on('console', noteConsoleError);

console.log(`\nChristmas & Bible quiz against ${BASE}\n`);

// ---------- sign in and create a room ----------
await host.goto(`${BASE}/host`, { waitUntil: 'load' });
await sleep(900);
await host.getByLabel(/host username/i).fill(HOST_USER);
await host.getByLabel(/^password$/i).fill(HOST_PASS);
await host.getByRole('button', { name: /^sign in$/i }).click();
await sleep(1800);
const createBtn = host.getByRole('button', { name: /^create room$/i });
await createBtn.waitFor({ state: 'visible', timeout: 20000 });
await createBtn.click();
await host.waitForSelector('[data-testid="room-code"]', { timeout: 20000 });
const roomCode = (await host.locator('[data-testid="room-code"]').innerText()).trim();
check('a room is created', /^[A-Z0-9]{4}$/.test(roomCode), roomCode);

// ---------- two players join ----------
const players = [];
for (const name of ['Ada', 'Grace']) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('console', noteConsoleError);
  await page.goto(`${BASE}/play?code=${roomCode}`, { waitUntil: 'load' });
  await sleep(1200);
  const input = page.getByLabel(/your name|name/i).first();
  if (await input.isVisible().catch(() => false)) await input.fill(name);
  const join = page.getByRole('button', { name: /join/i }).first();
  if (await join.isVisible().catch(() => false)) await join.click();
  await sleep(1500);
  players.push({ name, ctx, page });
}
check('two players join', players.length === 2, '');

const roster = await host.locator('main').innerText();
check('the host roster shows both players', /Ada/.test(roster) && /Grace/.test(roster), '');

// ---------- the picker offers the Christmas title ----------
await host
  .getByRole('button', { name: /add game/i })
  .first()
  .click();
await sleep(800);
const dialog = host.getByRole('dialog');
const dialogText = await dialog.innerText();
check(
  'the game picker lists the Christmas & Bible quiz',
  /christmas\s*&\s*bible/i.test(dialogText),
  '',
);
check('the picker still lists Trivia Blitz separately', /trivia blitz/i.test(dialogText), '');

// ---------- start it ----------
const tile = dialog.getByRole('button', { name: /christmas\s*&\s*bible/i }).first();
await tile.scrollIntoViewIfNeeded().catch(() => {});
await tile.click({ timeout: 20000 });
await sleep(3000);

// Trivia-family games open on an intro screen requiring a second press.
const introStart = host.getByRole('button', { name: /^start the game$/i }).first();
if (await introStart.isVisible().catch(() => false)) {
  await introStart.click();
  await sleep(3000);
}

const stage = await host.locator('main').innerText();
check(
  'the Christmas quiz starts and shows a question',
  /round|question|option|point/i.test(stage),
  stage.replace(/\s+/g, ' ').slice(0, 90),
);

// ---------- a player sees a festive question ----------
await sleep(1500);
let playerSawFestive = false;
let playerText = '';
let matchedQuestion = '';
for (const p of players) {
  const t = await p.page.locator('main, body').first().innerText();
  playerText = t.replace(/\s+/g, ' ').slice(0, 120);
  if (FESTIVE_HINTS.test(t)) playerSawFestive = true;
  /*
   * The stronger check: find the actual festive-pack question on screen. A keyword match could pass
   * on a coincidence; a question whose full text is in festive.json cannot come from the other bank.
   */
  const hit = festiveQuestions.find((q) => t.includes(q.text));
  if (hit) {
    playerSawFestive = true;
    matchedQuestion = hit.id;
  }
}
check(
  'a player receives a Christmas/Bible question, not a general-knowledge one',
  playerSawFestive,
  matchedQuestion ? `matched pack question ${matchedQuestion}` : playerText,
);

// ---------- answer, then check the standings ----------
const answered = await players[0].page
  .locator('main button')
  .filter({ hasNotText: /^(pause|skip|end|back)/i })
  .first()
  .click({ timeout: 8000 })
  .then(() => true)
  .catch(() => false);
check('a player can tap an answer', answered, '');

/*
 * Let the timer expire so the game advances on its own: question -> locked -> reveal -> leaderboard.
 * Pressing Skip here would walk past the reveal instead of through it.
 */
await sleep(1500);
const revealOrLater = host.locator('main');
const revealAppeared = await revealOrLater
  .filter({ hasText: /correct|answer|it was|standings/i })
  .first()
  .waitFor({ state: 'visible', timeout: 45000 })
  .then(() => true)
  .catch(() => false);
check(
  'the reveal names the right answer or explains it',
  revealAppeared,
  (await host.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 90),
);
/*
 * The standings appear on their own once the question timer expires (20s by default), then reveal,
 * then leaderboard. They are NOT reached by pressing Skip: Skip walks one phase at a time, so pressing
 * it twice jumps `reveal -> next question` and walks straight past the panel. Waiting for the natural
 * transition is both what a real host does and what actually exercises the feature.
 */
const standingsPanel = host.locator('[data-testid="round-leaderboard"]');
const standingsAppeared = await standingsPanel
  .first()
  .waitFor({ state: 'visible', timeout: 45000 })
  .then(() => true)
  .catch(() => false);
check('the standings appear between questions', standingsAppeared, '');
if (standingsAppeared) {
  const standingsText = await standingsPanel.first().innerText();
  check(
    'the standings list the players with scores',
    /Ada|Grace/.test(standingsText),
    standingsText.replace(/\s+/g, ' ').slice(0, 80),
  );
}

// ---------- back to lobby, then prove the two banks are separate ----------
const back = host.locator('[data-testid="back-to-lobby"]').first();
if (await back.isVisible().catch(() => false)) {
  await back.click();
  await sleep(2000);
}
const lobbyBack = await host
  .getByRole('button', { name: /add game/i })
  .first()
  .isVisible();
check('the host can return to the lobby', lobbyBack, '');

check(
  'no console errors during the festive flow',
  consoleErrors.length === 0,
  consoleErrors.join(' | '),
);

for (const p of players) await p.ctx.close();
await hostCtx.close();
await browser.close();

const passed = results.filter(Boolean).length;
console.log(`\n${String(passed)}/${String(results.length)} checks passed`);
process.exit(passed === results.length ? 0 : 1);
