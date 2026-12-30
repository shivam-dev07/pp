import {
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
} from '../apps/server/src/party/engine.js';
import { A } from '../apps/server/src/party/dhakka.config.js';
import { B } from '../apps/server/src/party/saanp.config.js';
function assert(x, label) {
  if (!x) throw Error(label);
}
function room(n = 8, seed = 22) {
  const s = init(seed);
  for (let i = 0; i < n; i++) present(s, 'p' + i, 'Guest ' + i, true);
  return s;
}
function act(s, p, op, fields = {}) {
  return input(s, p.id, { op, matchId: s.matchId, roundId: s.roundId, seq: p.seq + 1, ...fields });
}
{
  const s = room(24),
    p = s.players[0];
  assert(!present(s, 'extra', 'extra', true), 'cap');
  assert(!act(s, s.players[1], 'ok'), 'leader');
  assert(act(s, p, 'ok'), 'start');
  assert(!act(s, p, 'try', { seq: p.seq }), 'duplicate');
  assert(!act(s, p, 'try', { roundId: 0 }), 'stale');
  command(s, 'pause');
  tick(s);
  assert(!s.t, 'pause');
  command(s, 'pause');
  present(s, p.id, p.name, false);
  assert(s.leader === 'p1', 'transfer');
  for (const q of s.players) present(s, q.id, q.name, false);
  tick(s);
  assert(!s.t && s.empty === 1, 'empty');
  const r = restore(JSON.stringify(s));
  present(r, p.id, p.name, true);
  tick(r);
  assert(r.t === 1, 'resume');
  console.log('PASS 24-seat room, leader, duplicate/stale rejection, pause and recovery');
}
function runBoard(seed) {
  const s = room(4 + (seed % 21), seed);
  start(s, 0);
  s.t = TUTORIAL;
  round(s);
  let half = [],
    ticks = TUTORIAL;
  while (s.phase !== 'awards') {
    if (s.phase === 'plan') {
      for (const a of s.teams) {
        const c = a.hand[0];
        if (c == null) continue;
        const p = s.players.find((q) => q.team === a.i);
        for (let j = 0; j < 8; j++) {
          const offset = (Math.imul(seed + 1, 15485863) >>> 0) + s.round * 11 + a.i * 7;
          const target =
            c === 1
              ? s.snakes[offset % s.snakes.length][0] + j - 4
              : c === 0
                ? 2 + ((seed + j) % 97)
                : c < 4
                  ? (j + offset) % s.teams.length
                  : 0;
          if (act(s, p, 'vote', { card: c, target, head: offset % s.snakes.length })) break;
        }
      }
    }
    ticks += s.left;
    s.t += s.left - 1;
    s.left = 1;
    tick(s);
    if (s.phase === 'resolve') half.push(s.teams.map((a) => a.pos));
    assert(
      s.round <= 20 && s.teams.every((a) => a.pos >= 1 && a.pos <= 100 && a.hand.length <= 2),
      'bounds',
    );
    const ends = [...s.snakes, ...B.ladders].flatMap((e) => e.slice(0, 2));
    assert(new Set(ends).size === ends.length && !ends.includes(100), 'board');
  }
  const i = s.teams.findIndex((a) => a.name === s.winners[0]),
    mid = half[Math.floor((half.length - 1) / 2)];
  return [i, ticks / 60, mid[i] === Math.min(...mid) && mid[i] < Math.max(...mid), s.teams.length];
}
assert(JSON.stringify(runBoard(83)) === JSON.stringify(runBoard(83)), 'replay');
function boardStats(n) {
  const wins = [0, 0, 0, 0, 0],
    starts = wins.slice(),
    times = [];
  let comebacks = 0;
  for (let i = 0; i < n; i++) {
    const [win, t, cb, k] = runBoard(i);
    wins[win]++;
    times.push(t);
    comebacks += Number(cb);
    for (let j = 0; j < k; j++) starts[j]++;
  }
  console.log(
    'PASS board',
    n,
    'wins',
    wins.join('/'),
    'starts',
    starts.join('/'),
    'median seconds',
    times.sort((a, b) => a - b)[n >> 1],
    'comebacks',
    comebacks,
  );
}
function ready(seed = 7, n = 6) {
  const s = room(n, seed);
  start(s, 0);
  round(s);
  return s;
}
function rig(s, i, c, target = 0, head = 0) {
  const a = s.teams[i];
  a.hand = [c];
  const p = s.players.find((q) => q.team === i);
  assert(act(s, p, 'vote', { card: c, target, head }), 'valid card ' + c + ' -> ' + target);
}
function pairs() {
  for (let x = 0; x < 6; x++)
    for (let y = 0; y < 6; y++) {
      const s = ready(20 + 6 * x + y, 9);
      s.teams[0].pos = 24;
      s.teams[1].pos = 25;
      s.teams[2].pos = 35;
      const target = (c, i) => [38 + 2, 29, 2, 1 - i, 0, 0][c];
      for (const [c, i] of [
        [x, 0],
        [y, 1],
      ])
        rig(s, i, c, c === 0 ? 44 : target(c, i));
      const twin = copy(s);
      resolve(s);
      resolve(twin);
      assert(JSON.stringify(s) === JSON.stringify(twin), 'pair replay');
      assert(
        s.teams.every((a) => a.pos >= 1 && a.pos <= 100 && a.hand.length <= 2),
        'pair bounds',
      );
      if (y === 0 && x === 0)
        assert(
          s.traps.length === 1 && s.teams[0].hand.length + s.teams[1].hand.length >= 1,
          'conflict refund',
        );
      if (y === 3 && x === 4) assert(s.teams[0].pos > 24, 'Dhaal blocks Ulta');
      if (x === 5)
        assert(s.teams[0].dice.length === 3 && s.teams[0].dice[0] >= s.teams[0].dice[2], 'double');
      if (x === 1) assert(s.snakes[0][0] === 29, 'head moved');
    }
}
pairs();
{
  const s = ready(),
    p = s.players[0];
  rig(s, 0, 3, 1);
  assert(!JSON.stringify(view(s, null)).includes('"vote"'), 'public votes');
  assert(!view(s, 'p1').teams[0].hand && !view(s, 'p1').players[0].vote, 'private projection');
  assert(!act(s, p, 'vote', { card: 3, target: 0 }), 'invalid target');
  assert(!act(s, p, 'vote', { card: 3, target: '1' }), 'wrong type');
  act(s, p, 'lock');
  const r = restore(JSON.stringify(s));
  present(r, p.id, p.name, true);
  assert(view(r, p.id).me.lock && view(r, p.id).me.vote.card === 3, 'vote resume');
  present(s, 'join', 'New', true);
  assert(!act(s, s.players.at(-1), 'lock'), 'late spectator');
  for (const q of s.players) if (q.team === 0) present(s, q.id, q.name, false);
  resolve(s);
  assert(s.teams[0].dice.length === 2, 'missing team rolls');
  round(s);
  assert(s.players.at(-1).team >= 0, 'late seat');
}
{
  const s = ready();
  for (const a of s.teams) {
    a.pos = 99;
    a.from = 99;
  }
  resolve(s);
  s.left = 1;
  tick(s);
  assert(s.phase === 'awards' && s.winners.length === 1 && s.teams[0].extra, 'sudden death');
  const r = ready();
  r.round = B.cap;
  r.teams[0].bites = 1;
  phase(r, 'resolve', 1);
  tick(r);
  assert(r.winners[0] === r.teams[1].name, 'fewest bites');
}
{
  const s = ready();
  const shadow = copy(s);
  resolve(shadow);
  const roll = shadow.teams[0].dice.reduce((a, b) => a + b, 0);
  s.teams[0].pos = 34 - roll;
  s.teams[0].hand = [];
  s.traps = [{ x: 34, by: 1 }];
  resolve(s);
  assert(
    s.teams[0].pos === 9 && s.teams[0].bites === 1 && s.teams[0].hand.length === 1,
    'Kela snake chain',
  );
  const b = ready();
  b.teams[0].pos = 34 - roll;
  b.traps = [{ x: 34, by: 1 }];
  rig(b, 0, 4);
  resolve(b);
  assert(b.teams[0].pos === 34, 'trap blocked');
  const c = ready();
  c.teams[0].pos = 10;
  c.teams[1].pos = 18;
  rig(c, 0, 2, 1);
  rig(c, 1, 4);
  resolve(c);
  assert(c.teams[0].path.length === 1, 'blocked swap');
}
{
  const s = room(4);
  start(s, 1);
  round(s);
  const p = s.players[0],
    body = s.fighters[0];
  act(s, p, 'move', { x: 1, y: 0 });
  for (let i = 0; i < 31; i++) tick(s);
  assert(body.dx === 0, 'dead man switch');
  assert(!act(s, p, 'dash', { x: Infinity, y: 2 }), 'bad input');
  const saved = restore(JSON.stringify(s));
  assert(saved.left === A.end && !saved.players.some((q) => q.online), 'round restart');
  s.left = A.end - 125;
  s.fighters[0].x = s.fighters[1].x = 2;
  tick(s);
  assert(s.fighters[0].place === s.fighters[1].place, 'shared placement');
}
console.log(
  'PASS 36 ordered pairs, edits, Dhaal, Ulta, traps, bites, timers, privacy, replay and recovery',
);
{
  const s = room(4);
  start(s, 0);
  round(s);
  const heir = s.players[1];
  command(s, 'leader', heir.id);
  assert(s.leader === heir.id, 'leader chosen');
  command(s, 'end');
  start(s, 1);
  assert(s.leader === heir.id, 'leader survives next game');
  console.log('PASS chosen leader survives starting the next game');
}
function botRound(seed) {
  const s = room(3 + (seed % 22), seed);
  start(s, 1);
  round(s);
  for (let t = 0; t < A.end && s.phase === 'fight'; t++) {
    if (t % 18 === 0)
      for (const f of s.fighters)
        act(s, s.players[f.i], t % 90 === 0 ? 'dash' : 'move', {
          x: -f.x * 3 + Math.sin(t + f.i),
          y: -f.y * 3 + Math.cos(t + f.i),
        });
    tick(s);
  }
  assert(
    s.phase === 'replay' &&
      s.fighters.every((f) => Number.isFinite(f.x + f.y + f.vx + f.vy) && f.place >= 1),
    'arena state',
  );
  return JSON.stringify(s.fighters);
}
assert(botRound(21) === botRound(21), 'arena replay');
console.log('PASS arena deterministic round');

boardStats(10000);
for (let i = 0; i < 1000; i++) botRound(i);
console.log('PASS 1000 arena rounds');
