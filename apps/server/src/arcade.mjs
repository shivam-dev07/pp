// One server clock per room. Only the local practice mode runs this in a browser.
export const arcade = [
  ['Switchback', 'Racing', 'Plan three lane changes. Dodge the orange blocks and collect every star.', '#ff875d'],
  ['Penalty Parade', 'Sport', 'Pick a corner to shoot, then a corner to defend against the player before you.', '#54e4a6'],
  ['Beacon Bay', 'Memory', 'Watch the buoy lights. Repeat their sequence once the lights go dark.', '#ffd55a'],
  ['Castle Shift', 'Co-op', 'Defend three gates. Assign yourself where the team needs help. Cover every target.', '#c6a6ff'],
  ['Orbit Market', 'Strategy', 'Bid for the satellite using your budget of 20 across all six lots. All bids are spent. Top bids split the prize.', '#7cbcff'],
  ['Reef Raiders', 'Strategy', 'Dive for a pearl bed. Split its bounty with everyone who picks the same bed.', '#57e7df'],
  ['Vector Vault', 'Puzzle', 'Guide the rover from the white dot to the diamond in three steps. Stay on the board.', '#f5b8df'],
  ['Sky Freight', 'Co-op', 'Pick a ballast weight. Get the crew’s total as close as possible to the airship target.', '#ffc567'],
  ['Prism Clash', 'Battle', 'Choose an element against the next pilot. Water beats fire, fire beats leaf, leaf beats water.', '#f78391'],
  ['Meteor Patrol', 'Co-op', 'Cover as many incoming meteors as possible. Aim at two different targets. Duplicate hits are wasted.', '#a4baff'],
  ['Pocket Circuit', 'Logic', 'Flip switches to reach the target sum. Tap again to switch one off.', '#a6ee75'],
  ['Summit Club', 'Survival', 'Choose a trail or camp. Each trail has a visible avalanche risk. Camp guarantees 30 points.', '#7ddaff'],
]
const range = n => Array.from({ length: n }, (_, i) => i)
const rand = n => Math.floor(Math.random() * n)
const sample = (n, k) => {
  const pool = range(n)
  return range(k).map(() => pool.splice(rand(pool.length), 1)[0])
}
const sum = a => a.reduce((x, y) => x + y, 0)
const step = (pos, dir) => {
  const x = pos % 5 + [0, 1, 0, -1][dir]
  const y = Math.floor(pos / 5) + [-1, 0, 1, 0][dir]
  return x < 0 || x > 4 || y < 0 || y > 4 ? -1 : x + y * 5
}
export function makeArcade(game, users, id, now) {
  const room = { game, id, round: 0, players: users.map(u => ({ id: u.id, name: u.name, score: 0, cash: 20 })) }
  room.byId = new Map(room.players.map(p=>[p.id,p]))
  begin(room, now)
  return room
}
function begin(r, now) {
  const n = r.players.length
  r.round++
  r.stage = 'play'
  r.ready = 0
  r.support = Array(10).fill(0)
  r.start = now
  r.unlock = now
  r.end = now + 15000
  r.report = ''
  for (const p of r.players) { p.move = null; p.gain = 0 }
  const q = r.q = { count: 1, labels: [], n }
  switch (r.game) {
    case 0:
      q.count = 3
      q.labels = ['Left', 'Middle', 'Right']
      q.rows = range(3).map(() => sample(3, 2))
      break
    case 1:
      q.count = 2
      q.labels = ['High left', 'High right', 'Low left', 'Low right']
      break
    case 2:
      q.count = 3 + Math.floor(r.round / 2)
      q.labels = ['A', 'B', 'C', 'D']
      r.sequence = range(q.count).map(() => rand(4))
      r.unlock = now + 2500 + q.count * 850
      r.end = r.unlock + 11000
      break
    case 3: {
      q.labels = ['West', 'North', 'East']
      q.gates = [0, 0, 0]
      for (let i = 0; i < Math.ceil(n * 0.8); i++) q.gates[rand(3)]++
      break
    }
    case 4:
      q.prize = 60 + 10 * rand(10)
      q.labels = range(11).map(String)
      break
    case 5:
      q.pearls = sample(6, 3).map(i => Math.max(1, Math.round((i + 2) * n * 4)))
      q.labels = ['Coral', 'Kelp', 'Lagoon']
      break
    case 6: {
      q.count = 3
      q.labels = ['↑ Up', '→ Right', '↓ Down', '← Left']
      q.from = rand(25)
      q.to = q.from
      for (let i = 0; i < 3; i++) {
        const choices = range(4).map(d => step(q.to, d)).filter(x => x >= 0)
        q.to = choices[rand(choices.length)]
      }
      break
    }
    case 7:
      q.target = n + rand(2 * n + 1)
      q.labels = ['0 kg', '1 kg', '2 kg', '3 kg', '4 kg']
      break
    case 8:
      q.labels = ['Water', 'Fire', 'Leaf']
      break
    case 9:
      q.count = 2
      q.labels = 'ABCDEFGHI'.split('')
      q.rocks = sample(9, Math.min(9, 2 * n))
      break
    case 10:
      q.bits = sample(13, 6).map(x => x + 1)
      q.target = sum(sample(6, 3).map(x => q.bits[x]))
      q.labels = q.bits.map(String)
      q.count = 3
      break
    case 11:
      q.risks = [0, 10 + rand(15), 30 + rand(20), 55 + rand(25)]
      q.labels = ['Camp', 'Ridge', 'Glacier', 'Peak']
      break
  }
}
function settle(r, now) {
  const { players, q } = r
  const moves = players.map(p => p.move || [])
  const tally = q.labels.map((_, i) => moves.filter(m => m.includes(i)).length)
  const best = Math.max(0, ...moves.map(m => m[0] || 0))
  const weight = sum(moves.map(m => m[0] || 0))
  const safe = r.game === 11 ? q.risks.map(risk => rand(100) >= risk) : []
  const coverage = targets => targets.filter(i => tally[i] > 0).length
  r.report = [
    'Three checkpoints · stars pay 40, clear lanes 15',
    'Goal +70 · save +30',
    (r.sequence || []).map(i => q.labels[i]).join('  ›  '),
    'Guards sent · ' + tally.join(' / '),
    'Winning bid · ' + best,
    'Divers · ' + tally.join(' / '),
    'Finish at tile ' + (q.to + 1),
    'Crew lifted ' + weight + ' kg · target ' + q.target,
    'Water › Fire › Leaf › Water',
    'Intercepted ' + coverage(q.rocks || []) + ' of ' + (q.rocks || []).length,
    'Target · ' + q.target,
    'Safe · ' + q.labels.filter((_,i) => safe[i]).join(', '),
  ][r.game]
  players.forEach((p, i) => {
    if (!p.move) return
    const m = p.move, x = m[0], next = moves[(i + 1) % q.n], prev = moves[(i + q.n - 1) % q.n]
    let gain = 0
    switch (r.game) {
      case 0: gain = sum(m.map((a,j) => a === q.rows[j][0] ? 0 : a === q.rows[j][1] ? 40 : 15)); break
      case 1: gain = (next.length && x !== next[1] ? 70 : 0) + (prev[0] === m[1] ? 30 : 0); break
      case 2: gain = sum(m.map((a,j) => a === r.sequence[j] ? 20 : 0)); break
      case 3: gain = Math.round(100 * sum(q.gates.map((v,j) => Math.min(v,tally[j]))) / sum(q.gates)); break
      case 4: p.cash -= x; gain = best && x === best ? Math.floor(q.prize / tally[x]) : 0; break
      case 5: gain = Math.ceil(q.pearls[x] / tally[x]); break
      case 6: gain = m.reduce((v,d) => v < 0 ? -1 : step(v,d), q.from) === q.to ? 100 : 0; break
      case 7: gain = Math.max(0, 100 - Math.ceil(100 * Math.abs(weight - q.target) / q.n)); break
      case 8: gain = next[0] === x ? 35 : (x + 1) % 3 === next[0] ? 100 : 0; break
      case 9: gain = Math.round(100 * coverage(q.rocks) / q.rocks.length); break
      case 10: gain = sum(m.map(j => q.bits[j])) === q.target ? 100 : 0; break
      case 11: gain = safe[x] ? [30,55,95,170][x] : 0; break
    }
    p.gain = gain
    p.score += gain
  })
  r.board = null
  r.stage = r.round === 6 ? 'final' : 'reveal'
  r.end = now + 5500
}
export function tickArcade(r, now) {
  if (r.stage === 'play' && now >= r.end) settle(r, now)
  else if (r.stage === 'reveal' && now >= r.end) begin(r, now)
}
export function choose(r, p, round, m, now) {
  if (!p || r.stage !== 'play' || now < r.unlock || now >= r.end || r.round !== round || p.move) return false
  const q = r.q
  if (!Array.isArray(m) || m.length !== q.count || m.some(i => !Number.isInteger(i) || i < 0 || i >= q.labels.length)) return false
  if (r.game === 4 && m[0] > p.cash) return false
  if ([9,10].includes(r.game) && new Set(m).size !== m.length) return false
  p.move = m.slice()
  for(const i of m) r.support[i] = (r.support[i] || 0) + 1
  if (++r.ready === r.players.length) settle(r, now)
  return true
}
export function project(r, p, now) {
  const playing = r.stage === 'play'
  if (!r.board) r.board = r.players.slice().sort((a,b) => b.score - a.score).slice(0,6).map(x => [x.name,x.score])
  const board = playing && p ? [] : r.board
  return { arcade: true, id:r.id, name:arcade[r.game][0], game:r.game, q:r.q, stage:r.stage, round:r.round,
    report:r.report, ready:r.ready, board, now, start:r.start, end:r.end, unlock:r.unlock,
    lights:r.game===2 && now<r.unlock ? r.sequence : undefined,
    self:p ? {name:p.name, score:p.score, cash:p.cash, move:p.move, gain:p.gain} : null,
    support:playing && [3,7,9].includes(r.game) ? r.support.slice(0,r.q.labels.length) : null }
}
