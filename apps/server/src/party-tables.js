import { arcade, choose, makeArcade, project, tickArcade } from './arcade.mjs';

// Tables share a room but never expose a second player's private hand.
const range = (n) => Array.from({ length: n }, (_, i) => i);
const random = (n) => Math.floor(Math.random() * n);
function shuffle(a) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}
const faces = 'A23456789TJQK';
const card = (c) => faces[c % 13] + '♠♥♦♣'[Math.floor(c / 13)];
function total(hand) {
  let n = hand.reduce((v, c) => v + Math.min((c % 13) + 1, 10), 0);
  return n <= 11 && hand.some((c) => c % 13 === 0) ? n + 10 : n;
}
function table(g, users) {
  const n = users.length,
    deck = shuffle(range(52));
  const ps = users.map((u, i) => ({ ...u, i, score: 0, hand: [] }));
  const t = { g, ps, n, deck, turn: 0, step: 0, rev: 0, log: [], grid: Array(42).fill(-1) };
  if (g === 2 || g === 4) for (const p of ps) p.hand = deck.splice(0, g === 2 ? 2 : 5);
  if (g === 2) t.dealer = deck.splice(0, 2);
  if (g === 4) {
    t.top = deck.pop();
    t.suit = Math.floor(t.top / 13);
  }
  setup5(t);
  return t;
}
const titles5 = ['Quick Bell', 'Punchline Club', 'Blackjack', 'Four in a Row', 'Crazy Eights'];
const rules5 = [
  'Buzz first, then choose an answer. A miss opens the question to rivals. Five questions, 100 points each.',
  'Write a line, then vote anonymously for a rival. Each vote earns 100 points. Three rounds.',
  'Get closer to 21 than the dealer. Aces count as 1 or 11. Dealer stands on 17. Win 2, tie 1, natural win 3.',
  'Take turns dropping discs. Link four horizontally, vertically or diagonally.',
  'Match the suit or rank. An eight lets you name the next suit. Draw one and pass if stuck. Empty your hand first.',
];
const bank5 = [
  ['What is the only even prime?', '2', '0', '4', '6'],
  ['Which ocean is largest?', 'Pacific', 'Arctic', 'Indian', 'Atlantic'],
  ['How many sides does a dodecagon have?', '12', '8', '10', '20'],
  ['Which planet spins on its side?', 'Uranus', 'Mercury', 'Mars', 'Earth'],
  ['What is the capital of Australia?', 'Canberra', 'Sydney', 'Perth', 'Melbourne'],
  ['What is the square root of 169?', '13', '17', '11', '14'],
  ['Which is a mammal?', 'Orca', 'Tuna', 'Stingray', 'Shark'],
  ['What is 15% of 240?', '36', '32', '24', '42'],
  ['Which piece moves in an L in chess?', 'Knight', 'Rook', 'Queen', 'Bishop'],
  ['Which element has the symbol K?', 'Potassium', 'Krypton', 'Calcium', 'Carbon'],
  ['Which is the smallest unit?', 'Bit', 'Byte', 'Kilobyte', 'Megabyte'],
  [
    'Which colour sits opposite blue on a traditional artist’s wheel?',
    'Orange',
    'Violet',
    'Yellow',
    'Green',
  ],
  ['How many minutes are in a week?', '10,080', '7,200', '8,640', '12,000'],
  ['Which city is on the Yamuna?', 'Agra', 'Pune', 'Kochi', 'Mumbai'],
  ['Which is the largest moon of Saturn?', 'Titan', 'Europa', 'Io', 'Triton'],
];
const jokes5 = [
  'The worst thing to hear from your dentist',
  'An honest slogan for Monday morning',
  'The real reason dinosaurs went extinct',
  'A terrible feature for a dating app',
  'A suspicious item in a hotel minibar',
  'The last thing you want your GPS to say',
  'An unusual excuse for missing a meeting',
  'What your dog would name its autobiography',
  'A terrible name for a budget airline',
  'A rejected ice cream flavour',
];
const suits5 = ['♠', '♥', '♦', '♣'];
function setup5(t) {
  t.round = 0;
  t.phase = 'play';
  t.history = [];
  t.pile = [];
  t.passed = 0;
  if (t.g === 0)
    t.questions = shuffle(bank5)
      .slice(0, 5)
      .map(([q, a, ...others]) => ({ q, a, opts: shuffle([a, ...others]) }));
  if (t.g === 1) t.prompts = shuffle(jokes5).slice(0, 3);
  if (t.g === 4 && t.n === 2) for (const p of t.ps) p.hand.push(...t.deck.splice(0, 2));
}
function winning5(grid, i) {
  const r = Math.floor(i / 7),
    c = i % 7;
  for (const [dy, dx] of [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ]) {
    const hits = [i];
    for (const s of [-1, 1])
      for (let k = 1; k <= 3; k++) {
        const y = r + dy * k * s,
          x = c + dx * k * s;
        if (y < 0 || x < 0 || y >= 6 || x >= 7 || grid[y * 7 + x] !== grid[i]) break;
        hits.push(y * 7 + x);
      }
    if (hits.length >= 4) return hits;
  }
  return [];
}
function feature5(t, p) {
  const { g, ps, n } = t,
    choices = [],
    add = (label, run) => choices.push({ label, run });
  const data = {
    g,
    me: p.i,
    round: t.round + 1,
    phase: t.phase,
    active: t.turn,
    history: t.history,
  };
  let prompt = '',
    input = '';
  const say = (s) => {
    t.log = [s, ...t.log].slice(0, 4);
  };
  const finish = (s) => {
    t.done = s;
    t.phase = 'end';
  };
  const next = () => {
    t.turn = (t.turn + 1) % n;
  };
  const done = () => ps.every((q) => q.pick !== undefined);
  if (g === 0) {
    const current = t.questions[t.round];
    prompt = current.q;
    if (t.buzz != null && Date.now() > t.expires) {
      ps[t.buzz].miss = true;
      t.buzz = null;
      t.rev++;
      if (ps.every((q) => q.miss)) resolve(false);
      return feature5(t, p);
    }
    function resolve(hit) {
      say(current.a + ' · ' + (hit ? p.name + ' +100' : 'No correct answer'));
      t.buzz = null;
      if (t.round === 4) finish('Five questions complete');
      else {
        t.round++;
        ps.forEach((q) => {
          q.miss = false;
        });
      }
    }
    data.buzz = t.buzz;
    data.miss = p.miss;
    data.expires = t.expires;
    if (!t.done && t.buzz === p.i)
      current.opts.forEach((a) =>
        add(a, () => {
          t.buzz = null;
          if (a === current.a) {
            p.score += 100;
            resolve(true);
          } else {
            p.miss = true;
            say(p.name + ' missed');
            if (ps.every((q) => q.miss)) resolve(false);
          }
        }),
      );
    else if (!t.done && t.buzz == null && !p.miss)
      add('Buzz', () => {
        t.buzz = p.i;
        t.expires = Date.now() + 12000;
      });
  }
  if (g === 1) {
    prompt = t.prompts[t.round];
    if (t.phase === 'play' && p.text === undefined) {
      input = 'text';
      add('Submit line', (s) => {
        p.text = s;
        if (ps.every((x) => x.text !== undefined)) {
          t.phase = 'vote';
          t.order = shuffle(range(n));
        }
      });
    } else if (t.phase === 'vote' && p.pick === undefined) {
      for (const k of t.order)
        if (k !== p.i)
          add(ps[k].text, () => {
            p.pick = k;
            if (done()) {
              const tally = ps.map((q) => ps.filter((x) => x.pick === q.i).length);
              t.history = ps
                .map((q) => ({ name: q.name, line: q.text, count: tally[q.i] }))
                .sort((a, b) => b.count - a.count);
              ps.forEach((q) => {
                q.score += 100 * tally[q.i];
                delete q.text;
                delete q.pick;
              });
              if (t.round === 2) finish('That’s a wrap');
              else {
                t.round++;
                t.phase = 'play';
              }
            }
          });
    }
    data.count = ps.filter((q) =>
      t.phase === 'vote' ? q.pick !== undefined : q.text !== undefined,
    ).length;
  }
  if (g === 2) {
    data.cards = p.hand.map(card);
    data.total = total(p.hand);
    data.dealer = t.done ? t.dealer.map(card) : [card(t.dealer[0]), '?'];
    data.dealerValue = t.done ? total(t.dealer) : null;
    data.outcome = p.outcome;
    function stand() {
      p.pick = true;
      if (!done()) return;
      while (total(t.dealer) < 17) t.dealer.push(t.deck.pop());
      const d = total(t.dealer),
        natural = d === 21 && t.dealer.length === 2;
      for (const q of ps) {
        const v = total(q.hand),
          bj = v === 21 && q.hand.length === 2;
        q.score =
          v > 21 ? 0 : bj ? (natural ? 1 : 3) : natural ? 0 : d > 21 || v > d ? 2 : v === d ? 1 : 0;
        q.outcome =
          v > 21
            ? 'Bust'
            : q.score === 3
              ? 'Blackjack!'
              : q.score === 2
                ? 'Win'
                : q.score === 1
                  ? 'Push'
                  : 'Dealer wins';
      }
      finish('Dealer · ' + d);
    }
    if (!p.pick && !t.done) {
      if (data.total < 21)
        add('Hit', () => {
          p.hand.push(t.deck.pop());
          if (total(p.hand) >= 21) stand();
        });
      add('Stand', stand);
    }
  }
  if (g === 3) {
    data.grid = t.grid.slice();
    data.last = t.last;
    data.win = t.win;
    if (!t.done && p.i === t.turn)
      for (let c = 0; c < 7; c++) {
        let i = 35 + c;
        while (i >= 0 && t.grid[i] >= 0) i -= 7;
        if (i >= 0)
          add(String(c + 1), () => {
            t.grid[i] = p.i;
            t.last = i;
            t.win = winning5(t.grid, i);
            if (t.win.length) {
              p.score = 1;
              finish(p.name + ' connects four');
            } else if (!t.grid.includes(-1)) finish('Draw');
            else next();
          });
      }
  }
  if (g === 4) {
    data.cards = p.hand.map(card);
    data.top = card(t.top);
    data.suit = suits5[t.suit];
    data.left = t.deck.length;
    data.counts = ps.map((q) => q.hand.length);
    if (!t.done && p.i === t.turn) {
      p.hand.forEach((c, i) => {
        const play = (s) => {
          t.pile.push(t.top);
          t.top = c;
          t.suit = s;
          t.passed = 0;
          p.hand.splice(i, 1);
          say(p.name + ' played ' + card(c) + (c % 13 === 7 ? ' → ' + suits5[s] : ''));
          if (!p.hand.length) {
            p.score = 1;
            finish(p.name + ' goes out');
          } else next();
        };
        if (c % 13 === 7) suits5.forEach((s, j) => add(card(c) + ' → ' + s, () => play(j)));
        else if (c % 13 === t.top % 13 || Math.floor(c / 13) === t.suit)
          add(card(c), () => play(Math.floor(c / 13)));
      });
      if (!choices.length)
        add(t.deck.length || t.pile.length ? 'Draw & pass' : 'Pass', () => {
          if (!t.deck.length) {
            t.deck = shuffle(t.pile);
            t.pile = [];
          }
          if (t.deck.length) {
            p.hand.push(t.deck.pop());
            t.passed = 0;
            say(p.name + ' drew a card');
          } else if (++t.passed === n) {
            ps.forEach((q) => (q.score = -q.hand.length));
            finish('Blocked · shortest hand wins');
          }
          next();
        });
    }
  }
  return { choices, prompt, input, data };
}
const controls = feature5;
export function createNight(g, users, id) {
  const size = [16, 12, 5, 2, 8][g];
  const tables = [];
  const groups = Math.ceil(users.length / size);
  for (let i = 0; i < groups; i++) {
    const batch = users.filter((_, j) => j % groups === i);
    if (batch.length === 1 && size === 2) batch.push({ ...batch[0], id: 'cpu', name: 'Robot' });
    tables.push(table(g, batch));
  }
  return { id, g, tables };
}
export function move(t, p, index, value, rev) {
  if (t.done || rev !== version(t, p) || !Number.isInteger(index)) return false;
  const { choices, input } = controls(t, p);
  if (rev !== version(t, p) || !choices[index]) return false;
  if (input === 'text' && (typeof value !== 'string' || !value.trim() || value.length > 90))
    return false;
  if (input === 'draw' && (typeof value !== 'string' || !/^([01]{400})$/.test(value))) return false;
  choices[index].run(input ? value.trim() : undefined);
  p.actions = (p.actions || 0) + 1;
  t.rev++;
  while (!t.done && t.ps[t.turn].id === 'cpu') {
    const bot = controls(t, t.ps[t.turn]).choices;
    if (!bot.length) break;
    bot[random(bot.length)].run();
  }
  return true;
}
export function view(t, p) {
  const { choices, ...rest } = controls(t, p);
  return {
    ...rest,
    choices: t.done ? [] : choices.map((c) => c.label),
    rev: version(t, p),
    done: t.done,
    log: t.log,
    scores: t.ps.map((x) => [x.name, x.score]),
    turn: [0, 1, 2, 5, 9, 10, 13, 14, 18].includes(t.g) ? '' : t.ps[t.turn].name,
  };
}
function version(t, p) {
  return t.g === 0 ? t.rev : [1, 2, 5, 9, 10, 13, 14, 18].includes(t.g) ? p.actions || 0 : t.rev;
}

const names = titles5,
  rules = rules5;
const nights = new WeakMap();
export function hasTables(room) {
  return nights.has(room);
}
export function dispatch(room, member, body, id) {
  const host = member.seat === 0;
  let night = nights.get(room);
  if (host && body.action === 'close' && night && night.id === body.id) {
    nights.delete(room);
    night = null;
  }
  if (host && body.action === 'open' && night) return { error: 'End the current game first.' };
  if (host && body.action === 'open' && !night) {
    const g = body.g;
    const extra = Number.isInteger(g) && g >= 5 && g < arcade.length + 5;
    if (!extra && (!Number.isInteger(g) || !names[g])) return { error: 'Unknown game' };
    const users = [...room.members.values()]
      .filter((x) => x.seat !== 0 && x.connected && !x.kicked)
      .map((x) => ({ id: x.id, name: x.name }));
    if (extra) {
      if (users.length < 2) return { error: 'Invite at least two players.' };
      night = makeArcade(g - 5, shuffle(users), id(), Date.now());
      nights.set(room, night);
    } else {
      const min = [1, 18].includes(g) ? 3 : [2, 7, 13, 25].includes(g) ? 1 : 2;
      if (users.length < min) return { error: 'Invite at least ' + min + ' guests' };
      night = createNight(g, shuffle(users), id());
      nights.set(room, night);
    }
  }
  if (!night) return {};
  if (night.byId) {
    const now = Date.now();
    tickArcade(night, now);
    const player = night.byId.get(member.id);
    if (!host && !player) return { id: night.id, waiting: true };
    if (body.action === 'play' && player && body.id === night.id) {
      choose(night, player, body.rev, body.value, now);
    }
    return project(night, player, now);
  }
  const common = { id: night.id, name: names[night.g], rule: rules[night.g] };
  if (host) {
    const results = night.tables.map((t) => ({
      done: t.done || '',
      scores: t.ps.map((p) => [p.name, p.score]),
      turn: t.ps[t.turn].name,
    }));
    return { ...common, results };
  }
  const i = night.tables.findIndex((t) => t.ps.some((p) => p.id === member.id));
  if (i < 0) return { ...common, waiting: true };
  const t = night.tables[i],
    p = t.ps.find((x) => x.id === member.id);
  if (
    body.action === 'play' &&
    (night.id !== body.id || !move(t, p, body.index, body.value, body.rev))
  )
    return { ...common, ...view(t, p), table: i + 1, error: 'Turn changed. Check the board.' };
  return { ...common, ...view(t, p), table: i + 1 };
}
