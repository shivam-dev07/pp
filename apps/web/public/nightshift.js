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
function createNight(g, users, id) {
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
function move(t, p, index, value, rev) {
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
function view(t, p) {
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
function hasTables(room) {
  return nights.has(room);
}
function dispatch(room, member, body, id) {
  const host = member.seat === 0;
  let night = nights.get(room);
  if (host && body.action === 'close' && night && night.id === body.id) {
    nights.delete(room);
    night = null;
  }
  if (host && body.action === 'open' && night) return { error: 'End the current game first.' };
  if (host && body.action === 'open' && !night) {
    const g = body.g;
    if (!Number.isInteger(g) || !names[g]) return { error: 'Unknown game' };
    const users = [...room.members.values()]
      .filter((x) => x.seat !== 0 && x.connected && !x.kicked)
      .map((x) => ({ id: x.id, name: x.name }));
    const min = [1, 18].includes(g) ? 3 : [2, 7, 13, 25].includes(g) ? 1 : 2;
    if (users.length < min) return { error: 'Invite at least ' + min + ' guests' };
    night = createNight(g, shuffle(users), id());
    nights.set(room, night);
  }
  if (!night) return {};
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

const root = document.querySelector('main');
const live = location.hash === '#live';
let t,
  mode = 0,
  last = -1,
  timer,
  clock,
  pending = '',
  selected = '',
  current,
  nonce = 0;
const ink = '#19172d',
  cream = '#fff6d9',
  cols = ['#ffa77f', '#d7adff', '#76dfbd', '#98baff', '#ffdb70'];
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
function art(g) {
  const text = (x, y, s, size, color = ink) =>
    '<text x="' +
    x +
    '" y="' +
    y +
    '" text-anchor="middle" font-size="' +
    size +
    '" font-weight="1000" fill="' +
    color +
    '" stroke="none">' +
    s +
    '</text>';
  const cardArt = (x, y, r, s, c) =>
    '<g transform="translate(' +
    x +
    ' ' +
    y +
    ') rotate(' +
    r +
    ')"><rect x="-35" y="-48" width="70" height="96" rx="9" fill="' +
    ink +
    '"/><rect x="-38" y="-53" width="70" height="96" rx="9" fill="' +
    cream +
    '"/>' +
    text(-23, -30, g === 4 ? '8' : r < 0 ? 'A' : 'K', 19, c) +
    text(0, 21, s, 51, c) +
    '</g>';
  let a = '';
  if (g === 0)
    a =
      '<ellipse cx="147" cy="120" rx="80" ry="10" fill="' +
      ink +
      '"/><path d="M70 107V90Q140 53 210 90V107Q140 137 70 107Z" fill="#554ca8"/><ellipse cx="140" cy="90" rx="70" ry="17" fill="' +
      cream +
      '"/><path d="M88 89C88 12 192 12 192 89Q140 112 88 89Z" fill="#ff415c"/><path d="M108 65Q113 53 127 52" stroke="white" fill="none" stroke-width="7"/><path d="M140 19V6M93 32L80 17M186 32L199 17"/>';
  if (g === 1)
    a =
      '<path d="M65 23H182Q198 23 198 40V75Q198 90 181 90H102L75 110V90Q48 90 48 72V42Q48 23 65 23Z" fill="#ffdc63"/>' +
      text(106, 69, '?!', 39) +
      '<path d="M136 60H220Q237 60 237 78V101Q237 116 222 116H211V134L185 116H137Q120 116 120 100V76Q120 60 136 60Z" fill="' +
      cream +
      '"/>' +
      text(179, 100, '•••', 33);
  if (g === 2 || g === 4)
    a = cardArt(110, 78, -16, '♠', ink) + cardArt(172, 73, 16, '♥', '#df3657');
  if (g === 3)
    a =
      '<g transform="translate(140 73) rotate(-7)"><rect x="-84" y="-55" width="168" height="114" rx="15" fill="#5657cf"/>' +
      range(24)
        .map(
          (i) =>
            '<circle cx="' +
            (-65 + (i % 6) * 26) +
            '" cy="' +
            (-38 + Math.floor(i / 6) * 26) +
            '" r="10" stroke-width="2.5" fill="' +
            ([3, 8, 13, 18].includes(i)
              ? '#ffda60'
              : [9, 14, 15, 19, 20, 21, 23].includes(i)
                ? '#ff716c'
                : ink) +
            '"/>',
        )
        .join('') +
      '</g>';
  return (
    '<svg viewBox="0 0 280 148" aria-hidden="true"><g stroke="' +
    ink +
    '" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">' +
    text(31, 62, '✦', 31) +
    text(247, 98, '✦', 25) +
    a +
    '</g></svg>'
  );
}
function clear5() {
  clearTimeout(timer);
  clearInterval(clock);
  nonce++;
  root.replaceChildren();
}
function el(tag, txt, cls, parent = root) {
  const e = document.createElement(tag);
  if (txt != null) e.textContent = txt;
  if (cls) e.className = cls;
  parent.append(e);
  return e;
}
function btn(txt, fn, cls, parent) {
  const b = el('button', txt, cls, parent);
  b.onclick = fn;
  return b;
}
function brand() {
  const h = el('header');
  el('div', null, 'logo', h).innerHTML = '<i>✦</i> Party Platform';
  if (t) {
    const nav = el('div', null, 'row', h);
    if (location.search)
      btn(
        mode ? 'Solo vs bots' : 'Pass & play',
        () => {
          mode = mode ? 0 : 1;
          start5(t.g);
        },
        '',
        nav,
      );
    btn(
      'All games',
      () => {
        if (location.search) location.href = '/#games';
        else menu();
      },
      '',
      nav,
    );
  } else el('small', 'Table club  /  01', 'label', h);
}
const seats = [4, 4, 2, 2, 2];
function menu() {
  clear5();
  t = null;
  last = -1;
  brand();
  const h = el('div', null, 'hero');
  el('h1', 'Pick your game.', null, h);
  const sw = el('div', null, 'switch', h);
  ['Solo vs bots', 'Pass & play'].forEach((label, i) =>
    btn(
      label,
      () => {
        mode = i;
        menu();
      },
      mode === i ? 'on' : '',
      sw,
    ),
  );
  el(
    'p',
    mode
      ? 'One device. Hand it over when the next player is called.'
      : 'Play a quick round against computer opponents.',
  );
  const grid = el('div', null, 'catalog');
  for (const g of [3, 2, 0, 1, 4]) {
    const b = btn('', () => start5(g), 'poster', grid);
    b.style.background = cols[g];
    b.innerHTML = art(g);
    const bar = el('div', null, 'caption', b),
      s = el('div', null, '', bar);
    el(
      'small',
      seats[g] + ' seats · ' + ['Quiz', 'Wordplay', 'Cards', 'Strategy', 'Cards'][g],
      null,
      s,
    );
    el('b', titles5[g], null, s);
    el('span', '↗', 'arrow', bar);
  }
  el('p', 'For separate phones, use Table games in a hosted lobby.', 'note');
}
function start5(g) {
  selected = '';
  pending = '';
  last = -1;
  t = table(
    g,
    range(seats[g]).map((i) => ({
      id: String(i),
      name: mode ? 'Player ' + (i + 1) : ['You', 'Nia', 'Max', 'Sam'][i],
    })),
  );
  advance5();
}
function bot5(q) {
  const v = view(t, q),
    g = t.g;
  let j = random(v.choices.length),
    s = '';
  if (g === 0 && v.choices.length > 1 && random(4) !== 0)
    j = v.choices.indexOf(t.questions[t.round].a);
  if (g === 1)
    s = [
      ['Please hold my sandwich.', 'The drill has a new intern.', 'That was the practice tooth.'],
      ['Now with twice the Monday.', 'Your weekend has expired.', 'One more email and we cry.'],
      ['They muted the asteroid alert.', 'Too many group chats.', 'They tried a juice cleanse.'],
      ['Reviews from your mum.', 'Automatic wedding invites.', 'A live awkwardness meter.'],
      ['A tiny eviction notice.', 'A half-finished detective novel.', 'My own toothbrush.'],
      ['You drive. I give up.', 'Turn left into the lake.', 'Welcome back to the start.'],
      [
        'My chair joined another call.',
        'My cat declined the invite.',
        'I was buffering in person.',
      ],
      ['Sit Happens', 'Who Took My Ball?', 'The Mailman Files'],
      ['Maybe Air', 'Last Resort Express', 'Some Assembly Required'],
      ['Warm printer ink', 'Pickle surprise', 'Mint and toothpaste'],
    ][jokes5.indexOf(t.prompts[t.round])][q.i - 1];
  if (g === 2) j = total(q.hand) >= 16 ? v.choices.length - 1 : 0;
  if (g === 3) {
    j = Math.floor(v.choices.length / 2);
    for (const side of [1 - q.i, q.i])
      v.choices.forEach((c, k) => {
        let i = 34 + Number(c);
        while (t.grid[i] >= 0) i -= 7;
        const grid = t.grid.slice();
        grid[i] = side;
        if (winning5(grid, i).length) j = k;
      });
  }
  if (g === 4) {
    const k = v.choices.findIndex((x) => !x.includes('→'));
    if (k >= 0) j = k;
  }
  move(t, q, j, s, v.rev);
}
function advance5() {
  clear5();
  brand();
  const ready = t.ps.filter((p) => view(t, p).choices.length);
  const p = t.done
    ? t.ps[0]
    : (t.g === 0 && mode ? ready.find((x) => x.i === t.round % t.n) : null) || ready[0];
  if (!p) {
    el('p', 'Round unavailable');
    return;
  }
  if (!t.done && mode && last !== p.i) {
    el('small', 'Private turn', 'label');
    el('h1', 'Pass to ' + p.name);
    btn(
      'Show my hand',
      () => {
        last = p.i;
        advance5();
      },
      'primary',
    );
    return;
  }
  if (!mode && !t.done && p.i !== 0) {
    display(view(t, t.ps[0]), true);
    timer = setTimeout(() => {
      bot5(p);
      advance5();
    }, 540);
    return;
  }
  display(view(t, p), false);
  if (!mode && !t.done && t.g === 0 && t.buzz == null && p.i === 0) {
    timer = setTimeout(
      () => {
        const q = ready.find((x) => x.i !== 0);
        if (q) {
          bot5(q);
          advance5();
        }
      },
      2200 + random(2000),
    );
  }
}

function display(v, waiting = false) {
  current = v;
  const d = v.data,
    g = d.g,
    me = d.me;
  el('h1', titles5[g]);
  const row = el('div', null, 'row');
  v.scores.forEach(([name, score], i) => {
    const b = el('div', null, 'score' + (me === i ? ' me' : ''), row);
    if (g === 3) el('span', null, 'pip ' + (i ? 'gold' : 'red'), b);
    el(
      'span',
      name + (g === 4 ? ' · ' + d.counts[i] + ' cards' : g === 3 ? '' : ' · ' + score),
      null,
      b,
    );
  });
  const box = el('div', null, 'stage g' + g),
    options = v.choices;
  function submit(i, s = '') {
    if (live) {
      parent.postMessage(
        { kind: 'night-play', index: i, value: s, rev: v.rev, id: v.id },
        location.origin,
      );
      return;
    }
    if (move(t, t.ps[me], i, s, v.rev)) {
      pending = '';
      selected = '';
      advance5();
    }
  }
  function face(c, h, click, extra = '') {
    const b = click ? btn('', click, '', h) : el('div', null, '', h);
    b.className = 'playing ' + (c === '?' ? 'back' : /[♥♦]/.test(c) ? 'heart' : '') + ' ' + extra;
    if (c !== '?') {
      const rank = c[0] === 'T' ? '10' : c[0];
      el('strong', rank, null, b);
      el('span', c[1], null, b);
      el('em', rank, null, b);
    }
    return b;
  }
  if (v.done) {
    const high = Math.max(...v.scores.map((x) => x[1])),
      w = v.scores.filter((x) => x[1] === high);
    el(
      'div',
      g === 2
        ? d.outcome
        : g === 3 || g === 4
          ? v.done
          : w.length === v.scores.length
            ? 'Draw'
            : w.map((x) => x[0]).join(' & ') + ' win',
      'result',
      box,
    );
  }
  if (g === 3) {
    if (!v.done)
      el(
        'b',
        options.length ? 'Your drop · ' + (me ? 'gold' : 'coral') : v.turn + ' is choosing…',
        '',
        box,
      );
    const grid = el('div', null, 'grid', box);
    range(7).forEach((c) => {
      const j = options.indexOf(String(c + 1)),
        b = btn(String(c + 1), () => submit(j), 'column', grid);
      b.disabled = j < 0;
      b.setAttribute('aria-label', 'Drop in column ' + (c + 1));
      for (let i = c; i < 42; i += 7)
        el(
          'span',
          null,
          'hole ' +
            (d.grid[i] < 0 ? '' : d.grid[i] ? 'gold' : 'red') +
            (i === d.last ? ' new' : '') +
            (d.win?.includes(i) ? ' won' : ''),
          b,
        );
    });
  }
  if (g === 2) {
    el('small', 'Dealer' + (v.done ? ' · ' + d.dealerValue : ''), '', box);
    const top = el('div', null, 'hand', box);
    d.dealer.forEach((c) => face(c, top));
    el('small', 'Your hand · ' + d.total, 'label', box);
    const lower = el('div', null, 'hand', box);
    d.cards.forEach((c) => face(c, lower));
    const acts = el('div', null, 'action', box);
    options.forEach((x, i) => btn(x, () => submit(i), '', acts));
    if (!options.length && !v.done) el('p', 'Waiting for the other hands…', 'note', box);
  }
  if (g === 4) {
    el(
      'b',
      v.done
        ? 'Final discard'
        : (options.length ? 'Your turn' : v.turn + ' to play') + ' · Suit ' + d.suit,
      '',
      box,
    );
    const top = el('div', null, 'hand', box);
    face('?', top);
    face(d.top, top);
    el('small', d.left + ' in stock · ' + d.cards.length + ' in hand', '', box);
    const hand = el('div', null, 'hand', box);
    d.cards.forEach((c) => {
      const j = options.findIndex((x) => x.startsWith(c));
      face(
        c,
        hand,
        j < 0
          ? null
          : () => {
              if (c[0] === '8') {
                selected = c;
                showSuits();
              } else submit(j);
            },
        j < 0 ? 'dim' : 'legal',
      );
    });
    const suits = el('div', null, 'row', box);
    function showSuits() {
      suits.replaceChildren();
      el('b', 'Choose suit', '', suits);
      options.forEach((x, i) => {
        if (x.startsWith(selected + ' →'))
          btn(
            x.slice(-1),
            () => {
              selected = '';
              submit(i);
            },
            'primary',
            suits,
          );
      });
    }
    if (selected && options.some((x) => x.startsWith(selected))) showSuits();
    if (options[0]?.includes('ass')) btn(options[0], () => submit(0), 'primary', box);
    else if (options.length) el('p', 'Play a highlighted card. Eights are wild.', 'note', box);
  }
  if (g === 0) {
    el('small', 'Question ' + d.round + ' of 5', 'label', box);
    el('h2', v.prompt, '', box);
    if (!v.done) {
      if (options[0] === 'Buzz') btn('BUZZ', () => submit(0), 'bell', box);
      else if (d.buzz != null) {
        const counter = el('b', '', '', box);
        const tick = () => {
          const secs = Math.max(0, Math.ceil((d.expires - Date.now()) / 1000));
          counter.textContent = v.scores[d.buzz][0] + ' · ' + secs + 's';
          if (!secs && !live) advance5();
        };
        clock = setInterval(tick, 250);
        tick();
        const a = el('div', null, 'action', box);
        options.forEach((s, i) => btn(s, () => submit(i), '', a));
      } else el('p', 'You missed. Rivals can buzz now.', 'note', box);
    }
  }
  if (g === 1) {
    el(
      'small',
      'Round ' +
        d.round +
        ' of 3 · ' +
        (d.phase === 'play' ? 'Write' : d.phase === 'vote' ? 'Vote' : 'Results'),
      'label',
      box,
    );
    el('h2', v.prompt, 'paper', box);
    if (v.input) {
      const x = el('input', null, 'write', box);
      x.placeholder = 'Your punchline…';
      x.maxLength = 90;
      x.value = pending;
      const b = btn(
        'Submit line',
        () => {
          if (x.value.trim()) {
            submit(0, x.value);
            pending = '';
          }
        },
        'primary',
        box,
      );
      x.oninput = () => {
        pending = x.value;
        b.disabled = !pending.trim();
      };
      x.oninput();
      x.onkeydown = (e) => {
        if (e.key === 'Enter' && !b.disabled) b.onclick();
      };
    } else options.forEach((s, i) => btn(s, () => submit(i), 'paper', box));
    if (!options.length && !v.done)
      el('p', 'Locked in · ' + d.count + ' of ' + v.scores.length + ' ready', 'note', box);
    if (d.history.length) {
      el('small', 'Last vote', '', box);
      d.history.forEach((x) => {
        const s = el('div', x.line, 'paper', box);
        el('b', x.name + ' · ' + x.count + ' votes', '', s);
      });
    }
  }
  if (v.done && !live) btn('Play again', () => start5(g), 'primary', box);
  if (v.log.length) el('p', v.log.slice(0, 2).join('  /  '), 'note');
  const more = el('details');
  el('summary', 'How to play', '', more);
  el('p', rules5[g], null, more);
}
if (live) {
  document.body.className = 'live';
  let signature = '';
  window.addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== location.origin || e.data?.kind !== 'night-frame')
      return;
    const v = e.data.frame,
      key = JSON.stringify(v);
    if (key === signature) return;
    if (v.id !== current?.id || v.rev !== current?.rev) {
      selected = '';
      pending = '';
    }
    signature = key;
    const focus = document.activeElement?.tagName === 'INPUT';
    clear5();
    display(v);
    if (focus) root.querySelector('input')?.focus();
  });
  parent.postMessage({ kind: 'night-ready' }, location.origin);
} else {
  const chosen = /^\?game=([0-4])$/.exec(location.search || '');
  if (chosen) start5(Number(chosen[1]));
  else menu();
}
