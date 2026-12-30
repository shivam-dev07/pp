const B = {
  min: 4,
  max: 24,
  cap: 20,
  plan: 720,
  resolve: 1560,
  forfeit: 480,
  zoom: 120,
  slip: 6,
  shift: 5,
  swap: 15,
  safe: 90,
  wake: 80,
  hand: 2,
  bonus: 3,
  snakes: [
    [28, 9],
    [46, 19],
    [58, 38],
    [73, 51],
    [89, 64],
    [96, 83],
  ],
  ladders: [
    [4, 17],
    [12, 33],
    [27, 43],
    [40, 59],
    [55, 76],
    [71, 91],
  ],
  mystery: [8, 22, 36, 54, 68, 79, 92],
  cards: ['Kela', 'Naag Shift', 'Adla-Badli', 'Ulta', 'Dhaal', 'Double'],
};
const A = {
  min: 3,
  max: 24,
  rounds: 5,
  end: 4500,
  shrink: 1200,
  shield: 120,
  charge: 48,
  cool: 90,
  memory: 180,
  idle: 600,
  silence: 30,
  ghost: 480,
  maxHazards: 4,
  r: 0.052,
  walk: 0.038,
  friction: 0.93,
  maxSpeed: 2.9,
  dash: 1.3,
  power: 1.55,
  eventAt: 840,
  warning: 120,
  duration: 480,
  events: ['Chutney ice', 'Reverse', 'Giant heads', 'Cow rush'],
  ko: 2,
  bonus: 2,
  assist: 1,
};
const HZ = 60,
  TUTORIAL = 20 * HZ,
  clamp = (n, a, b) => Math.max(a, Math.min(b, n));
function rnd(s, n) {
  s.seed = (s.seed + 0x6d2b79f5) >>> 0;
  let t = s.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
}
const copy = (x) => JSON.parse(JSON.stringify(x));
function init(seed, id = 'demo') {
  return {
    seed: seed >>> 0,
    matchId: id,
    roundId: 0,
    round: 0,
    classic: -1,
    t: 0,
    left: 0,
    phase: 'menu',
    game: 0,
    leader: '',
    mode: 'family',
    photos: false,
    players: [],
    events: [],
    serial: 0,
    paused: false,
    empty: 0,
    teams: [],
    fighters: [],
    winners: [],
  };
}
function event(s, type, who = '', value = 0, by = '') {
  s.events.push({ id: ++s.serial, t: s.t, type, who, value, by, line: rnd(s.fx, 14) });
  if (s.events.length > 18) s.events.shift();
}
function present(s, id, name, online) {
  let p = s.players.find((q) => q.id === id);
  if (!p) {
    if (!online || s.players.length >= 24) return false;
    p = {
      id,
      name,
      score: 0,
      kos: 0,
      ghost: 0,
      first: 0,
      team: -1,
      seq: 0,
      active: s.phase === 'menu',
      online: false,
    };
    s.players.push(p);
  }
  p.online = online;
  if (!online) {
    const f = s.fighters.find((f) => f.id === id);
    if (f && !f.dead) {
      f.charge = null;
      f.dx = f.dy = 0;
      f.last = s.t;
    }
    const a = s.teams[p.team];
    if (a?.captain === id)
      a.captain = s.players.find((q) => q.online && q.team === p.team)?.id || '';
  }
  if (!s.players.some((q) => q.id === s.leader && q.online))
    s.leader = s.players.find((q) => q.online)?.id || '';
  if (s.leader) s.empty = 0;
  return true;
}
function phase(s, name, left) {
  s.phase = name;
  s.left = left;
}
function start(s, game) {
  if (![0, 1].includes(game) || s.players.filter((p) => p.online).length < (game ? A : B).min)
    return false;
  const fresh = init(s.seed, s.matchId);
  Object.assign(fresh, {
    game,
    leader: s.leader,
    mode: s.mode,
    photos: s.photos,
    roundId: s.roundId + 1,
    fx: { seed: s.seed ^ 347 },
  });
  for (const p of s.players)
    if (p.online) {
      present(fresh, p.id, p.name, true);
      fresh.players.at(-1).seq = p.seq;
    }
  Object.assign(s, fresh);
  phase(s, 'tutorial', TUTORIAL);
  return true;
}
function round(s) {
  for (const p of s.players) {
    p.active = true;
    p.vote = null;
    p.lock = false;
    p.charge = null;
  }
  s.round++;
  s.roundId++;
  if (s.game) arena(s);
  else plan(s);
}
function finish(s, winners) {
  s.winners = winners;
  phase(s, 'awards', 0);
  event(s, 'winner', winners.join(' · '));
}
function command(s, op, arg) {
  if (op === 'pause') {
    s.paused = !s.paused;
    return true;
  }
  if (op === 'leader' && s.players.some((p) => p.id === arg && p.online)) {
    s.leader = arg;
    return true;
  }
  if (op === 'tone') {
    s.mode = s.mode === 'family' ? 'college' : 'family';
    return true;
  }
  if (op === 'photos') {
    s.photos = !s.photos;
    return true;
  }
  if (op === 'end') {
    s.paused = false;
    s.roundId++;
    phase(s, 'menu', 0);
    return true;
  }
  if (op === 'skip' && s.left > 0) {
    s.left = 1;
    return true;
  }
  if (op === 'restart' && s.checkpoint && !['menu', 'awards'].includes(s.phase)) {
    const saved = s.checkpoint,
      people = s.players,
      leader = s.leader,
      id = s.roundId + 1;
    Object.assign(s, copy(saved), { roundId: id, checkpoint: saved, leader, paused: false });
    for (const p of s.players) p.online = false;
    for (const p of people) {
      present(s, p.id, p.name, p.online);
      const q = s.players.find((x) => x.id === p.id);
      if (q) q.seq = p.seq;
    }
    return true;
  }
  return false;
}
function checkpoint(s) {
  const { checkpoint: _prior, ...data } = s;
  s.checkpoint = copy(data);
}
function restore(raw) {
  const s = JSON.parse(raw);
  if (s.game && s.checkpoint && !['awards', 'menu'].includes(s.phase)) command(s, 'restart');
  s.roundId++;
  s.leader = '';
  for (const p of s.players) p.online = false;
  return s;
}
function input(s, id, m) {
  const p = s.players.find((q) => q.id === id);
  if (
    !p?.online ||
    s.paused ||
    !m ||
    m.matchId !== s.matchId ||
    m.roundId !== s.roundId ||
    !Number.isSafeInteger(m.seq) ||
    m.seq <= p.seq ||
    typeof m.op !== 'string'
  )
    return false;
  p.seq = m.seq;
  if (s.phase === 'menu' || s.phase === 'awards') {
    if (m.op === 'emote') {
      p.emote = s.t + 75;
      return true;
    }
    if (id !== s.leader) return false;
    if (m.op === 'catalog') {
      s.classic = s.classic < 0 ? 0 : -1;
      phase(s, 'menu', 0);
      return true;
    }
    if (m.op === 'next') {
      if (s.classic >= 0) s.classic = (s.classic + (m.back ? 10 : 1)) % 11;
      else s.game = 1 - s.game;
      phase(s, 'menu', 0);
      return true;
    }
    if (m.op === 'ok' && s.classic >= 0) {
      s.launch = s.classic;
      return true;
    }
    if (m.op === 'ok') return start(s, s.game);
    return false;
  }
  if (!p.active) return false;
  if (s.phase === 'tutorial') {
    if (m.op === 'try') {
      p.emote = s.t + 60;
      p.practice = 1 + (((p.practice || 0) + 2) % 6);
      return true;
    }
    return false;
  }
  return s.game ? arenaInput(s, p, m) : boardInput(s, p, m);
}
function tick(s) {
  if (!s.leader) {
    s.empty++;
    return;
  }
  if (s.paused) return;
  s.t++;
  if (!s.left) return;
  s.left--;
  if (s.phase === 'tutorial') {
    if (!s.left) round(s);
    return;
  }
  if (s.game) arenaTick(s);
  else boardTick(s);
}
function view(s, id) {
  const me = s.players.find((p) => p.id === id);
  const v = {
    matchId: s.matchId,
    roundId: s.roundId,
    round: s.round,
    game: s.game,
    phase: s.phase,
    t: s.t,
    left: s.left,
    classic: s.classic,
    leader: s.leader,
    paused: s.paused || !s.leader,
    mode: s.mode,
    photos: s.photos,
    winners: s.winners,
    players: s.players.map(
      ({ id, name, online, active, score, team, kos, ghost, first, emote }) => ({
        id,
        name,
        online,
        active,
        score,
        team,
        kos,
        ghost,
        first,
        emote,
      }),
    ),
    teams: s.teams.map(({ hand: _hand, card: _card, ...pub }) => pub),
    events: s.events.slice(-5),
    snakes: s.snakes,
    traps: s.traps,
    wake: s.wake,
    best: s.best,
    radius: s.radius,
    effect: s.effect,
    eventAt: s.eventAt,
    hazards: s.hazards,
    crown: s.crown,
    replay: s.replay,
  };
  if (me) {
    v.me = { ...me, hand: s.teams[me.team]?.hand, body: s.fighters.find((f) => f.id === id) };
  } else v.fighters = s.fighters;
  return v;
}
function gain(s, a) {
  if (a.hand.length < B.hand) a.hand.push(rnd(s, B.cards.length));
}
function plan(s) {
  if (!s.teams.length) {
    s.traps = [];
    s.snakes = copy(B.snakes);
    for (let i = 0; i < clamp(Math.floor(s.players.length / 3), 2, 5); i++) {
      const a = {
        i,
        name: ['Gulab', 'Neel', 'Aam', 'Pista', 'Jamun'][i],
        pos: 1,
        bites: 0,
        hand: [],
        loss: 0,
        low: 0,
      };
      gain(s, a);
      s.teams.push(a);
    }
  }
  for (const p of s.players)
    if (p.team < 0) {
      const sizes = s.teams.map((a) => s.players.filter((q) => q.team === a.i).length);
      p.team = sizes.indexOf(Math.min(...sizes));
    }
  for (const a of s.teams) {
    const group = s.players.filter((p) => p.team === a.i && p.online);
    a.captain = group[(s.round - 1) % group.length]?.id || '';
    a.from = a.pos;
    a.dice = [];
    a.path = [];
    a.bit = false;
    a.low = Math.max(a.low, s.teams.filter((b) => b.pos > a.pos).length);
  }
  if (s.wake === s.round) {
    for (let i = 0; i < s.snakes.length; i++) {
      const options = [];
      for (let x = s.snakes[i][1] + 2; x < 100; x++) if (free(s, x)) options.push(x);
      if (options.length) s.snakes[i] = [options[rnd(s, options.length)], s.snakes[i][1]];
    }
    event(s, 'wake', 'Naag Uncle');
    s.wake = -1;
  }
  phase(s, 'plan', B.plan);
  checkpoint(s);
}
function free(s, x) {
  return (
    x > 1 &&
    x < 100 &&
    !s.snakes.some((e) => e[0] === x || e[1] === x) &&
    !B.ladders.some((e) => e.includes(x)) &&
    !B.mystery.includes(x) &&
    !s.traps.some((t) => t.x === x) &&
    !s.teams.some((a) => a.pos === x)
  );
}
function valid(s, a, v) {
  if (!v || !a.hand.includes(v.card) || !Number.isInteger(v.target)) return false;
  const x = v.target,
    b = s.teams[x];
  switch (v.card) {
    case 0:
      return free(s, x);
    case 1: {
      const pair = s.snakes[v.head];
      return (
        Number.isInteger(v.head) &&
        !!pair &&
        free(s, x) &&
        x > pair[1] &&
        Math.abs(x - pair[0]) <= B.shift
      );
    }
    case 2:
      return b && b.pos > a.pos && b.pos - a.pos <= B.swap && b.pos < B.safe;
    case 3:
      return !!b && b !== a;
    default:
      return x === 0;
  }
}
function boardInput(s, p, m) {
  if (s.phase === 'forfeit' && m.op === 'skip') {
    s.left = 1;
    return true;
  }
  if (s.phase !== 'plan' || p.lock) return false;
  if (m.op === 'throw') {
    p.emote = s.t + 50;
    return true;
  }
  if (m.op === 'lock') {
    p.lock = true;
    return true;
  }
  if (m.op === 'pass') {
    p.vote = null;
    return true;
  }
  if (m.op !== 'vote' || !valid(s, s.teams[p.team], m)) return false;
  p.vote = { card: m.card, target: m.target, head: m.card === 1 ? m.head : 0 };
  return true;
}
function elect(s, a) {
  const group = s.players.filter((p) => p.team === a.i),
    votes = group.filter((p) => p.vote);
  if (!votes.length) return null;
  const key = (p) => JSON.stringify(p.vote),
    count = new Map();
  for (const p of votes) count.set(key(p), (count.get(key(p)) || 0) + 1);
  const n = Math.max(...count.values()),
    top = votes.filter((p) => count.get(key(p)) === n);
  const cap = group.find((p) => p.id === a.captain && p.online) || group.find((p) => p.online);
  return (top.includes(cap) ? cap : top[rnd(s, top.length)]).vote;
}
function loss(s, by, a, num) {
  if (num <= 0) return;
  const b = s.teams[by];
  b.loss = Math.max(b.loss, num);
  if (!s.best || s.best.num < num)
    s.best = { by: b.name, victim: a.name, num, from: a.pos + num, to: a.pos };
  event(s, 'traitor', a.name, num, b.name);
}
function resolve(s) {
  const teams = s.teams;
  for (const a of teams) {
    a.card = elect(s, a);
    a.guard = a.card?.card === 4;
    a.reverse = -1;
    a.bit = false;
    if (a.card) a.hand.splice(a.hand.indexOf(a.card.card), 1);
  }
  for (const card of [1, 0]) {
    const pending = teams.filter((a) => a.card?.card === card),
      used = new Set();
    while (pending.length) {
      const a = pending.splice(rnd(s, pending.length), 1)[0],
        v = a.card;
      if (!free(s, v.target) || (card === 1 && used.has(v.head))) {
        a.hand.push(card);
        continue;
      }
      if (card === 1) {
        s.snakes[v.head][0] = v.target;
        used.add(v.head);
        s.snakes[v.head][2] = a.i;
      } else s.traps.push({ x: v.target, by: a.i });
      event(s, 'edit', a.name, v.target);
    }
  }
  for (const a of teams)
    if (a.card?.card === 3) {
      const b = teams[a.card.target];
      if (!b.guard && b.reverse < 0) b.reverse = a.i;
      else if (b.guard) event(s, 'block', b.name);
    }
  for (const a of teams) {
    a.dice = [1 + rnd(s, 6), 1 + rnd(s, 6)];
    if (a.card?.card === 5) {
      a.dice.push(1 + rnd(s, 6));
      a.dice.sort((x, y) => y - x);
    }
    const d = a.dice[0] + a.dice[1];
    a.pos = clamp(a.pos + (a.reverse >= 0 ? -d : d), 1, 100);
    a.path.push(a.pos);
    if (a.reverse >= 0) loss(s, a.reverse, a, a.from - a.pos);
  }
  for (const a of teams) {
    const i = s.traps.findIndex((t) => t.x === a.pos && t.by !== a.i);
    if (i >= 0) {
      const trap = s.traps.splice(i, 1)[0];
      if (a.guard) event(s, 'block', a.name);
      else {
        const old = a.pos;
        a.pos = Math.max(1, a.pos - B.slip);
        a.path.push(a.pos);
        loss(s, trap.by, a, old - a.pos);
      }
    }
  }
  for (const a of teams) {
    const visited = new Set();
    while (!visited.has(a.pos)) {
      visited.add(a.pos);
      const snake = s.snakes.find((e) => e[0] === a.pos),
        link = snake || B.ladders.find((e) => e[0] === a.pos);
      if (!link) break;
      const x = a.pos;
      a.pos = link[1];
      a.path.push(a.pos);
      if (snake) {
        a.bit = true;
        a.bites++;
        event(s, 'bite', a.name, x - a.pos);
        if (link[2] != null && link[2] !== a.i) loss(s, link[2], a, x - a.pos);
      } else event(s, 'climb', a.name, a.pos - x);
    }
  }
  const swapped = new Set();
  for (const a of teams.slice().sort((a, b) => a.pos - b.pos || a.i - b.i))
    if (a.card?.card === 2) {
      const b = teams[a.card.target];
      if (b.guard) {
        event(s, 'block', b.name);
        continue;
      }
      if (
        swapped.has(a) ||
        swapped.has(b) ||
        b.pos >= B.safe ||
        a.pos >= b.pos ||
        b.pos - a.pos > B.swap
      ) {
        a.hand.push(2);
        continue;
      }
      const d = b.pos - a.pos;
      a.pos += d;
      b.pos -= d;
      swapped.add(a);
      swapped.add(b);
      a.path.push(a.pos);
      b.path.push(b.pos);
      loss(s, a.i, b, d);
    }
  const last = Math.min(...teams.map((a) => a.pos));
  for (const a of teams) {
    if (a.bit || B.mystery.includes(a.pos)) gain(s, a);
    if (s.round % B.bonus === 0 && a.pos === last) gain(s, a);
    delete a.card;
  }
  if (!s.wake && teams.some((a) => a.path.some((x) => x > B.wake))) {
    s.wake = s.round + 2;
    event(s, 'warning', 'Naag Uncle');
  }
  phase(s, 'resolve', B.resolve);
}
function boardTick(s) {
  if (s.phase === 'plan' && s.players.every((p) => !p.active || !p.online || p.lock)) s.left = 0;
  if (s.left) return;
  if (s.phase === 'plan') {
    phase(s, 'lock', 60);
    return;
  }
  if (s.phase === 'lock') {
    resolve(s);
    return;
  }
  const top = Math.max(...s.teams.map((a) => a.pos));
  if (top === 100 || s.round >= B.cap) {
    let tie = s.teams.filter((a) => a.pos === top);
    if (top < 100) {
      const n = Math.min(...tie.map((a) => a.bites));
      tie = tie.filter((a) => a.bites === n);
    }
    for (let i = 0; i < 20 && tie.length > 1; i++) {
      for (const a of tie) a.extra = 1 + rnd(s, 6);
      const high = Math.max(...tie.map((a) => a.extra));
      tie = tie.filter((a) => a.extra === high);
    }
    const champion = tie[rnd(s, tie.length)];
    for (const a of s.teams) a.comeback = a === champion ? a.low : 0;
    finish(s, [champion.name]);
    return;
  }
  if (s.phase === 'resolve' && s.teams.some((a) => a.bit)) phase(s, 'forfeit', B.forfeit);
  else round(s);
}
function arena(s) {
  const list = s.players,
    n = list.length;
  const lead = Math.max(...list.map((p) => p.score)),
    leaders = list.filter((p) => p.score === lead);
  s.crown = s.round > 1 && leaders.length === 1 ? leaders[0].id : '';
  const prev = s.effect;
  s.effect = (rnd(s, prev == null ? 4 : 3) + (prev == null ? 0 : prev + 1)) % 4;
  s.eventAt = A.eventAt + rnd(s, 480);
  s.radius = 1;
  s.hazards = [];
  s.frames = [];
  s.replay = null;
  s.fighters = list.map((p, i) => {
    const a = (2 * Math.PI * i) / n;
    return {
      id: p.id,
      i,
      x: 0.64 * Math.cos(a),
      y: 0.64 * Math.sin(a),
      vx: 0,
      vy: 0,
      dx: 0,
      dy: 0,
      last: s.t,
      cool: 0,
      hit: '',
      hitAt: -1000,
      dead: false,
      ghost: 0,
      charge: null,
    };
  });
  phase(s, 'fight', A.end);
  checkpoint(s);
}
function arenaInput(s, p, m) {
  if (s.phase !== 'fight' || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return false;
  const f = s.fighters.find((x) => x.id === p.id);
  if (!f) return false;
  const d = Math.max(1, Math.hypot(m.x, m.y)),
    x = m.x / d,
    y = m.y / d;
  if (f.dead) {
    if (m.op !== 'ghost' || f.ghost > s.t || s.hazards.length >= A.maxHazards) return false;
    s.hazards.push({
      x: x * s.radius,
      y: y * s.radius,
      by: p.id,
      wind: !!m.wind,
      end: s.t + A.ghost,
    });
    f.ghost = s.t + A.ghost;
    event(s, 'ghost', p.name);
    return true;
  }
  if (!['move', 'press', 'dash'].includes(m.op)) return false;
  f.dx = x;
  f.dy = y;
  if (x || y || m.op !== 'move') f.last = s.t;
  if (m.op === 'press' && s.t >= f.cool && f.charge === null) f.charge = s.t;
  if (m.op === 'dash' && s.t >= f.cool) {
    const strength = A.dash + A.power * clamp((s.t - (f.charge ?? s.t)) / A.charge, 0, 1);
    const a = x || y ? Math.atan2(y, x) : Math.atan2(-f.y, -f.x);
    f.vx = Math.cos(a) * strength;
    f.vy = Math.sin(a) * strength;
    f.cool = s.t + A.cool;
    f.charge = null;
    event(s, 'dash', p.name);
  }
  return true;
}
function arenaTick(s) {
  if (s.phase === 'replay') {
    if (s.left) return;
    if (s.round < A.rounds) {
      round(s);
      return;
    }
    const order = s.players.slice().sort((a, b) => b.score - a.score || b.kos - a.kos);
    finish(
      s,
      order.filter((p) => p.score === order[0].score && p.kos === order[0].kos).map((p) => p.name),
    );
    return;
  }
  const age = A.end - s.left,
    fs = s.fighters,
    elapsed = age - s.eventAt,
    fx = elapsed >= 0 && elapsed < A.duration ? s.effect : -1;
  if (elapsed === -A.warning) event(s, 'warning', A.events[s.effect]);
  s.radius = Math.min(1, s.left / (A.end - A.shrink));
  for (let i = s.hazards.length - 1; i >= 0; i--)
    if (s.hazards[i].end <= s.t) s.hazards.splice(i, 1);
  let remaining = 0;
  for (const f of fs)
    if (!f.dead) {
      remaining++;
      const p = s.players[f.i];
      if (!p.online || s.t - f.last >= A.silence) {
        f.dx = f.dy = 0;
        f.charge = null;
      }
      const friction = fx === 0 ? 0.976 : A.friction,
        walk = fx === 1 ? -A.walk : A.walk;
      f.vx = f.vx * friction + walk * f.dx;
      f.vy = f.vy * friction + walk * f.dy;
      if (
        fx === 3 &&
        Math.abs(f.x - ((elapsed / A.duration) * 2.6 - 1.3)) < 0.15 &&
        Math.abs(f.y) < 0.24
      )
        f.vx = A.maxSpeed;
      for (const h of s.hazards)
        if (h.end > s.t && Math.hypot(f.x - h.x, f.y - h.y) < 0.14) {
          const a = Math.atan2(f.y, f.x);
          f.vx += Math.cos(a) * (h.wind ? 2 : 1.5);
          f.vy += Math.sin(a) * (h.wind ? 2 : 1.5);
          f.hit = h.by;
          f.hitAt = s.t;
          f.hazard = true;
          h.end = s.t;
        }
      const k = Math.max(1, Math.hypot(f.vx, f.vy) / A.maxSpeed);
      f.vx /= k;
      f.vy /= k;
      f.x += f.vx / HZ;
      f.y += f.vy / HZ;
    }
  for (let pass = 0; pass < 3; pass++)
    for (let i = 0; i < fs.length; i++) {
      const a = fs[i];
      if (a.dead) continue;
      for (let j = i + 1; j < fs.length; j++) {
        const b = fs[j];
        if (b.dead) continue;
        let x = b.x - a.x,
          y = b.y - a.y;
        if (x * x + y * y >= 4 * A.r * A.r) continue;
        const d = Math.hypot(x, y);
        if (!d) {
          x = 1;
          y = 0;
        } else {
          x /= d;
          y /= d;
        }
        const overlap = (2 * A.r - d) * 0.501;
        a.x -= x * overlap;
        a.y -= y * overlap;
        b.x += x * overlap;
        b.y += y * overlap;
        const impulse = (a.vx - b.vx) * x + (a.vy - b.vy) * y;
        if (impulse <= 0 || age < A.shield) continue;
        const from = a.vx * x + a.vy * y > -(b.vx * x + b.vy * y) ? a : b,
          to = from === a ? b : a;
        if (impulse > 0.18) {
          to.hit = from.id;
          to.hitAt = s.t;
          to.hazard = false;
        }
        a.vx -= x * impulse;
        a.vy -= y * impulse;
        b.vx += x * impulse;
        b.vy += y * impulse;
      }
    }
  if (age % 6 === 0) {
    s.frames.push(fs.map((f) => [f.x, f.y, f.dead]));
    if (s.frames.length > 16) s.frames.shift();
  }
  let fallen = 0;
  for (const f of fs)
    if (!f.dead) {
      const r = Math.hypot(f.x, f.y);
      const speed = Math.hypot(f.vx, f.vy);
      if (speed > A.maxSpeed) {
        f.vx *= A.maxSpeed / speed;
        f.vy *= A.maxSpeed / speed;
      }
      if (age < A.shield && r > 1) {
        f.x /= r;
        f.y /= r;
        continue;
      }
      if (r < s.radius && s.t - f.last < A.idle && s.left > 0) continue;
      f.dead = true;
      f.fell = s.t;
      f.ghost = s.t + A.ghost;
      fallen++;
    }
  for (const f of fs)
    if (f.dead && !f.place) {
      f.place = remaining - fallen + 1;
      const p = s.players[f.i];
      p.score += fs.length - f.place;
      if (remaining === fs.length) p.first++;
      const hitter = s.t - f.hitAt <= A.memory ? s.players.find((q) => q.id === f.hit) : null;
      if (hitter) {
        if (f.hazard) {
          hitter.ghost++;
          hitter.score += A.assist;
        } else {
          hitter.kos++;
          hitter.score += A.ko + (s.crown === p.id ? A.bonus : 0);
        }
      }
      event(s, 'ko', p.name, f.place, hitter?.name || '');
    }
  if (remaining - fallen <= 1 || !s.left) {
    for (const f of fs)
      if (!f.dead) {
        f.place = 1;
        s.players[f.i].score += fs.length - 1;
      }
    s.replay = s.frames;
    phase(s, 'replay', 180);
  }
}
const lines = {
  ko: [
    'Wah ji wah! {player} ki flight nikal gayi',
    '{player} ki flight nikal gayi • Kya baat hai',
    'Dekho dekho! {player} ki flight nikal gayi',
    '{player} ki flight nikal gayi • Arey waah',
    'Suno ji! {player} ki flight nikal gayi',
    '{player} ki flight nikal gayi • Mela garam',
    'Taaliyan! {player} ki flight nikal gayi',
    '{player} ki flight nikal gayi • Dil thaam lo',
    'Oho! {player} ki flight nikal gayi',
    '{player} ki flight nikal gayi • Kya scene hai',
    'Balle balle! {player} ki flight nikal gayi',
    '{player} ki flight nikal gayi • Aha',
    'Ab aaya maza! {player} ki flight nikal gayi',
    '{player} ki flight nikal gayi • Kamaal ho gaya',
    'Ek number! {player} ki flight nikal gayi',
  ],
  winner: [
    'Wah ji wah! {team} ne mela jeet liya',
    '{team} ne mela jeet liya • Kya baat hai',
    'Dekho dekho! {team} ne mela jeet liya',
    '{team} ne mela jeet liya • Arey waah',
    'Suno ji! {team} ne mela jeet liya',
    '{team} ne mela jeet liya • Mela garam',
    'Taaliyan! {team} ne mela jeet liya',
    '{team} ne mela jeet liya • Dil thaam lo',
    'Oho! {team} ne mela jeet liya',
    '{team} ne mela jeet liya • Kya scene hai',
    'Balle balle! {team} ne mela jeet liya',
    '{team} ne mela jeet liya • Aha',
    'Ab aaya maza! {team} ne mela jeet liya',
    '{team} ne mela jeet liya • Kamaal ho gaya',
    'Ek number! {team} ne mela jeet liya',
  ],
  edit: [
    'Wah ji wah! {team} ne chaal badli',
    '{team} ne chaal badli • Kya baat hai',
    'Dekho dekho! {team} ne chaal badli',
    '{team} ne chaal badli • Arey waah',
    'Suno ji! {team} ne chaal badli',
    '{team} ne chaal badli • Mela garam',
    'Taaliyan! {team} ne chaal badli',
    '{team} ne chaal badli • Dil thaam lo',
    'Oho! {team} ne chaal badli',
    '{team} ne chaal badli • Kya scene hai',
    'Balle balle! {team} ne chaal badli',
    '{team} ne chaal badli • Aha',
    'Ab aaya maza! {team} ne chaal badli',
    '{team} ne chaal badli • Kamaal ho gaya',
    'Ek number! {team} ne chaal badli',
  ],
  dash: [
    'Wah ji wah! {player} ka rocket dhakka',
    '{player} ka rocket dhakka • Kya baat hai',
    'Dekho dekho! {player} ka rocket dhakka',
    '{player} ka rocket dhakka • Arey waah',
    'Suno ji! {player} ka rocket dhakka',
    '{player} ka rocket dhakka • Mela garam',
    'Taaliyan! {player} ka rocket dhakka',
    '{player} ka rocket dhakka • Dil thaam lo',
    'Oho! {player} ka rocket dhakka',
    '{player} ka rocket dhakka • Kya scene hai',
    'Balle balle! {player} ka rocket dhakka',
    '{player} ka rocket dhakka • Aha',
    'Ab aaya maza! {player} ka rocket dhakka',
    '{player} ka rocket dhakka • Kamaal ho gaya',
    'Ek number! {player} ka rocket dhakka',
  ],
  bite: [
    'Wah ji wah! {team} ko Naag Uncle ne pakda',
    '{team} ko Naag Uncle ne pakda • Kya baat hai',
    'Dekho dekho! {team} ko Naag Uncle ne pakda',
    '{team} ko Naag Uncle ne pakda • Arey waah',
    'Suno ji! {team} ko Naag Uncle ne pakda',
    '{team} ko Naag Uncle ne pakda • Mela garam',
    'Taaliyan! {team} ko Naag Uncle ne pakda',
    '{team} ko Naag Uncle ne pakda • Dil thaam lo',
    'Oho! {team} ko Naag Uncle ne pakda',
    '{team} ko Naag Uncle ne pakda • Kya scene hai',
    'Balle balle! {team} ko Naag Uncle ne pakda',
    '{team} ko Naag Uncle ne pakda • Aha',
    'Ab aaya maza! {team} ko Naag Uncle ne pakda',
    '{team} ko Naag Uncle ne pakda • Kamaal ho gaya',
    'Ek number! {team} ko Naag Uncle ne pakda',
  ],
  climb: [
    'Wah ji wah! {team} ki express seedhi',
    '{team} ki express seedhi • Kya baat hai',
    'Dekho dekho! {team} ki express seedhi',
    '{team} ki express seedhi • Arey waah',
    'Suno ji! {team} ki express seedhi',
    '{team} ki express seedhi • Mela garam',
    'Taaliyan! {team} ki express seedhi',
    '{team} ki express seedhi • Dil thaam lo',
    'Oho! {team} ki express seedhi',
    '{team} ki express seedhi • Kya scene hai',
    'Balle balle! {team} ki express seedhi',
    '{team} ki express seedhi • Aha',
    'Ab aaya maza! {team} ki express seedhi',
    '{team} ki express seedhi • Kamaal ho gaya',
    'Ek number! {team} ki express seedhi',
  ],
  traitor: [
    'Wah ji wah! {team} ki chaal, {player} ka nuksaan',
    '{team} ki chaal, {player} ka nuksaan • Kya baat hai',
    'Dekho dekho! {team} ki chaal, {player} ka nuksaan',
    '{team} ki chaal, {player} ka nuksaan • Arey waah',
    'Suno ji! {team} ki chaal, {player} ka nuksaan',
    '{team} ki chaal, {player} ka nuksaan • Mela garam',
    'Taaliyan! {team} ki chaal, {player} ka nuksaan',
    '{team} ki chaal, {player} ka nuksaan • Dil thaam lo',
    'Oho! {team} ki chaal, {player} ka nuksaan',
    '{team} ki chaal, {player} ka nuksaan • Kya scene hai',
    'Balle balle! {team} ki chaal, {player} ka nuksaan',
    '{team} ki chaal, {player} ka nuksaan • Aha',
    'Ab aaya maza! {team} ki chaal, {player} ka nuksaan',
    '{team} ki chaal, {player} ka nuksaan • Kamaal ho gaya',
    'Ek number! {team} ki chaal, {player} ka nuksaan',
  ],
  warning: [
    'Wah ji wah! {player} aa raha hai',
    '{player} aa raha hai • Kya baat hai',
    'Dekho dekho! {player} aa raha hai',
    '{player} aa raha hai • Arey waah',
    'Suno ji! {player} aa raha hai',
    '{player} aa raha hai • Mela garam',
    'Taaliyan! {player} aa raha hai',
    '{player} aa raha hai • Dil thaam lo',
    'Oho! {player} aa raha hai',
    '{player} aa raha hai • Kya scene hai',
    'Balle balle! {player} aa raha hai',
    '{player} aa raha hai • Aha',
    'Ab aaya maza! {player} aa raha hai',
    '{player} aa raha hai • Kamaal ho gaya',
    'Ek number! {player} aa raha hai',
  ],
  wake: [
    'Wah ji wah! {player} jaag gaye',
    '{player} jaag gaye • Kya baat hai',
    'Dekho dekho! {player} jaag gaye',
    '{player} jaag gaye • Arey waah',
    'Suno ji! {player} jaag gaye',
    '{player} jaag gaye • Mela garam',
    'Taaliyan! {player} jaag gaye',
    '{player} jaag gaye • Dil thaam lo',
    'Oho! {player} jaag gaye',
    '{player} jaag gaye • Kya scene hai',
    'Balle balle! {player} jaag gaye',
    '{player} jaag gaye • Aha',
    'Ab aaya maza! {player} jaag gaye',
    '{player} jaag gaye • Kamaal ho gaya',
    'Ek number! {player} jaag gaye',
  ],
  ghost: [
    'Wah ji wah! {player} ka bhoot laut aaya',
    '{player} ka bhoot laut aaya • Kya baat hai',
    'Dekho dekho! {player} ka bhoot laut aaya',
    '{player} ka bhoot laut aaya • Arey waah',
    'Suno ji! {player} ka bhoot laut aaya',
    '{player} ka bhoot laut aaya • Mela garam',
    'Taaliyan! {player} ka bhoot laut aaya',
    '{player} ka bhoot laut aaya • Dil thaam lo',
    'Oho! {player} ka bhoot laut aaya',
    '{player} ka bhoot laut aaya • Kya scene hai',
    'Balle balle! {player} ka bhoot laut aaya',
    '{player} ka bhoot laut aaya • Aha',
    'Ab aaya maza! {player} ka bhoot laut aaya',
    '{player} ka bhoot laut aaya • Kamaal ho gaya',
    'Ek number! {player} ka bhoot laut aaya',
  ],
  block: [
    'Wah ji wah! {team} ki Dhaal ne bacha liya',
    '{team} ki Dhaal ne bacha liya • Kya baat hai',
    'Dekho dekho! {team} ki Dhaal ne bacha liya',
    '{team} ki Dhaal ne bacha liya • Arey waah',
    'Suno ji! {team} ki Dhaal ne bacha liya',
    '{team} ki Dhaal ne bacha liya • Mela garam',
    'Taaliyan! {team} ki Dhaal ne bacha liya',
    '{team} ki Dhaal ne bacha liya • Dil thaam lo',
    'Oho! {team} ki Dhaal ne bacha liya',
    '{team} ki Dhaal ne bacha liya • Kya scene hai',
    'Balle balle! {team} ki Dhaal ne bacha liya',
    '{team} ki Dhaal ne bacha liya • Aha',
    'Ab aaya maza! {team} ki Dhaal ne bacha liya',
    '{team} ki Dhaal ne bacha liya • Kamaal ho gaya',
    'Ek number! {team} ki Dhaal ne bacha liya',
  ],
};
const classics = [
  ['Quiz Show', '2–499 · 10–15 min · Quick thinking'],
  ['Balderdash', '3–499 · 10–15 min · Bluffing'],
  ['Family Feud', '4–499 · 15–20 min · Teams'],
  ['Speed Draw', '3–499 · 10–15 min · Drawing'],
  ['Guess the Colleague', '5–499 · 10–15 min · Prepared facts'],
  ['Christmas & Bible Quiz', '2–499 · 10–15 min · Festive'],
  ['Quick Bell', '2–16 · 3–5 min · Reflexes'],
  ['Punchline Club', '3–12 · 5–10 min · Writing'],
  ['Blackjack', '1–5 · 5 min · Cards'],
  ['Four in a Row', '2 · 5 min · Tactics'],
  ['Crazy Eights', '2–8 · 5–10 min · Cards'],
];
const canvas = document.querySelector('canvas'),
  g = canvas.getContext('2d'),
  pi = Math.PI;
const ink = '#201333',
  cream = '#fff3cb',
  gold = '#ffca46',
  pink = '#ff527c',
  leaf = '#73e4ae',
  aqua = '#67e0ff';
const paint = [pink, aqua, gold, leaf, '#c4a3ff', '#ff895b'],
  symbols = ['♥', '◆', '★', '♣', '✿'];
const photos = new Map();
let time = 0,
  quiet = matchMedia('(prefers-reduced-motion: reduce)').matches;
function fill(c) {
  g.fillStyle = c;
  g.fill();
}
function box(x, y, w, h, r, c, b = '', n = 3) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  fill(c);
  if (b) {
    g.strokeStyle = b;
    g.lineWidth = n;
    g.stroke();
  }
}
function oval(x, y, w, h, c) {
  g.beginPath();
  g.ellipse(x, y, Math.abs(w), Math.abs(h), 0, 0, 2 * pi);
  fill(c);
}
function label(s, x, y, z = 24, c = cream, max = 1200, align = 'center') {
  g.fillStyle = c;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.font = '900 ' + z + 'px Trebuchet MS, system-ui, sans-serif';
  g.fillText(s, x, y, max);
}
function path(points, c, n) {
  g.strokeStyle = c;
  g.lineWidth = n;
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  for (const [x, y] of points) g.lineTo(x, y);
  g.stroke();
}
function grad(y, h, ...colors) {
  const a = g.createLinearGradient(0, y, 0, y + h);
  colors.forEach((c, i) => a.addColorStop(i / (colors.length - 1), c));
  return a;
}
function stage(sky) {
  g.fillStyle = sky
    ? grad(0, 720, '#313378', '#5f74ce', '#ffb483')
    : grad(0, 720, '#170e35', '#462054', '#932e60');
  g.fillRect(-20, -20, 1320, 760);
  for (let i = 0; i < 105; i++) {
    const x = (i * 731) % 1300,
      y = (i * 167) % 601;
    oval(x, y, 1.6, 1.6, '#ffefc788');
  }
  if (sky) {
    oval(1040, 158, 92, 92, '#fff6c1');
    for (let i = 0; i < 18; i++) {
      const x = ((time * 14 + i * 327) % 1640) - 160,
        y = 130 + ((i * 141) % 640);
      for (let j = -1; j <= 1; j++) oval(x + j * 52, y + Math.abs(j) * 19, 74, 44, '#fff3cd38');
    }
  } else {
    for (let i = 0; i < 6; i++) {
      const x = i * 262 - 20,
        y = 510 + (i % 2) * 53;
      for (let k = 0; k < 8; k++) {
        g.beginPath();
        g.moveTo(x, y - 142);
        g.lineTo(x - 155 + k * 39, y);
        g.lineTo(x - 116 + k * 39, y);
        fill(k % 2 ? '#552047' : '#6f2654');
      }
      box(x - 154, y, 310, 260, 0, '#331538');
      for (let k = 0; k < 4; k++) oval(x - 90 + 55 * k, y + 20, 6, 8, gold);
    }
  }
  for (let i = 0; i < 4; i++) {
    const points = [];
    for (let j = 0; j <= 14; j++) {
      const x = i * 320 + (j * 320) / 14,
        y = -6 + Math.sin((j * pi) / 14) * 54;
      points.push([x, y]);
    }
    path(points, ink, 4);
    points.forEach(([x, y], k) => {
      const c = [gold, cream, pink, aqua][k % 4];
      oval(x, y + 5, 13, 14, c + '22');
      oval(x, y + 5, 5, 7, c);
    });
  }
}
function jelly(x, y, r, i, id = '', big = false) {
  const col = paint[i % paint.length],
    bounce = quiet ? 0 : Math.sin(time * 5 + i * 3) * 0.08;
  g.save();
  g.translate(x, y);
  g.scale(r * (1 - bounce), r * (1 + bounce));
  oval(0, 0.88, 0.98, 0.21, '#25153855');
  oval(-0.48, 0.75, 0.39, 0.26, ink);
  oval(0.48, 0.75, 0.39, 0.26, ink);
  oval(0, 0, 1.04, 1.01, ink);
  oval(0, 0, 0.94, 0.92, col);
  oval(-0.3, -0.61, 0.28, 0.115, '#ffffff88');
  const pic = photos.get(id);
  if (big) g.scale(1.45, 1.45);
  if (pic?.naturalWidth) {
    g.save();
    g.beginPath();
    g.arc(0, 0, 0.74, 0, 2 * pi);
    g.clip();
    g.drawImage(pic, -0.74, -0.74, 1.48, 1.48);
    g.restore();
  } else {
    for (const k of [-1, 1]) {
      oval(0.32 * k, -0.12, 0.123, 0.2, ink);
      oval(0.32 * k + 0.03, -0.19, 0.045, 0.066, 'white');
      oval(0.57 * k, 0.19, 0.15, 0.08, '#b12e5c77');
    }
    path(
      [
        [-0.19, 0.24],
        [0, 0.35],
        [0.19, 0.24],
      ],
      ink,
      0.08,
    );
  }
  g.restore();
}
function naag(x, y, r, hungry, focus = 0) {
  g.save();
  g.translate(x, y);
  g.scale(r / 100, r / 100);
  g.rotate(quiet ? 0 : Math.sin(time * 1.75) * 0.07);
  const body = [];
  for (let j = 0; j <= 60; j++) {
    const u = j / 60;
    body.push([Math.sin(u * 7) * 78, 224 - u * 210]);
  }
  path(body, ink, 59);
  path(body, '#1a976a', 49);
  for (let i = 0; i < 60; i += 4) oval(...body[i], 8, 5, '#98f591');
  if (hungry) oval(...body[59 - (Math.floor(time * 28) % 59)], 40, 37, leaf);
  oval(0, 0, 103, 89, ink);
  oval(0, -3, 96, 81, '#55d98b');
  oval(0, 20, 81, 53, '#e6ee91');
  for (const k of [-1, 1]) {
    oval(43 * k, -33, 36, 38, ink);
    oval(43 * k, -33, 31, 33, cream);
    oval(43 * k + focus * 9, -27, 14, 20, ink);
    oval(43 * k + focus * 9 + 4, -35, 5, 7, 'white');
    path(
      [
        [k * 22, -60],
        [k * 65, hungry ? -72 : -84],
      ],
      ink,
      10,
    );
  }
  if (hungry) oval(0, 32, 63, 33, '#651d44');
  else
    path(
      [
        [-57, 21],
        [0, 37],
        [57, 21],
      ],
      ink,
      7,
    );
  for (const k of [-1, 1])
    path(
      [
        [k * 40, 19],
        [k * 36, 40],
        [k * 31, 19],
      ],
      'white',
      6,
    );
  path(
    [
      [0, 42],
      [0, 76],
      [-13, 91],
    ],
    pink,
    7,
  );
  path(
    [
      [0, 76],
      [13, 91],
    ],
    pink,
    7,
  );
  oval(0, -83, 55, 14, ink);
  box(-36, -132, 72, 52, 15, ink);
  box(-36, -105, 72, 12, 2, gold);
  g.restore();
}
function plate(x, y, r) {
  g.save();
  g.translate(x, y);
  g.scale(r, r * 0.69);
  oval(0, 0.07, 1.04, 1.05, '#21153899');
  oval(0, 0.03, 1.04, 1.04, grad(-1, 2, '#fffceb', '#49567a', '#dfeefd', '#4b415e'));
  oval(0, 0, 1, 1, grad(-1, 2, '#606f8e', '#fef3cf', '#93a1bd', '#ebeafb'));
  for (let j = 0; j < 48; j++) {
    g.rotate(pi / 24);
    oval(0, -0.94, 0.048, 0.032, j % 2 ? '#fff8e2' : '#7281a1');
  }
  oval(0, 0, 0.89, 0.89, '#625d7b');
  oval(0, 0, 0.875, 0.875, grad(-0.9, 1.8, '#e7effe', '#acb1c8', '#fff2d5'));
  for (let i = 0; i < 48; i++) {
    g.rotate(pi / 24);
    path(
      [
        [0, -0.28],
        [0.035, -0.46],
        [0, -0.79],
        [-0.035, -0.46],
        [0, -0.28],
      ],
      '#67618c33',
      0.006,
    );
  }
  oval(0, 0, 0.24, 0.24, '#fff6db55');
  g.restore();
}
function lobby(v) {
  stage(false);
  label('THE  MIDNIGHT  MELA', 640, 100, 24, gold);
  label('Pick your mischief', 640, 161, 66);
  for (let i = 0; i < 2; i++) {
    const x = 344 + 592 * i,
      sel = v.game === i;
    g.save();
    g.translate(x, 387 + (sel ? Math.sin(time * 3) * 5 : 7));
    g.rotate(i ? 0.025 : -0.025);
    box(-273, -162, 546, 338, 35, ink);
    box(-273, -175, 546, 338, 35, i ? '#25518b' : '#8e2857', sel ? gold : '#ffffff44', sel ? 8 : 3);
    g.save();
    g.beginPath();
    g.roundRect(-266, -169, 532, 241, 28);
    g.clip();
    if (i) {
      plate(0, -21, 163);
      jelly(-63, -44, 51, 2);
      jelly(61, -57 - Math.abs(Math.sin(time * 2)) * 32, 48, 0);
      label('✷', -6, -84, 53, cream);
    } else {
      for (let j = 0; j < 30; j++)
        box(
          -210 + (j % 6) * 70,
          -176 + Math.floor(j / 6) * 53,
          68,
          51,
          6,
          j % 2 ? '#ac3b62' : '#762450',
        );
      naag(-8, -45, 84, Math.sin(time * 2) > 0.5, 0.5);
      label('⚄', 142, -66, 100, gold);
    }
    g.restore();
    box(-255, 48, 510, 98, 22, ink);
    label(i ? 'Dhakka Mukki' : 'Saanp Seedhi Sabotage', 0, 80, 35, cream, 483);
    label(
      i ? '3–24   /   5 rounds   /   Action' : '4–24   /   8–14 min   /   Strategy',
      0,
      119,
      20,
      i ? aqua : gold,
    );
    if (sel) {
      box(-234, -151, 88, 38, 16, gold);
      label('PICK', -190, -131, 18, ink);
    }
    g.restore();
  }
  if (v.classic >= 0) {
    box(48, 189, 1184, 387, 38, ink, gold, 4);
    for (let i = -1; i <= 1; i++) {
      const idx = (v.classic + i + 11) % 11,
        x = 640 + 380 * i;
      box(x - 176, 221, 352, 321, 32, i ? '#44265b' : '#8e2857', i ? '#fff3cb44' : gold, 5);
      jelly(x, 335 + Math.sin(time * 2 + i) * 14, 66, idx);
      label(classics[idx][0], x, 446, 29, cream, 312);
      label(classics[idx][1], x, 493, 19, gold, 314);
    }
  }
  const list = v.players.filter((p) => p.online),
    n = list.length;
  list.forEach((p, i) => {
    const x = 640 + (i - (n - 1) / 2) * Math.min(132, 1170 / n),
      y = 620 - (p.emote > v.t ? 24 : 0);
    jelly(x, y, Math.min(32, 510 / n), i, p.id);
    label(
      (v.leader === p.id ? '♛ ' : '') + p.name,
      x,
      671 + (i % 2 && n > 12 ? 20 : 0),
      18,
      cream,
      Math.min(125, 1150 / n),
    );
  });
  if (!n) label('Scan the room QR to take the stage', 640, 635, 32);
}
function xy(z) {
  const j = Math.floor((z - 1) / 10),
    i = (z - 1) % 10;
  return [416 + ((j % 2 ? 9 - i : i) - 4.5) * (67 - j * 0.7), 621 - j * 58];
}
function boardScene(v) {
  stage(false);
  box(62, 60, 710, 603, 23, '#6c2941', gold, 5);
  for (let i = 1; i <= 100; i++) {
    const [x, y] = xy(i);
    box(x - 29, y - 26, 58, 54, 7, '#421930');
    box(
      x - 29,
      y - 28,
      58,
      50,
      7,
      i === 100 ? gold : B.mystery.includes(i) ? '#bb8dff' : i % 2 ? '#ffe7ac' : '#f6b171',
    );
    label(i, x, y - 2, 21, ink);
  }
  for (const [a, b] of B.ladders) {
    const [x, y] = xy(a),
      [w, h] = xy(b);
    for (const j of [-6, 6])
      path(
        [
          [x + j, y],
          [w + j, h],
        ],
        '#814325',
        5,
      );
    for (let u = 0.1; u < 1; u += 0.14)
      path(
        [
          [x + (w - x) * u - 7, y + (h - y) * u],
          [x + (w - x) * u + 7, y + (h - y) * u],
        ],
        '#d57926',
        5,
      );
  }
  for (const [a, b] of v.snakes) {
    const [x, y] = xy(a),
      [w, h] = xy(b),
      pts = [];
    for (let i = 0; i <= 36; i++)
      pts.push([x + ((w - x) * i) / 36 + Math.sin((i * pi) / 9) * 17, y + ((h - y) * i) / 36]);
    path(pts, ink, 14);
    path(pts, '#149870', 10);
    oval(x, y, 17, 12, '#086147');
    for (const k of [-6, 6]) oval(x + k, y - 3, 3, 4, 'white');
  }
  for (const trap of v.traps) {
    const [x, y] = xy(trap.x);
    label('☾', x, y, 40, ink);
  }
  const age = v.phase === 'resolve' ? B.resolve - v.left : 1e5;
  v.teams.forEach((a, i) => {
    const points = [a.from, ...a.path],
      u = clamp((age - 70 - i * 18) / 135, 0, points.length - 1);
    const p = xy(points[Math.floor(u)]),
      q = xy(points[Math.ceil(u)]),
      t = u % 1;
    const group = v.teams.filter((b) => b.pos === a.pos),
      slot = group.indexOf(a),
      small = group.length > 1;
    const x = p[0] + (q[0] - p[0]) * t + (small ? ((slot % 3) - 1) * 18 : 0),
      y =
        p[1] +
        (q[1] - p[1]) * t -
        (small ? 12 - Math.floor(slot / 3) * 22 : 4) -
        Math.sin(t * pi) * 22;
    oval(x, y, small ? 11 : 21, small ? 11 : 21, ink);
    oval(x, y, small ? 10 : 18, small ? 10 : 18, paint[i]);
    label(symbols[i], x, y, small ? 15 : 24, ink);
  });
  naag(1015, 221, 107, v.teams.some((a) => a.bit) && age < 500, -0.8);
  box(795, 355, 438, 299, 27, ink, gold);
  label('RAAT KA MELA    /    ' + v.round + '  OF  20', 1014, 389, 21, gold);
  v.teams.forEach((a, i) => {
    const y = 437 + i * 43;
    label(symbols[i] + '  ' + a.name, 828, y, 26, paint[i], 168, 'left');
    label(a.dice.join(' · '), 1062, y, 24, cream);
    label(a.pos, 1180, y, 30, gold);
  });
}
function arenaScene(v) {
  stage(true);
  const age = A.end - v.left,
    delta = age - v.eventAt,
    fx = delta >= 0 && delta < A.duration ? v.effect : -1;
  const r = 434 * v.radius,
    cx = 640,
    cy = 361;
  plate(cx, cy, Math.max(r, 1));
  for (let i = 0; i < 19; i++) {
    const a = (i * 2 * pi) / 19,
      k = 1.04 + (1 - v.radius) * (((i * 11) % 9) / 8);
    const x = cx + Math.cos(a) * r * k,
      y = cy + Math.sin(a) * r * k * 0.69 + (1 - v.radius) * i * 14;
    oval(x, y, 22, 14, '#d77d33');
    oval(x, y - 3, 22, 14, '#ffe196');
    path(
      [
        [x - 6, y - 12],
        [x + 3, y],
        [x, y + 7],
      ],
      '#ad632c',
      2,
    );
  }
  if (fx === 0) oval(cx, cy, r * 0.88, r * 0.58, '#4bb45599');
  if (fx === 3) {
    const x = cx + ((delta / A.duration) * 2.6 - 1.3) * 434;
    oval(x, cy, 67, 55, cream);
    oval(x, cy + 15, 46, 26, pink);
    for (const k of [-1, 1]) {
      oval(x + k * 33, cy - 19, 13, 15, ink);
      path(
        [
          [x + k * 47, cy - 26],
          [x + k * 71, cy - 58],
        ],
        cream,
        12,
      );
    }
  }
  for (const h of v.hazards)
    label(h.wind ? '≋' : '☾', cx + h.x * 434, cy + h.y * 300, 46, '#79244a');
  const replay =
    v.phase === 'replay'
      ? v.replay?.[
          Math.min(v.replay.length - 1, Math.floor(((180 - v.left) * v.replay.length) / 180))
        ]
      : null;
  const labels = [];
  for (const f of v.fighters) {
    const frame = replay?.[f.i];
    if (!frame && f.dead && v.t - f.fell < 52) {
      const k = quiet ? 0 : (v.t - f.fell) / 52;
      jelly(
        cx + f.x * 434 * (1 + 0.25 * k),
        cy + f.y * 300 * (1 + 0.2 * k) + k * k * 135 - Math.sin(k * pi) * 74,
        25 * (1 - k),
        f.i,
        f.id,
      );
      continue;
    }
    if (frame ? frame[2] : f.dead) continue;
    const x = cx + (frame ? frame[0] : f.x) * 434,
      y = cy + (frame ? frame[1] : f.y) * 300;
    jelly(x, y, 24, f.i, f.id, fx === 2);
    if (age < A.shield) {
      oval(x, y - 68, 16, 16, ink);
      label(f.i + 1, x, y - 68, 18, gold);
    }
    labels.push({ x, y, f });
  }
  const placed = [];
  for (const { x, y, f } of labels) {
    let ty = y - 43;
    for (let i = 0; i < 24; i++) {
      if (
        !placed.some((q) => Math.abs(q.x - x) < 115 && Math.abs(q.ty - ty) < 29) &&
        !labels.some((q) => Math.abs(q.x - x) < 75 && Math.abs(q.y - ty) < 38) &&
        ty > 90
      )
        break;
      ty = y + (i % 2 ? 1 : -1) * (43 + 30 * (1 + (i >> 1)));
    }
    ty = clamp(ty, 75, 650);
    placed.push({ x, ty });
    if (Math.abs(ty - y) > 47)
      path(
        [
          [x, y + Math.sign(ty - y) * 25],
          [x, ty],
        ],
        ink,
        2,
      );
    box(x - 55, ty - 13, 110, 26, 9, ink);
    label(
      (f.id === v.crown ? '♛ ' : '') + (age < 120 ? f.i + 1 + ' ' : '') + v.players[f.i].name,
      x,
      ty,
      17,
      cream,
      100,
    );
  }
  box(26, 78, 222, 58, 22, ink);
  label('ROUND ' + v.round + ' / 5', 137, 107, 24, gold);
  if (delta >= -120 && delta < A.duration) label(A.events[v.effect], 640, 90, 35, cream);
  if (replay) label('SLOW MO', 640, 142, 31, gold);
}
let seen = -1,
  until = 0,
  caption = '',
  lastLine = {},
  impact = '',
  sound = null,
  muted = true,
  freeze = 0;
function beep(type) {
  if (!sound || muted) return;
  const o = sound.createOscillator(),
    gain = sound.createGain(),
    t = sound.currentTime;
  o.frequency.value = type === 'ko' ? 145 : 360;
  o.frequency.exponentialRampToValueAtTime(type === 'bite' || type === 'ko' ? 55 : 690, t + 0.16);
  gain.gain.value = 0.075;
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
  o.connect(gain);
  gain.connect(sound.destination);
  o.start();
  o.stop(t + 0.2);
}
function direct(v, now) {
  const e = v.events.at(-1);
  if (!e) {
    seen = -1;
    caption = '';
    until = 0;
    return;
  }
  if (seen === e.id) return;
  seen = e.id;
  let n = e.line;
  if (n === lastLine[e.type]) n = (n + 1) % 15;
  lastLine[e.type] = n;
  caption =
    (v.mode === 'college' ? 'Campus live  •  ' : '') +
    lines[e.type][n].replaceAll('{team}', () => e.by || e.who).replaceAll('{player}', () => e.who);
  until = now + 2000;
  impact = e.type;
  freeze = quiet ? 0 : now + 80;
  beep(e.type);
}
function banner(msg, y = 687, col = gold) {
  box(182, y - 29, 916, 58, 24, ink, col, 2);
  label(msg, 640, y, 29, col, 870);
}
function endScreen(v) {
  stage(false);
  label('WINNER', 640, 107, 25, gold);
  label(v.winners.join('  +  ') || 'Match complete', 640, 180, 66, cream, 1070);
  const list = v.game ? v.players : v.teams;
  const top = (field) => list.slice().sort((a, b) => (b[field] || 0) - (a[field] || 0))[0];
  const cards = v.game
    ? [
        ['Knockout King', 'kos'],
        ['Kismat Kharab', 'first'],
        ['Ghost of the Night', 'ghost'],
      ]
    : [
        ['Sabse Bada Gaddar', 'loss'],
        ['Kismat Kharab', 'bites'],
        ['Comeback King', 'comeback'],
      ];
  cards.forEach(([title, key], i) => {
    const x = 273 + i * 367,
      p = top(key);
    box(x - 170, 258, 340, 246, 25, ink, paint[i], 4);
    jelly(x, 326, 43, i);
    label(title, x, 405, 26, paint[i], 320);
    label(p?.[key] ? p.name : '—', x, 455, 31, cream, 295);
  });
  if (!v.game && v.best) {
    const b = v.best,
      u = (time / 3) % 1;
    label('REPLAY    ' + b.by + '  →  ' + b.victim + '   −' + b.num, 640, 554, 28, gold);
    path(
      [
        [420, 615],
        [860, 615],
      ],
      cream,
      6,
    );
    jelly(860 - 440 * u, 615, 27, 0);
  } else
    label(
      list
        .slice()
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map((p) => p.name + ' ' + p.score)
        .join('     '),
      640,
      586,
      27,
      gold,
      1100,
    );
}
function render(v, now) {
  direct(v, now);
  if (now < freeze) return;
  time = quiet ? 0 : now / 1000;
  g.save();
  if (!quiet && until - now > 1760) g.translate(Math.sin(now * 0.08) * 4, Math.cos(now * 0.05) * 3);
  if (v.phase === 'menu') lobby(v);
  else if (v.phase === 'tutorial') {
    stage(!!v.game);
    label('PRACTICE   /   ' + Math.ceil(v.left / 60), 640, 114, 25, gold);
    label(v.game ? 'Hold, aim, Dhakka!' : 'Shake or tap to roll', 640, 190, 55);
    if (v.game) {
      plate(640, 410, 237);
      jelly(520 + Math.sin(time * 4) * 55, 383, 66, 1);
      jelly(745, 362, 65, 2);
    } else naag(640, 361, 105, true);
    for (let i = 0; i < v.players.length; i++)
      if (v.players[i].emote > v.t) jelly(135 + (i % 12) * 90, 548 - (i % 3) * 42, 28, i);
    banner(
      v.game
        ? 'Last one standing scores most. Ghosts can still steal a KO!'
        : 'Vote for a card, then lock. First team to 100 wins.',
    );
  } else if (v.phase === 'awards') endScreen(v);
  else {
    if (v.game) arenaScene(v);
    else boardScene(v);
    box(860, 55, 344, 53, 22, ink);
    label(v.phase.toUpperCase() + '    ' + Math.ceil(v.left / 60) + 's', 1032, 80, 25, gold);
    if (v.phase === 'forfeit')
      banner(
        ['Hiss chorus!', 'Filmi dialogue!', '5 second dance!'][v.round % 3] +
          '   /   Optional · Skip anytime',
      );
    else if (v.phase === 'resolve') {
      const a = v.teams[Math.floor(((B.resolve - v.left) / B.resolve) * v.teams.length)];
      if (a)
        banner(a.name + '   ' + a.dice.join(' + ') + '   •   ' + [a.from, ...a.path].join(' → '));
    }
  }
  if (now < until) {
    if (!quiet)
      for (let i = 0; i < 54; i++)
        box(
          (i * 149) % 1280,
          ((now + 700 * i - until) * 0.45 + 2000) % 740,
          7,
          13,
          1,
          paint[i % 6],
        );
    banner(caption, impact === 'traitor' ? 330 : 687, impact === 'traitor' ? pink : cream);
  }
  if (v.paused && v.phase !== 'menu') banner('Paused • waiting for players', 340);
  g.restore();
}
const $ = (id) => document.getElementById(id),
  role = location.hash.slice(1),
  phone = role === 'phone',
  host = role === 'tv' || role === 'operator',
  demo = !phone && !host;
const pad = $('controls'),
  manage = $('manage');
let model,
  world,
  seq = 0,
  lastUI = '',
  stickX = 0,
  stickY = 0,
  sendAt = 0,
  holding = false,
  activeId = 'p0',
  lastPacket = 0,
  wake;
let samples = [],
  selected = -1,
  head = 0,
  flash = 0;
document.body.className = phone
  ? 'phone'
  : role === 'operator'
    ? 'operator'
    : host
      ? 'host'
      : 'demo';
function send(op, data = {}) {
  if (!model) return;
  const m = { op, ...data, seq: ++seq, matchId: model.matchId, roundId: model.roundId };
  if (demo) {
    if (
      !input(world, activeId, m) &&
      ['pause', 'restart', 'skip', 'end', 'tone', 'photos'].includes(op)
    )
      command(world, op);
    receive(view(world, activeId));
  } else parent.postMessage({ kind: 'act', input: m }, location.origin);
}
function button(parentNode, title, fn, cls = '') {
  const b = document.createElement('button');
  b.textContent = title;
  b.className = cls;
  b.onclick = () => {
    beep('tap');
    fn();
  };
  parentNode.append(b);
  return b;
}
function textLine(t, tag = 'p', target = pad) {
  const node = document.createElement(tag);
  node.textContent = t;
  target.append(node);
  return node;
}
function choose(target, options) {
  const el = document.createElement('select');
  for (const [key, name] of options) {
    const o = document.createElement('option');
    o.value = key;
    o.textContent = name;
    el.append(o);
  }
  target.append(el);
  return el;
}
function reset() {
  stickX = stickY = 0;
  holding = false;
  const el = $('stick')?.firstChild;
  if (el) el.style.transform = '';
  if (model?.phase === 'fight') send('move', { x: 0, y: 0 });
}
function joystick(me) {
  const dead = me.body.dead;
  textLine(dead ? 'Ghost mode' : 'YOU ARE HERE  #' + (me.body.i + 1) + '   ' + me.name, 'h2');
  textLine(dead ? 'Aim, then drop a trap.' : 'Steer with your thumb. Hold Dhakka to charge.');
  const stick = document.createElement('div');
  stick.id = 'stick';
  const knob = document.createElement('i');
  stick.append(knob);
  pad.append(stick);
  function steer(e) {
    const a = stick.getBoundingClientRect(),
      x = ((e.clientX - a.left) / a.width) * 2 - 1,
      y = ((e.clientY - a.top) / a.height) * 2 - 1;
    const d = Math.max(1, Math.hypot(x, y));
    stickX = x / d;
    stickY = y / d;
    knob.style.transform = 'translate(' + stickX * 75 + '%,' + stickY * 75 + '%)';
  }
  stick.onpointerdown = (e) => {
    e.preventDefault();
    stick.setPointerCapture(e.pointerId);
    steer(e);
  };
  stick.onpointermove = (e) => {
    if (stick.hasPointerCapture(e.pointerId)) steer(e);
  };
  stick.onpointercancel = stick.onpointerup = reset;
  if (dead) {
    button(pad, 'Banana', () => send('ghost', { x: stickX, y: stickY }), 'hot');
    button(pad, 'Puff', () => send('ghost', { x: stickX, y: stickY, wind: true }), 'sky');
  } else {
    const b = button(pad, 'DHAKKA', () => {}, 'hot');
    b.id = 'dash';
    b.onpointerdown = (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      holding = true;
      send('press', { x: stickX, y: stickY });
    };
    b.onpointerup = () => {
      holding = false;
      send('dash', { x: stickX, y: stickY });
      beep('dash');
    };
    b.onpointercancel = reset;
  }
}
async function motion() {
  try {
    if (!window.DeviceMotionEvent) return;
    if (
      DeviceMotionEvent.requestPermission &&
      (await DeviceMotionEvent.requestPermission()) !== 'granted'
    )
      return;
    window.ondevicemotion = (e) => {
      const a = e.accelerationIncludingGravity;
      if (a && Math.hypot(a.x, a.y, a.z) > 23 && performance.now() > flash + 850) {
        flash = performance.now();
        send(model.phase === 'tutorial' ? 'try' : 'throw');
      }
    };
  } catch {}
}
function controls(v) {
  const p = v.me;
  if (!p) return;
  const k = [
    v.roundId,
    v.phase,
    v.game,
    v.classic,
    v.paused,
    v.leader,
    p.active,
    p.lock,
    p.body?.dead,
    p.vote?.card,
    p.vote?.target,
    selected,
    head,
    v.photos,
  ].join('/');
  if (k === lastUI) return;
  lastUI = k;
  pad.replaceChildren();
  if (v.paused) {
    textLine('Paused', 'h2');
    return;
  }
  if (v.phase === 'menu' || v.phase === 'awards') {
    textLine(
      v.classic >= 0
        ? classics[v.classic][0]
        : v.phase === 'awards'
          ? 'Winner · ' + v.winners.join(' + ')
          : v.game
            ? 'Dhakka Mukki'
            : 'Saanp Seedhi Sabotage',
      'h2',
    );
    if (v.leader === p.id) {
      button(pad, '◀', () => send('next', { back: true }));
      button(pad, v.phase === 'awards' ? 'Rematch' : 'OK · Play', () => send('ok'), 'hot');
      button(pad, '▶', () => send('next'));
      textLine(
        v.classic >= 0
          ? classics[v.classic][1]
          : 'You lead • ' + (v.game ? '3' : '4') + '–24 players',
      );
      if (!demo) button(pad, v.classic >= 0 ? 'Back to Mela' : 'More games', () => send('catalog'));
    } else textLine('Waiting for the Leader to choose');
    button(pad, 'Emote ✷', () => send('emote'), 'sky');
    if (phone && v.photos) {
      const field = document.createElement('input');
      field.type = 'file';
      field.accept = 'image/*';
      field.id = 'selfie';
      field.onchange = async () => {
        const file = field.files[0];
        if (!file) return;
        const img = await createImageBitmap(file);
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const d = Math.min(img.width, img.height);
        c.getContext('2d').drawImage(
          img,
          (img.width - d) / 2,
          (img.height - d) / 2,
          d,
          d,
          0,
          0,
          128,
          128,
        );
        img.close();
        send('photo', { url: c.toDataURL('image/jpeg', 0.7) });
      };
      textLine('Optional selfie · shared on TV until this room closes');
      pad.append(field);
    }
    return;
  }
  if (!p.active) {
    textLine('You join next round', 'h2');
    return;
  }
  if (v.phase === 'tutorial') {
    textLine('Try it now', 'h2');
    textLine('Tap to practise • no points yet').id = 'practice';
    button(pad, v.game ? 'Practice push' : 'Throw dice', () => send('try'), 'hot');
    if (!v.game) button(pad, 'Enable shake', motion);
    return;
  }
  if (v.phase === 'fight' && p.body) {
    joystick(p);
    return;
  }
  if (v.phase === 'forfeit') {
    textLine('Optional challenge • no penalty');
    button(pad, 'Skip', () => send('skip'));
    return;
  }
  if (v.game) {
    textLine('Watch the replay', 'h2');
    return;
  }
  const a = v.teams[p.team];
  textLine(
    symbols[p.team] + ' ' + a.name + ' · ' + a.pos + (a.captain === p.id ? ' · Captain' : ''),
    'h2',
  );
  if (v.phase !== 'plan' || p.lock) {
    textLine(p.lock && v.phase === 'plan' ? 'Locked ✓' : 'Watch the big screen');
    return;
  }
  button(pad, 'Throw dice', () => send('throw'), 'sky');
  button(pad, 'Enable shake', motion);
  textLine(p.vote ? 'Your vote · ' + B.cards[p.vote.card] : 'Vote for a card or just roll');
  for (const c of new Set(p.hand))
    button(
      pad,
      B.cards[c],
      () => {
        selected = c;
        controls(model);
      },
      selected === c ? 'hot' : '',
    );
  if (p.hand.includes(selected)) {
    const c = selected;
    if (c === 1) {
      const h = choose(
        pad,
        v.snakes.map(([x], i) => [i, 'Head ' + x]),
      );
      h.value = head;
      h.onchange = () => {
        head = +h.value;
        controls(model);
      };
    }
    const items = [];
    for (let n = 0; n <= 100; n++)
      if (valid(v, { ...a, hand: p.hand }, { card: c, target: n, head }))
        items.push([n, c < 2 ? 'Square ' + n : v.teams[n]?.name]);
    if (items.length) {
      const el = c < 4 ? choose(pad, items) : null;
      button(
        pad,
        'Vote',
        () => {
          selected = -1;
          send('vote', { card: c, target: el ? +el.value : 0, head });
        },
        'sky',
      );
    } else textLine('No legal target this turn');
  }
  button(pad, 'Pass', () => {
    selected = -1;
    send('pass');
  });
  button(pad, 'Lock ✓', () => send('lock'), 'hot');
}
function receive(v) {
  model = v;
  lastPacket = performance.now();
  $('offline').hidden = true;
  seq = Math.max(seq, v.me?.seq || v.hostSeq || 0);
  if (v.me) controls(v);
  if ($('practice') && v.me?.practice)
    $('practice').textContent = v.game
      ? 'Dhakka! Watch your jump on TV.'
      : 'Practice roll • ' + v.me.practice;
  if (host) {
    if (samples.at(-1)?.v.roundId !== v.roundId) samples = [];
    samples.push({ v, at: lastPacket });
    if (samples.length > 8) samples.shift();
  }
}
function frame(now) {
  if (!model) return;
  if (
    !host &&
    model.phase === 'fight' &&
    model.me?.body &&
    !model.me.body.dead &&
    now - sendAt >= 34 &&
    (stickX || stickY || holding)
  ) {
    sendAt = now;
    send('move', { x: stickX, y: stickY });
  }
  if (!phone) {
    let scene = demo ? view(world, null) : model;
    if (host && samples.length > 1) {
      const time = now - 100;
      while (samples.length > 2 && samples[1].at <= time) samples.shift();
      const [a, b] = samples;
      scene = a.v;
      if (a.v.phase === 'fight' && b.v.phase === 'fight') {
        const u = clamp((time - a.at) / Math.max(1, b.at - a.at), 0, 1);
        scene = {
          ...a.v,
          fighters: a.v.fighters.map((f, i) => ({
            ...f,
            x: f.x + (b.v.fighters[i].x - f.x) * u,
            y: f.y + (b.v.fighters[i].y - f.y) * u,
          })),
        };
      }
    }
    render(scene, now);
  }
  if (!demo && now - lastPacket > 1500) $('offline').hidden = false;
  const me = model.me;
  $('status').textContent = me
    ? model.phase === 'menu'
      ? model.players.filter((p) => p.online).length + ' players'
      : model.phase.toUpperCase() +
        ' · ' +
        Math.ceil(model.left / 60) +
        's   ' +
        (me.body
          ? 'Score ' +
            me.score +
            ' · ' +
            (me.body.dead
              ? 'Ghost in ' + Math.ceil(Math.max(0, me.body.ghost - model.t) / 60) + 's'
              : me.body.cool > model.t
                ? 'Cooling'
                : 'Ready')
          : '')
    : '';
}
function loop(now) {
  frame(now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
function demoRoom() {
  world = init(4041);
  ['You', 'Tara', 'Ishaan', 'Zoya', 'Manu', 'Kabir', 'Meera', 'Ravi', 'Ana'].forEach((name, i) =>
    present(world, 'p' + i, name, true),
  );
  receive(view(world, activeId));
}
function demoGame(game, scene = false) {
  demoRoom();
  start(world, game);
  if (scene) {
    round(world);
    if (!game) {
      world.teams[0].pos = 28;
      world.teams[0].from = 28;
      world.teams[0].path = [28, 9];
      world.teams[0].bit = true;
      phase(world, 'resolve', B.resolve - 170);
      event(world, 'bite', 'Gulab', 19);
    } else {
      world.fighters[0].x = 1.12;
      world.left -= 210;
      tick(world);
    }
  }
  receive(view(world, activeId));
}
function botStep() {
  const s = world;
  if (s.t % 15 === 0)
    for (const p of s.players.slice(1)) {
      const act = (op, rest) =>
        input(s, p.id, { matchId: s.matchId, roundId: s.roundId, seq: p.seq + 1, op, ...rest });
      if (s.phase === 'plan' && !p.lock && s.left < 500) {
        const card = s.teams[p.team].hand[0];
        if (card !== undefined)
          act('vote', {
            card,
            head: 0,
            target:
              card === 0
                ? 35
                : card === 1
                  ? s.snakes[0][0] + 1
                  : card < 4
                    ? (p.team + 1) % s.teams.length
                    : 0,
          });
        act('lock');
      }
      if (s.phase === 'fight') {
        const f = s.fighters.find((x) => x.id === p.id);
        if (f)
          act(f.dead ? 'ghost' : s.t % 105 === 0 ? 'dash' : 'move', {
            x: -f.x * 2 + Math.sin(s.t / 52 + f.i),
            y: -f.y * 2 + Math.cos(s.t / 42 + f.i),
          });
      }
    }
  tick(s);
}
if (demo) {
  demoRoom();
  const quick = $('quick');
  button(quick, 'Saanp Seedhi', () => demoGame(0), 'hot');
  button(quick, 'Dhakka Mukki', () => demoGame(1), 'sky');
  button(quick, 'Lobby', demoRoom);
  if (location.search === '?bite') demoGame(0, true);
  if (location.search === '?fall') demoGame(1, true);
  let last = performance.now(),
    acc = 0;
  setInterval(() => {
    const now = performance.now();
    acc += Math.min(120, now - last);
    last = now;
    while (acc >= 1000 / 60) {
      botStep();
      acc -= 1000 / 60;
    }
    receive(view(world, activeId));
  }, 33);
  window.onkeydown = (e) => {
    if (e.repeat) return;
    if (e.code === 'Space') send('dash', { x: stickX, y: stickY });
    const a = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[
      e.code
    ];
    if (a) {
      e.preventDefault();
      [stickX, stickY] = a;
      send('move', { x: stickX, y: stickY });
    }
  };
  window.onkeyup = reset;
} else {
  $('offline').hidden = false;
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== parent) return;
    if (e.data?.kind === 'state') receive(e.data.v);
    if (e.data?.kind === 'photo') {
      const { id, url } = e.data;
      if (!url) photos.delete(id);
      else {
        const pic = new Image();
        pic.src = url;
        photos.set(id, pic);
      }
    }
  });
}
if (!phone) {
  for (const [name, op] of [
    ['Pause / resume', 'pause'],
    ['Skip', 'skip'],
    ['Restart round', 'restart'],
    ['End match', 'end'],
    ['Family / college', 'tone'],
  ])
    button(manage, name, () => send(op));
  if (host) {
    button(manage, 'Start selected', () => send('start', { game: model.game }));
    button(manage, 'Toggle selfies', () => send('photos'));
    const player = choose(manage, []);
    player.onfocus = () => {
      player.replaceChildren();
      for (const p of model.players) {
        const o = document.createElement('option');
        o.value = p.id;
        o.textContent = p.name;
        player.append(o);
      }
    };
    for (const [title, op] of [
      ['Make leader', 'leader'],
      ['Remove selfie', 'remove'],
      ['Kick', 'kick'],
    ])
      button(manage, title, () => send(op, { target: player.value }));
  }
}
button($('settings'), 'Sound off', function () {});
const soundButton = $('settings').lastChild;
soundButton.onclick = () => {
  sound ??= new AudioContext();
  sound.resume();
  muted = !muted;
  soundButton.textContent = muted ? 'Sound off' : 'Sound on';
  beep('tap');
};
button($('settings'), 'Motion', () => {
  quiet = !quiet;
});
async function keepAwake() {
  try {
    wake = await navigator.wakeLock?.request('screen');
  } catch {}
}
window.addEventListener('blur', reset);
document.addEventListener('visibilitychange', () => (document.hidden ? reset() : keepAwake()));
document.addEventListener('pointerdown', keepAwake, { once: true });
