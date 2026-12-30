import { A } from './dhakka.config.js';
import { B } from './saanp.config.js';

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
  const leader = s.leader;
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
  // present() elects the first online player when the fresh state has no leader yet, which would
  // silently undo an operator-chosen leader (or one transferred after a disconnect) every time a
  // game starts. Put the leader back if they are still online.
  if (fresh.players.some((p) => p.id === leader && p.online)) fresh.leader = leader;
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
export {
  init,
  present,
  start,
  input,
  view,
  tick,
  command,
  restore,
  phase,
  round,
  resolve,
  copy,
  valid,
  arenaInput,
  elect,
  plan,
  free,
  TUTORIAL,
};
