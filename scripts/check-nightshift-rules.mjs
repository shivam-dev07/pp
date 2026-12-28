/**
 * Deterministic rules checks for the five Nightshift table games.
 *
 * These drive the exported createNight/move/view directly with hand-set table states, so they reach
 * paths a random playthrough rarely hits: natural blackjack and dealer draws, a wildcard eight, a
 * forced draw, the blocked-end rule, and a four-in-a-row win in all three directions.
 *
 * Run from the repo root: node scripts/check-nightshift-rules.mjs
 */
import { createNight, move, view } from '../apps/server/src/party-tables.js';

const users = [0, 1, 2].map((i) => ({ id: 'u' + i, name: 'U' + i }));
let fails = 0;
const ok = (label, cond, extra = '') => {
  if (!cond) {
    fails++;
    console.log('FAIL', label, extra);
  } else console.log('ok  ', label);
};

const pick = (v, re) => v.choices.findIndex((c) => re.test(c));
const act = (t, p, re, value) => {
  const v = view(t, p);
  const i = typeof re === 'number' ? re : pick(v, re);
  if (i < 0) throw Error('no choice ' + re + ' in ' + JSON.stringify(v.choices));
  return { v, i, ok: move(t, p, i, value, v.rev) };
};

// ---------------------------------------------------------------- blackjack scenarios
{
  const t = createNight(2, users.slice(0, 2)).tables[0];
  const [a, b] = t.ps;
  // a: blackjack (A + K), dealer gives 20 (K + Q). b: 18.
  a.hand = [0, 12]; // A♠ K♠ = 21 natural
  b.hand = [5, 6]; // 6♣ 7♣ = 13... use actual: 5→6? let's just give 10+8=18
  b.hand = [8, 6]; // 9♣ + 7♣ = 16 → then hit? keep 16
  t.dealer = [12, 11]; // K♠, Q♠ = 20
  t.deck = [7, 8, 9, 10];
  console.log('a total', view(t, a).data.total, 'b total', view(t, b).data.total);
  act(t, a, /^Stand$/);
  ok('natural blackjack: a still waiting', !t.done);
  act(t, b, /^Stand$/);
  ok('blackjack transaction finishes', Boolean(t.done));
  ok('natural pays 3', a.score === 3, String(a.score) + ' ' + a.outcome);
  ok('16 vs 20 loses', b.score === 0, String(b.score) + ' ' + b.outcome);
  ok(
    'outcome labels',
    a.outcome === 'Blackjack!' && b.outcome === 'Dealer wins',
    a.outcome + '/' + b.outcome,
  );
}

{
  const t = createNight(2, users.slice(0, 2)).tables[0];
  const [a, b] = t.ps;
  a.hand = [12, 8]; // K + 9 = 19
  b.hand = [3, 4]; // 4 + 5 = 9
  t.dealer = [12, 6]; // 20? K=10, 6→7 → 17 exactly → dealer stands on 17.
  t.deck = [4, 5, 6, 7];
  act(t, a, /^Stand$/);
  // b hits: 9 + 4 = 13 -> hit again: +5=18 -> stand by choice
  act(t, b, /^Hit$/);
  ok('hit adds a card', view(t, b).data.total === 17, String(view(t, b).data.total));
  act(t, b, /^Stand$/);
  ok(
    'dealer 17 stands: 19 wins, 17 pushes',
    a.score === 2 && b.score === 1,
    `${a.score}/${b.score} ${t.done}`,
  );
  ok('dealer total', view(t, a).data.dealerValue === 17, String(view(t, a).data.dealerValue));
}

{
  // dealer natural beats 21 (not natural) → push? rule code: bj false, natural true → 0
  const t = createNight(2, users.slice(0, 2)).tables[0];
  const [a, b] = t.ps;
  a.hand = [7, 6, 5]; // 8+7+6=21 non-natural (3 cards)
  a.hand = [10, 9, 1]; // J♠ Q♠ 2♠ = 22? We'll set 21: 10+10+1 = 21
  a.hand = [10, 9, 1]; // 10→J (10), 9→10, 1→2: 10+10+2=22. Let's compute: index 9 = T → 10; 1 → 2. so 10+10+2=22.
  a.hand = [10, 8, 2]; // J, 9, 3 → 10+9+3=22.
  // pick cards precisely: value(c)=c%13+1 capped 10.
  // 21 with 3 cards: 10 + 10 + 1 → cards index 9 (T=10), 10 (J→10), 0 (A→1) = 21.
  a.hand = [9, 10, 0];
  t.dealer = [0, 12]; // A + K = natural 21
  t.deck = [1, 2, 3, 4];
  act(t, a, /^Stand$/);
  act(t, b, /^Stand$/);
  ok(
    'natural dealer beats 21 → 0',
    a.score === 0 && view(t, a).data.outcome === 'Dealer wins',
    `${a.score} ${a.outcome}`,
  );
}

{
  // player busts
  const t = createNight(2, users.slice(0, 2)).tables[0];
  const [a, b] = t.ps;
  a.hand = [10, 9]; // J + T = 20
  t.deck = [9, 9, 9, 9]; // next is T → 30 → bust
  b.hand = [1, 1, 1, 1, 1]; // not used
  const r = act(t, a, /^Hit$/);
  ok(
    'bust: after hit turns skip to no choices',
    view(t, a).data.total > 21 && view(t, a).choices.length === 0,
    JSON.stringify(view(t, a).choices),
  );
  ok('bust: done once all stand', !t.done);
  act(t, b, /^Stand$/);
  ok('bust completed', t.done && a.outcome === 'Bust' && a.score === 0, `${a.outcome} ${a.score}`);
}

// ---------------------------------------------------------------- crazy eights scenarios
{
  const t = createNight(4, users).tables[0];
  const [a, b, c] = t.ps;
  // top = 5♠ → suit 0 (spades)
  t.top = 4; // 5♠
  t.suit = 0;
  t.deck = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  a.hand = [20, 30, 40]; // 8♥ (20 → 20%13=7 → 8), ...
  const v = view(t, a);
  ok(
    '8 produces four suit choices',
    v.choices.filter((x) => x.includes('→')).length === 4,
    JSON.stringify(v.choices),
  );
  const i = v.choices.findIndex((x) => x.endsWith('♦'));
  ok('wildcard suit choice exists', i >= 0);
  move(t, a, i, '', v.rev);
  ok('wild played and suit changed to ♦', t.suit === 2 && t.top === 20, `${t.suit} ${t.top}`);
  ok('turn moved on', t.turn === 1, String(t.turn));
  const bv = view(t, b);
  console.log('   b choices after wild:', bv.choices);
}

{
  const t = createNight(4, users).tables[0];
  const [a, b, c] = t.ps;
  t.top = 4; // 5♠
  t.suit = 0;
  a.hand = [15, 16, 18];
  t.deck = [20, 21, 22, 23, 24, 25, 26, 27, 28, 29];
  view(t, a);
  const v = view(t, a);
  ok(
    'no match → draw option',
    v.choices.length === 1 && /Draw|Pass/.test(v.choices[0]),
    JSON.stringify(v.choices),
  );
  const before = a.hand.length;
  move(t, a, 0, '', v.rev);
  ok(
    'drew exactly one card and passed',
    a.hand.length === before + 1 && t.turn === 1,
    `${a.hand.length} ${t.turn}`,
  );
  // force all pass with deck+ pile empty: every player has a non-matching hand
}

{
  const t = createNight(4, users.slice(0, 2)).tables[0];
  const [a, b] = t.ps;
  a.hand = [15]; // 3♥ no match
  b.hand = [16]; // 4♥
  t.top = 4; // 5♠
  t.suit = 0;
  t.deck = [];
  t.pile = [];
  const av = view(t, a);
  ok('deck and pile empty → pass option', av.choices[0] === 'Pass', JSON.stringify(av.choices));
  move(t, a, 0, '', av.rev);
  const bv = view(t, b);
  move(t, b, 0, '', bv.rev);
  ok('all passed → blocked game ends', t.done && /Blocked/.test(t.done), t.done);
  ok('blocked scores shortest hand', a.score === -1 && b.score === -1, `${a.score} ${b.score}`);
}

// ---------------------------------------------------------------- four in a row: horizontal / diagonal
for (const [label, setup, col] of [
  [
    'horizontal',
    [
      [5, 0, 0],
      [5, 1, 0],
      [5, 2, 0],
    ],
    3,
  ],
  [
    'diagonal ↗',
    [
      [5, 0, 0],
      [4, 1, 0],
      [3, 2, 0],
      [5, 3, 1],
      [4, 3, 1],
      [3, 3, 1],
    ],
    3,
  ],
  [
    'diagonal ↖',
    [
      [5, 3, 0],
      [4, 2, 0],
      [3, 1, 0],
      [5, 0, 1],
      [4, 0, 1],
      [3, 0, 1],
    ],
    0,
  ],
]) {
  const t = createNight(3, users).tables[0];
  const [a, b] = t.ps;
  t.grid = Array(42).fill(-1);
  for (const [r, c, who] of setup) t.grid[r * 7 + c] = who;
  t.turn = 0;
  const v = view(t, a);
  const i = v.choices.indexOf(String(col + 1));
  if (i < 0) {
    ok(`four: ${label} choice exists`, false, JSON.stringify(v.choices));
    continue;
  }
  move(t, a, i, '', v.rev);
  ok(
    `four: ${label} win detected`,
    t.done && t.win.length >= 4,
    `${t.done} win=${JSON.stringify(t.win)}`,
  );
}
console.log(fails ? `\n${fails} FAILURES` : '\nALL SCENARIOS PASS');
process.exit(fails ? 1 : 0);
