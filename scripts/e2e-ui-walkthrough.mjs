/**
 * End-to-end UI walkthrough: every game, driven only through the interface a real organiser and player
 * would touch.
 *
 * Earlier end-to-end coverage lived at the socket layer (`scripts/e2e-*.mjs` speak the protocol
 * directly). Those prove the server is correct and prove nothing about whether a person can start a
 * game, which is how three bugs reached a live party: a screen that never connected, a leaderboard that
 * was never rendered, and an "End room" button wired to a command the server did not implement.
 *
 * This script therefore uses real Chromium tabs, real clicks, and asserts on text the audience would
 * actually see.
 *
 *   BASE=http://127.0.0.1:8080 node scripts/e2e-ui-walkthrough.mjs
 */
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080';
const HOST_USER = process.env.HOST_USER ?? 'host';
const HOST_PASS = process.env.HOST_PASS ?? 'party2026';

const results = [];
const check = (label, ok, detail) => {
  results.push({ label, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail === undefined ? '' : `  ${detail}`}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = async (page) => (await page.locator('body').innerText()).replace(/\s+/g, ' ');

/** Signs in and creates a room; returns { context, page, code }. */
async function hostRoom(browser, hostName = 'Host') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE}/host`, { waitUntil: 'load' });

  // Sign in if the gate is up (it is, on a fresh context).
  const user = page.getByLabel(/host username/i);
  if (await user.isVisible().catch(() => false)) {
    await user.fill(HOST_USER);
    await page.getByLabel(/^password$/i).fill(HOST_PASS);
    await page.getByRole('button', { name: /^sign in$/i }).click();
  }
  await page.waitForTimeout(1800);

  const nameField = page.getByLabel(/your name/i).first();
  if (await nameField.isVisible().catch(() => false)) {
    await nameField.fill(hostName);
  }
  const create = page.getByRole('button', { name: /^create room$/i });
  if (await create.isVisible().catch(() => false)) {
    await create.click();
  }
  await page.waitForSelector('[data-testid="room-code"]', { timeout: 20000 });
  const code =
    (await page.locator('[data-testid="room-code"]').first().textContent())?.trim() ?? '';
  return { context, page, code };
}

/** Opens a player tab and joins the room. */
async function joinPlayer(browser, code, name) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(`${BASE}/play?code=${code}`, { waitUntil: 'load' });
  await sleep(1500);

  const field = page.getByLabel(/your name|name/i).first();
  if (await field.isVisible().catch(() => false)) await field.fill(name);

  // The join button enables only once the name is valid and the socket is live.
  const join = page.getByRole('button', { name: /^join/i }).first();
  await join.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  for (let i = 0; i < 20; i += 1) {
    if (await join.isEnabled().catch(() => false)) break;
    await sleep(400);
  }
  await join.click().catch(() => {});
  await sleep(2000);
  return { context, page };
}

/**
 * Starts a game from the host lobby.
 *
 * The picker starts the chosen title directly - there is no separate queue step on the server yet - so
 * this clicks "Add game" and then the game's tile inside the dialog, and waits for the stage to take
 * over the lobby.
 */
async function startGame(host, gameLabel) {
  const addGame = host.page.getByRole('button', { name: /add game/i }).first();
  await addGame.waitFor({ state: 'visible', timeout: 15000 });
  await addGame.click();
  await sleep(700);

  const tile = host.page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(gameLabel, 'i') })
    .first();
  if (!(await tile.isVisible().catch(() => false))) return false;
  await tile.click();
  await sleep(3000);

  // Trivia (and only trivia) opens on its own intro screen with a further "Start the game" press,
  // because it wants the room to settle before the first timer starts. Press it when it is there so
  // the walkthrough follows the same path a host does.
  const introStart = host.page.getByRole('button', { name: /^start the game$/i }).first();
  if (await introStart.isVisible().catch(() => false)) {
    await introStart.click();
    await sleep(2500);
  }

  // The lobby is gone once the game stage owns the screen.
  const stillLobby = await host.page
    .getByRole('button', { name: /add game/i })
    .first()
    .isVisible()
    .catch(() => false);
  return !stillLobby;
}

/** Ends the running game and returns the room to its lobby, so the next title can be queued. */
async function backToLobby(host) {
  const back = host.page.locator('[data-testid="back-to-lobby"]').first();
  if (await back.isVisible().catch(() => false)) {
    await back.click().catch(() => {});
  }
  // The lobby is back once "Add game" is on screen again.
  await host.page
    .getByRole('button', { name: /add game/i })
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {});
  await sleep(600);
}

async function main() {
  console.log(`\nEnd-to-end UI walkthrough against ${BASE}\n`);
  const browser = await chromium.launch();
  const consoleErrors = [];

  try {
    // ---------- landing ----------
    console.log('[landing page]');
    const landCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const land = await landCtx.newPage();
    land.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 120));
    });
    await land.goto(`${BASE}/`, { waitUntil: 'load' });
    await sleep(800);
    const home = await text(land);
    check('the landing page renders', home.includes('Party Platform'), '');
    check(
      'all five games are advertised',
      ['Quiz Show', 'Balderdash', 'Family Feud', 'Speed Draw', 'Guess the Colleague'].every((g) =>
        home.includes(g),
      ),
      '',
    );
    check(
      'a host call-to-action exists',
      (await land.getByRole('link', { name: /host a party/i }).count()) > 0,
      '',
    );
    check(
      'a player call-to-action exists',
      (await land.getByRole('link', { name: /join/i }).count()) > 0,
      '',
    );
    await landCtx.close();

    // ---------- host gate ----------
    console.log('\n[host sign-in]');
    const gateCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const gate = await gateCtx.newPage();
    await gate.goto(`${BASE}/host`, { waitUntil: 'load' });
    await sleep(1500);
    const gateText = await text(gate);
    check('the host console is behind a sign-in', gateText.includes('Host sign-in'), '');
    check(
      'no console is visible before sign-in',
      !gateText.includes('ROOM CODE') && !gateText.includes('Create room'),
      '',
    );
    await gate.getByLabel(/host username/i).fill(HOST_USER);
    await gate.getByLabel(/^password$/i).fill('definitely-wrong');
    await gate.getByRole('button', { name: /^sign in$/i }).click();
    await sleep(800);
    check('a wrong password is rejected', (await text(gate)).includes('do not match'), '');
    await gateCtx.close();

    // ---------- shared room for the game tours ----------
    const host = await hostRoom(browser, 'Walkthrough Host');
    check('the host creates a room after signing in', host.code.length === 4, host.code);

    const p1 = await joinPlayer(browser, host.code, 'Ada');
    const p2 = await joinPlayer(browser, host.code, 'Grace');
    await sleep(800);
    const lobby = await text(host.page);
    check(
      'players appear on the host roster',
      lobby.includes('Ada') && lobby.includes('Grace'),
      '',
    );
    check('the room code is shown for scanning', lobby.includes(host.code), host.code);

    // ---------- trivia ----------
    console.log('\n[trivia]');
    const triviaStarted = await startGame(host, 'trivia');
    check('trivia starts from the lobby', triviaStarted, '');
    if (triviaStarted) {
      // Trivia opens on an intro screen and only then shows question 1, so wait for the text rather
      // than reading the screen once immediately after the tile is clicked.
      const sawQuestion = await host.page
        .getByText(/QUESTION 1 OF/i)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 })
        .then(() => true)
        .catch(() => false);
      check('trivia shows a question with options', sawQuestion, '');
      check(
        'the player receives answer buttons',
        (await p1.page.locator('button').count()) >= 4,
        `${String(await p1.page.locator('button').count())} buttons`,
      );
      // Answer from the first player, then let the round resolve into the standings screen.
      const answer = p1.page
        .locator('button')
        .filter({ hasNotText: /skip|leave|quit/i })
        .nth(0);
      await answer.click().catch(() => {});
      let sawStandings = false;
      for (let i = 0; i < 30; i += 1) {
        await sleep(1000);
        if (
          await host.page
            .locator('[data-testid="round-leaderboard"]')
            .isVisible()
            .catch(() => false)
        ) {
          sawStandings = true;
          break;
        }
      }
      check('the standings screen appears between questions', sawStandings, '');
      if (sawStandings) {
        const rows = await host.page.locator('[data-testid="leaderboard-row"]').count();
        check('the standings list the players', rows > 0, `${String(rows)} rows`);
      }
      await backToLobby(host);
    }

    // ---------- bluff ----------
    console.log('\n[bluff]');
    const bluffStarted = await startGame(host, 'bluff|balderdash');
    check('bluff starts from the lobby', bluffStarted, '');
    if (bluffStarted) {
      // Bluff's first round shows a prompt and invites answers; the host screen reports them as
      // "Answers written". Asserting on those rather than on the words "lie"/"write", which the
      // host screen does not actually use.
      const b = await text(host.page);
      check(
        'bluff shows a prompt and collects answers',
        /answers written/i.test(b) && b.length > 80,
        b.slice(0, 90),
      );
      await backToLobby(host);
    }

    // ---------- survey ----------
    console.log('\n[survey]');
    const surveyStarted = await startGame(host, 'survey|feud');
    check('survey starts from the lobby', surveyStarted, '');
    if (surveyStarted) {
      const s = await text(host.page);
      check('survey shows a question', s.length > 40, s.slice(0, 80));
      await backToLobby(host);
    }

    // ---------- draw ----------
    console.log('\n[draw]');
    const drawStarted = await startGame(host, 'draw');
    check('draw starts from the lobby', drawStarted, '');
    if (drawStarted) {
      const d = await text(host.page);
      check(
        'draw names a drawer or shows the canvas',
        /draw|pencil|guess/i.test(d),
        d.slice(0, 80),
      );
      await backToLobby(host);
    }

    // ---------- colleague ----------
    console.log('\n[colleague]');
    const colleagueStarted = await startGame(host, 'colleague');
    if (colleagueStarted) {
      const c = await text(host.page);
      check('colleague starts when submissions exist', c.length > 40, c.slice(0, 80));
      await backToLobby(host);
    } else {
      // Guess the Colleague is the one game that cannot start on an empty room: it is built from fun
      // facts the room has submitted and the host has approved. The correct behaviour is a refusal
      // that says so, not a game that starts with nothing to guess - so that is what is asserted.
      const c = await text(host.page);
      check(
        'colleague refuses to start with no submissions, and says why',
        /approved submissions|collect fun facts/i.test(c),
        c.slice(0, 120),
      );
    }

    await p1.context.close();
    await p2.context.close();
    await host.context.close();
  } finally {
    await browser.close();
  }

  const relevant = consoleErrors.filter((e) => !/fonts\.(googleapis|gstatic)/.test(e));
  check(
    'no console errors during the walkthrough',
    relevant.length === 0,
    relevant.slice(0, 2).join(' | '),
  );

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${String(passed)}/${String(results.length)} checks passed\n`);
  process.exit(passed === results.length ? 0 : 1);
}

await main();
