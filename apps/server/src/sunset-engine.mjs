const PI = Math.PI,
  TAU = PI * 2,
  L = 2400,
  FINISH = L * 2,
  N = 20;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (z) => ((z % L) + L) % L;
const gap = (a, b) => wrap(a - b + L / 2) - L / 2;
const colors = [
  '#ff5035',
  '#3de2ec',
  '#ffe251',
  '#9581ff',
  '#ff78b8',
  '#9bef62',
  '#ff8822',
  '#f0f0ff',
  '#03bd92',
  '#628cff',
  '#dd4eee',
  '#d3fe35',
  '#ff3677',
  '#20bcfa',
  '#f99d94',
  '#dfb876',
  '#56e8d7',
  '#bdaeef',
  '#f83d35',
  '#4bc255',
];
const drivers =
  'Rex Nova Ace Kit Lux Sol Finn Max Jin Vera Rio Leo Sky Dev Ava Nico Luca Ana Kai Tess'.split(
    ' ',
  );
function bend(z) {
  const u = (TAU * z) / L;
  return 0.006 * Math.sin(4 * u) + 0.0038 * Math.sin(7 * u + 0.5) + 0.0022 * Math.cos(2 * u);
}
function race(names, count = N) {
  return {
    time: -3,
    events: [],
    shots: [],
    mines: [],
    order: [],
    serial: 0,
    expiry: 0,
    cars: drivers.slice(0, count).map((name, i) => ({
      i,
      paint: colors[i],
      stripe: i % 2 ? '#191633' : '#ffffff',
      name: names[i] || name,
      human: i < names.length,
      x: i % 2 ? 2 : -2,
      z: -(i >> 1) * 7 - (i % 2) * 3,
      v: 0,
      dx: 0,
      energy: 100,
      boost: 0,
      cool: 0,
      stun: 0,
      done: 0,
      slip: 0,
      guard: 0,
      hit: 0,
      pad: -1,
    })),
  };
}
function burst(r, c, kind) {
  r.events.push({ id: ++r.serial, x: c.x, z: c.z, kind, t: r.time });
  if (r.events.length > 32) r.events.shift();
}
function impact(r, c) {
  if (c.guard > 0 || c.done) return;
  burst(r, c, 'boom');
  c.v *= 0.53;
  c.stun = 0.45;
  c.guard = 2;
  c.boost = 0;
  c.hit = 0.6;
}
function ai(r, c) {
  const lane = 3.7 * Math.sin(c.z * 0.009 + c.i * 1.7);
  let desired = lane;
  for (const other of r.cars) {
    const ahead = gap(other.z, c.z);
    if (ahead > 0 && ahead < 18 && Math.abs(c.x - other.x) < 2.4 && c.v >= other.v - 2)
      desired = other.x > 0 ? -3.4 : 3.4;
  }
  const steer = clamp(
    (desired - c.x) * 0.29 - c.dx * 0.077 + (bend(c.z) * c.v * c.v * 0.42) / 35,
    -1,
    1,
  );
  const speed =
    51 +
    4 * Math.sin(c.i * 5.4 + c.z / 200) +
    clamp((Math.max(...r.cars.map((a) => a.z)) - c.z) * 0.02, -4, 4);
  return {
    steer,
    brake: c.v > speed + 1,
    boost: c.energy > 80 && Math.sin(c.z * 0.032 + c.i) > 0.75,
    fire: Math.sin(r.time * 1.32 + c.i * 4) > 0.88,
    mine: Math.cos(r.time * 1.6 + c.i * 3) > 0.97,
  };
}
function stepRace(r, inputs, dt) {
  if (r.finished) return;
  const oldTime = r.time;
  r.time = Math.min(r.expiry || 210, 210, r.time + dt);
  if (r.time <= 0) return;
  dt = r.time - Math.max(0, oldTime);
  for (const c of r.cars) {
    if (c.done) continue;
    const u = inputs[c.i] || ai(r, c);
    for (const k of ['stun', 'guard', 'cool', 'boost', 'hit']) c[k] = Math.max(0, c[k] - dt);
    if (u.boost && c.energy >= 40 && !c.boost && !c.stun) {
      c.boost = 1.45;
      c.energy -= 40;
      burst(r, c, 'nitro');
    }
    if ((u.fire || u.mine) && !c.cool && !c.stun) {
      c.cool = 3.2;
      if (u.mine) r.mines.push({ i: c.i, x: c.x, z: c.z - 3, life: 10 });
      else r.shots.push({ i: c.i, x: c.x, z: c.z + 2, life: 2 });
    }
    const off = Math.abs(c.x) > 6.9;
    const cap = off ? 27 : c.boost ? 81 : 59;
    c.energy = Math.min(100, c.energy + dt * (c.slip > 0.65 ? 9 : 4));
    c.v = clamp(
      c.v + (u.brake ? -33 : c.stun ? -9 : c.v > cap ? -24 : c.boost ? 32 : 19 - c.v * 0.24) * dt,
      0,
      84,
    );
    const steering = clamp(Number(u.steer) || 0, -1, 1);
    c.dx +=
      (steering * (c.stun ? 8 : 35) - c.dx * (u.brake ? 2.6 : 4.1) - bend(c.z) * c.v * c.v * 0.42) *
      dt;
    c.x += c.dx * dt;
    c.slip = Math.abs(c.dx) / 9;
    if (Math.abs(c.x) > 8.35) {
      c.x = Math.sign(c.x) * 8.34;
      c.dx *= -0.35;
      c.v *= 0.86;
      burst(r, c, 'spark');
    }
    c.z += c.v * dt;
    const pad = Math.floor((c.z - 100) / 200);
    if (
      pad >= 0 &&
      pad !== c.pad &&
      c.z - 100 - pad * 200 < 7 &&
      Math.abs(c.x - (pad % 2 ? 3.5 : -3.5)) < 1.85
    ) {
      c.pad = pad;
      c.boost = 1.1;
      c.energy = Math.min(100, c.energy + 16);
      burst(r, c, 'nitro');
    }
    if (c.z >= FINISH) {
      c.done = Math.max(0.000001, r.time - (c.z - FINISH) / Math.max(0.001, c.v));
      c.z = FINISH;
      c.v = 0;
    }
  }
  for (const a of r.cars)
    for (const b of r.cars) {
      if (b.i <= a.i || a.done || b.done) continue;
      const dz = gap(a.z, b.z),
        dx = a.x - b.x;
      if (Math.abs(dz) < 3.8 && Math.abs(dx) < 1.98) {
        const sign = dx >= 0 ? 1 : -1;
        a.x += sign * 0.1;
        b.x -= sign * 0.1;
        a.dx = sign * 3;
        b.dx = -sign * 3;
        const rear = dz > 0 ? b : a;
        rear.v *= 0.95;
        if (Math.abs(dz) > 2.9) burst(r, rear, 'spark');
      }
    }
  for (const shot of r.shots) {
    const target = r.cars
      .filter((c) => c.i !== shot.i && !c.done && gap(c.z, shot.z) > 0 && gap(c.z, shot.z) < 75)
      .sort((a, b) => gap(a.z, shot.z) - gap(b.z, shot.z))[0];
    if (target) shot.x += clamp(target.x - shot.x, -9 * dt, 9 * dt);
    shot.z += dt * 106;
  }
  for (const item of [...r.shots, ...r.mines]) {
    item.life -= dt;
    for (const c of r.cars)
      if (
        c.i !== item.i &&
        !c.done &&
        Math.abs(gap(c.z, item.z)) < 2.8 &&
        Math.abs(c.x - item.x) < 1.6
      ) {
        impact(r, c);
        item.life = 0;
        break;
      }
  }
  r.shots = r.shots.filter((o) => o.life > 0);
  r.mines = r.mines.filter((o) => o.life > 0);
  r.events = r.events.filter((o) => r.time - o.t < 1.1);
  const ranked = ranking(r);
  r.order = ranked.filter((c) => c.done).map((c) => c.i);
  if (r.order.length && !r.expiry) r.expiry = ranked[0].done + 45;
  if (r.order.length === r.cars.length || (r.expiry && r.time >= r.expiry) || r.time >= 210)
    r.finished = true;
}
function ranking(r) {
  return r.cars
    .slice()
    .sort((a, b) =>
      a.done && b.done ? a.done - b.done || a.i - b.i : a.done ? -1 : b.done ? 1 : b.z - a.z,
    );
}
// Shared by the party server and standalone preview host.
function garage() {
  return { drivers: [], state: null, inputs: [], last: [], press: [] };
}
function enter(g, id, name, paint, stripe) {
  if (g.state) return 'Race underway';
  const slot = g.drivers.findIndex((p) => p.id === id);
  if (slot < 0 && g.drivers.length >= N) return 'Grid full · 20 drivers';
  const safe = (v, fallback) => (typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v) ? v : fallback);
  const driver = {
    id,
    name:
      String(name || 'Driver')
        .trim()
        .slice(0, 16) || 'Driver',
    paint: safe(paint, colors[0]),
    stripe: safe(stripe, '#ffffff'),
  };
  if (slot < 0) g.drivers.push(driver);
  else g.drivers[slot] = driver;
  return '';
}
function leave(g, id) {
  const index = g.drivers.findIndex((p) => p.id === id);
  if (index < 0) return;
  if (!g.state) g.drivers.splice(index, 1);
  else {
    g.inputs[index] = { brake: true };
    g.press[index] = null;
  }
}
function launch(g) {
  if (g.state || g.drivers.length < 2) return false;
  g.state = race(
    g.drivers.map((p) => p.name),
    g.drivers.length,
  );
  g.state.time = -5;
  g.state.cars.forEach((c, i) => {
    c.paint = g.drivers[i].paint;
    c.stripe = g.drivers[i].stripe;
    g.inputs[i] = { brake: true };
  });
  return true;
}
function drive(g, i, u, t) {
  if (!g.state || i < 0 || i >= g.drivers.length || !u || typeof u !== 'object') return;
  if (g.state.time >= 0) {
    const press = (g.press[i] ??= {});
    for (const key of ['boost', 'fire', 'mine']) if (u[key] === true) press[key] = true;
  }
  g.last[i] = t;
  g.inputs[i] = {
    steer: [-1, 0, 1].includes(u.steer) ? u.steer : 0,
    brake: u.brake === true,
    boost: u.boost === true,
    fire: u.fire === true,
    mine: u.mine === true,
  };
}
function advanceGrid(g, t, dt) {
  if (!g.state || g.state.finished) return;
  for (let i = 0; i < g.inputs.length; i++)
    if (t - (g.last[i] ?? -Infinity) > 750) {
      g.inputs[i] = { brake: true };
      g.press[i] = null;
    }
  stepRace(
    g.state,
    g.inputs.map((u, i) => (g.press[i] ? { ...u, ...g.press[i] } : u)),
    dt,
  );
  g.press.length = 0;
}
function roster(g) {
  return g.drivers.map(({ name, paint, stripe }) => ({ name, paint, stripe }));
}

export { race, stepRace, garage, enter, leave, launch, drive, advanceGrid, roster };
