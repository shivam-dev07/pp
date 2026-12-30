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
function height(z) {
  const u = (TAU * z) / L;
  return 6 * Math.sin(3 * u) + 2.2 * Math.sin(8 * u);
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

const canvas = document.querySelector('canvas'),
  ctx = canvas.getContext('2d');
let W,
  H,
  F,
  Y,
  scale,
  focus = 0,
  now = 0,
  camX = 0,
  scene,
  forward,
  camH,
  camZ,
  road,
  sky;
function resize() {
  scale = Math.min(devicePixelRatio || 1, 1.8);
  W = canvas.width = Math.max(1, Math.round(innerWidth * scale));
  H = canvas.height = Math.max(1, Math.round(innerHeight * scale));
  F = Math.max(H * 0.62, Math.min(W * 0.86, H * 1.12));
  Y = H * 0.37;
  sky = ctx.createLinearGradient(0, 0, 0, Y * 1.23);
  ['#201946', '#713583', '#d55382', '#fd9062', '#ffda8f'].forEach((c, i) =>
    sky.addColorStop(i / 4, c),
  );
}
function rect(x, y, w, h, c) {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
}
function poly(c, ...v) {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.moveTo(v[0][0], v[0][1]);
  for (let i = 1; i < v.length; i++) ctx.lineTo(v[i][0], v[i][1]);
  ctx.closePath();
  ctx.fill();
}
function dot(x, y, r, c) {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.01, r), 0, TAU);
  ctx.fill();
}
function line(a, b, c, w) {
  ctx.strokeStyle = c;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.stroke();
}
function textAt(s, x, y, size, c) {
  ctx.font = 'italic 900 ' + size + 'px Arial, sans-serif';
  ctx.fillStyle = c;
  ctx.textAlign = 'center';
  ctx.fillText(s, x, y);
}
function fract(n) {
  return n - Math.floor(n);
}
function noise(n) {
  return fract(Math.sin(n * 137.91 + 11) * 43281);
}
function backdrop(c) {
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  const pan =
    F * (0.17 * Math.cos((c.z * TAU * 4) / L) + 0.075 * Math.cos((c.z * TAU * 7) / L + 0.5)) -
    0.011 * W * c.x;
  const x = W * 0.53 + pan,
    y = Y * 0.79,
    r = H * 0.125;
  for (let i = 0; i < 63; i++)
    dot(fract(noise(i) + pan / W) * W, noise(i + 91) * Y * 0.5, scale * 0.7, '#ffdcc999');
  const glow = ctx.createRadialGradient(x, y, r * 0.7, x, y, r * 2.8);
  glow.addColorStop(0, '#ffd654a0');
  glow.addColorStop(1, '#ff853000');
  dot(x, y, r * 2.8, glow);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.clip();
  rect(x - r, y - r, r * 2, r * 1.05, '#ffeaba');
  for (let j = 0; j < 9; j++)
    rect(x - r, y + (j * r) / 9, r * 2, (r / 9) * (1 - j * 0.09), '#ffefa6');
  ctx.restore();
  for (let layer = 0; layer < 2; layer++) {
    const size = H * (0.085 + layer * 0.042),
      offset = pan * (0.65 + layer * 0.25);
    const points = [[-10, Y * 1.17]];
    for (let j = Math.floor(-offset / size) - 1; j < (W - offset) / size + 2; j++) {
      points.push([
        j * size + offset,
        Y - (0.032 + noise(j + layer * 41) * 0.103 - layer * 0.045) * H,
      ]);
    }
    points.push([W + 10, Y * 1.17]);
    poly(layer ? '#683d76' : '#ac547e', ...points);
  }
  const bw = 0.035 * H;
  for (let j = Math.floor(-pan / bw) - 1; j < (W - pan) / bw + 1; j++) {
    const z = noise(j + 2),
      h = (0.028 + z * z * 0.13) * H,
      x = j * bw + pan;
    rect(x, Y + H * 0.026 - h, bw + 1, h, '#342954');
    if (z > 0.76) rect(x + bw * 0.6, Y - h - H * 0.01, bw * 0.08, h * 0.3, '#342954');
    for (let k = 1; k < 6; k++)
      if (noise(j * 8 + k) > 0.56)
        rect(x + 3, Y + H * 0.03 - h + k * H * 0.012, bw * 0.58, H * 0.0023, '#ffb087aa');
  }
  rect(0, Y + H * 0.026, W, H, '#813e79');
  for (let i = 0; i < 95; i++) {
    const t = fract(noise(i + 700) + now * 0.055);
    rect(
      noise(i + 222) * W,
      Y + H * (0.026 + 0.7 * t * t),
      H * 0.12 * t + 12,
      scale * (1 + t * 2),
      '#ffa88075',
    );
  }
}
function build(c) {
  camZ = c.z - 10.5;
  camH = height(c.z) + 3.85;
  road = [0];
  let a = 0;
  for (let i = 1; i <= 355; i++) {
    a += bend(camZ + i);
    road.push(road[i - 1] + a);
  }
  forward = (road[31] - road[9]) / 22;
  camX = c.x * 0.91 + road[10] - 10 * forward;
}
function at(x, h, d) {
  const n = Math.floor(d),
    k = F / Math.max(0.12, d),
    off = (road[n] || 0) + ((road[n + 1] || 0) - (road[n] || 0)) * (d - n);
  return [W / 2 + k * (off + x - camX - d * forward), Y + k * (camH - height(camZ + d) - h), k];
}
function palm(x, d, side) {
  const base = at(x, 0, d),
    tip = at(x + side * 1.7, 8, d),
    s = tip[2];
  line(base, tip, '#331937', s * 0.38);
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8 + 0.16 * Math.sin(d + camZ),
      dx = Math.cos(a) * s * 3.3,
      dy = Math.sin(a) * s * 2.4;
    poly(
      i % 2 ? '#30204b' : '#1a1737',
      tip,
      [tip[0] + dx * 0.55 - s * 0.34, tip[1] + dy * 0.45 - s * 0.55],
      [tip[0] + dx, tip[1] + dy + s * 0.72],
      [tip[0] + dx * 0.4 + s * 0.38, tip[1] + dy * 0.4],
    );
  }
}
function arch(d, title) {
  const p = at(-9, 0, d),
    q = at(9, 0, d),
    s = p[2];
  for (const v of [p, q]) {
    rect(v[0] - 0.27 * s, v[1] - 6.8 * s, 0.54 * s, 6.8 * s, '#151534');
    rect(v[0] - 0.1 * s, v[1] - 5 * s, 0.2 * s, 5 * s, '#49f9ef');
  }
  rect(p[0], p[1] - 7 * s, 18 * s, 1.95 * s, '#140f2e');
  rect(p[0], p[1] - 5.13 * s, 18 * s, 0.12 * s, '#ff3f84');
  textAt(title, p[0] + 9 * s, p[1] - 5.62 * s, s * 1.16, '#fff4bb');
}
function strip(a, b, x1, x2, c) {
  poly(
    c,
    [a[0] + x1 * a[2], a[1] + 0.7],
    [a[0] + x2 * a[2], a[1] + 0.7],
    [b[0] + x2 * b[2], b[1]],
    [b[0] + x1 * b[2], b[1]],
  );
}
function segment(i) {
  const d = i - camZ,
    a = at(0, 0, d),
    b = at(0, 0, d + 2),
    ix = wrap(i),
    alt = ix % 8 < 4;
  if (a[1] < 0 && b[1] < 0) return;
  strip(a, b, -10, 10, alt ? '#33234b' : '#312345');
  strip(a, b, -7, 7, alt ? '#373149' : '#38324b');
  for (const side of [-1, 1]) {
    strip(a, b, side * 7, side * 7.62, alt ? '#ff5374' : '#fff0ce');
    strip(a, b, side * 6.8, side * 6.91, '#fff2c8');
    if (ix % 12 < 6) strip(a, b, side * 2.28, side * 2.43, '#e8b7bd');
    if (d < 85) strip(a, b, side * 4.1, side * 4.45, '#2c233a55');
    const x = side * 9.45,
      top = at(x, 0.86, d),
      end = at(x, 0.86, d + 2);
    poly(alt ? '#262041' : '#1b1839', at(x, 0, d), top, end, at(x, 0, d + 2));
    line(top, end, side > 0 ? '#ff4896' : '#61e4ec', Math.max(1, a[2] * 0.11));
    if (ix % 18 === 0 && d < 175) palm(side * 12, d, side);
    if (ix % 32 === 0 && d < 200) {
      const lamp = at(x, 4.5, d);
      line(top, lamp, '#241631', a[2] * 0.14);
      line(lamp, at(x - side * 1.5, 4.5, d), '#fff0a4', a[2] * 0.16);
    }
  }
  if (ix % 200 >= 100 && ix % 200 < 106) {
    const center = Math.floor(ix / 200) % 2 ? 3.5 : -3.5;
    strip(a, b, center - 1.8, center + 1.8, '#17bebf');
    const p = at(center, 0.02, d + 1.9);
    for (const side of [-1, 1])
      line(p, at(center + side * 1.55, 0.02, d + 0.45), '#beffed', a[2] * 0.29);
  }
  if (ix === 0 || ix === 2)
    for (let k = 0; k < 14; k++)
      strip(a, b, k - 7, k - 6, (k + ix / 2) % 2 ? '#141330' : '#fffde3');
  if (ix === 0 || ix % 600 === 300)
    arch(d, ix === 0 ? 'SUNSET  /  GP' : 'T U R B O    ✦    C O A S T');
  if (ix % 40 === 0 && Math.abs(bend(i)) > 0.0045) {
    const sign = Math.sign(bend(i)),
      v = at(-sign * 9, 1.55, d);
    rect(v[0] - v[2], v[1] - v[2], 2 * v[2], 1.4 * v[2], '#17102f');
    textAt(sign > 0 ? '❯❯' : '❮❮', v[0], v[1] + 0.1 * v[2], v[2] * 1.25, '#ffe650');
  }
}
function car(c, d, self) {
  const p = at(c.x, 0, d),
    s = p[2],
    paint = c.paint,
    ink = '#111021';
  if (p[0] < -s * 3 || p[0] > W + s * 3) return;
  const yaw = c.dx * 0.023 + clamp(-gap(c.z, scene.cars[focus].z) * bend(c.z), -0.24, 0.24);
  function v(x, h, z) {
    const a = at(
      c.x + x + z * yaw,
      h + 0.025 * Math.sin(now * 19 + c.i) + Math.abs(x) * 0.012,
      d + z,
    );
    return a;
  }
  function band(z, h, w, z2, h2, w2, col) {
    poly(col, v(-w, h, z), v(w, h, z), v(w2, h2, z2), v(-w2, h2, z2));
  }
  function panel(x, y, w, h, z, col) {
    poly(col, v(x, y, z), v(x + w, y, z), v(x + w, y + h, z), v(x, y + h, z));
  }
  band(-2.3, 0, 1.19, 2, 0, 1.19, '#100a21aa');
  for (const k of [-1, 1]) {
    if (c.boost > 0) {
      poly(
        '#39e5ff88',
        v(k * 0.5, 0.22, -1.93),
        v(k * 0.91, 0.22, -1.93),
        v(k * 0.78, 0.12, -4.1 - Math.sin(now * 40) * 0.4),
      );
      poly('#d4ffff', v(k * 0.55, 0.22, -2), v(k * 0.8, 0.22, -2), v(k * 0.7, 0.3, -3.3));
    }
    if (c.slip > 0.66 || c.boost > 0 || c.hit > 0) {
      for (let j = 0; j < 9; j++) {
        const phase = fract(j / 9 + now * 2.6);
        const a = v(k * (0.88 + 0.34 * phase), 0.16 + phase * 0.55, -1.68 - phase * 2.9);
        dot(a[0], a[1], s * (0.08 + 0.32 * phase), c.hit > 0 ? '#ff974933' : '#fee0ed29');
      }
    }
    for (const z of [-1.55, 1.25]) {
      const a = v(k * 1.05, 0.37, z);
      rect(a[0] - s * 0.22, a[1] - 0.37 * s, 0.44 * s, 0.74 * s, ink);
    }
    poly(ink, v(k * 0.42, 0.38, -1.45), v(k * 1.12, 0.42, -1.6), v(k * 0.4, 0.23, -0.83));
    poly(
      paint,
      v(k * 0.86, 0.14, -0.9),
      v(k * 0.86, 0.55, -0.9),
      v(k * 0.53, 0.5, 1.25),
      v(k * 0.42, 0.1, 1.52),
    );
    panel(k * 0.53 - 0.05, 0.3, 0.1, 0.68, -1.82, ink);
  }
  band(2.15, 0.2, 1.15, 1.83, 0.25, 1.15, paint);
  band(2.1, 0.26, 0.18, 0.2, 0.67, 0.49, paint);
  band(0.36, 0.65, 0.42, -0.67, 0.98, 0.34, ink);
  const helmet = v(0, 1, 0.07);
  dot(helmet[0], helmet[1], s * 0.27, c.stripe);
  band(-0.45, 1.2, 0.23, -1.84, 0.45, 0.56, paint);
  band(-0.46, 1.21, 0.08, -1.84, 0.46, 0.1, c.stripe);
  panel(-0.55, 0.16, 1.1, 0.32, -1.85, ink);
  panel(-0.12, 0.22, 0.24, 0.14, -1.87, '#ff3050');
  band(-1.62, 1.02, 1.09, -2.06, 0.91, 1.09, paint);
  panel(-1.08, 0.76, 2.16, 0.17, -2.07, paint);
  panel(-1.08, 0.76, 2.16, 0.05, -2.08, c.stripe);
  for (const k of [-1, 1]) panel(k * 1.06 - 0.06, 0.62, 0.12, 0.52, -2.07, ink);
  if (self || d < 36)
    textAt(String(c.i + 1).padStart(2, '0'), p[0], v(0, 0.83, -2.1)[1], s * 0.18, 'white');
  if (!self && d < 78) {
    const a = v(0, 1.84, 0),
      f = clamp(s * 0.44, 10 * scale, 16 * scale);
    textAt('#' + (c.i + 1) + ' ' + c.name, a[0], a[1], f, 'white');
  }
}
function particle(e, d, t) {
  const s = t - e.t;
  if (s < 0) return;
  const burst = e.kind === 'boom';
  for (let k = 0; k < (burst ? 32 : 11); k++) {
    const x = e.x + (noise(31 * k) - 0.5) * s * (burst ? 11 : 5);
    const h = 0.4 + Math.max(0, s * (2 + noise(k) * 9) - s * s * 8);
    const a = at(x, h, d + s * 2 * noise(k));
    ctx.globalAlpha = clamp(1 - s, 0, 1);
    dot(
      a[0],
      a[1],
      a[2] * (burst ? 0.12 + 0.54 * s : 0.06),
      e.kind === 'nitro' ? '#41ffff' : k % 2 ? '#ffad39' : '#fff0a2',
    );
  }
  ctx.globalAlpha = 1;
}
function render(r, idx, t) {
  scene = r;
  focus = idx;
  now = t;
  const c = r.cars[idx];
  F = Math.max(H * 0.62, Math.min(W * 0.86, H * 1.12)) * (1 - 0.12 * clamp((c.v - 55) / 26, 0, 1));
  build(c);
  backdrop(c);
  ctx.save();
  if (c.hit > 0)
    ctx.translate(6 * scale * Math.sin(t * 68) * c.hit, 6 * scale * Math.cos(t * 49) * c.hit);
  const objects = [];
  for (const b of r.cars) {
    const d = gap(b.z, camZ);
    if (d > 4 && d < 220 && (!b.done || b.i === idx))
      objects.push([d - 2.25, () => car(b, d, b.i === idx)]);
  }
  for (const [group, mine] of [
    [r.shots, false],
    [r.mines, true],
  ]) {
    for (const b of group) {
      const d = gap(b.z, camZ);
      if (d > 2 && d < 145)
        objects.push([
          d,
          () => {
            const p = at(b.x, mine ? 0.22 : 0.75, d);
            if (!mine) line(p, at(b.x, 0.75, d - 1.7), '#ffb231', p[2] * 0.18);
            dot(p[0], p[1], p[2] * (mine ? 0.51 : 0.23), mine ? '#160f25' : '#ffe284');
            dot(p[0], p[1], p[2] * 0.14, mine ? '#ff2646' : 'white');
          },
        ]);
    }
  }
  for (const e of r.events) {
    const d = gap(e.z, camZ);
    if (d > 1 && d < 100) objects.push([d, () => particle(e, d, r.time)]);
  }
  objects.sort((a, b) => a[0] - b[0]);
  for (let i = Math.floor((camZ + 230) / 2) * 2; i > camZ; i -= 2) {
    segment(i);
    while (objects.length && objects[objects.length - 1][0] >= i - camZ) objects.pop()[1]();
  }
  while (objects.length) objects.pop()[1]();
  ctx.restore();
  if (c.boost) {
    for (let i = 0; i < 25; i++) {
      const x = W * (i % 2 ? 1.2 : -0.2),
        y = noise(i) * H;
      const k = 0.5 + fract(t * 2 + noise(i + 18)) * 0.5;
      line([W / 2 + (x - W / 2) * k, Y + (y - Y) * k], [x, y], '#b4f7ff55', scale * 1.6);
    }
  }
}
const $ = (id) => document.getElementById(id);
const live = location.hash === '#race';
let tapped = {};
let mode = live ? 'connecting' : 'demo',
  state = race([]),
  keys = {},
  driver = 0,
  paused = false,
  prev = 0,
  acc = 0,
  lastSent = 0,
  packet = null,
  received = 0,
  seen = 0,
  audio = null,
  synth,
  volume;
state.time = 0;
state.cars.forEach((c, i) => {
  c.z = 160 + i * 8;
  c.v = 50;
});
function tone(hz, end, seconds) {
  if (!audio || audio.state !== 'running') return;
  const osc = audio.createOscillator(),
    gain = audio.createGain(),
    t = audio.currentTime;
  osc.type = 'triangle';
  osc.frequency.value = hz;
  osc.frequency.exponentialRampToValueAtTime(end, t + seconds);
  gain.gain.value = 0.25;
  gain.gain.exponentialRampToValueAtTime(0.001, t + seconds);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start();
  osc.stop(t + seconds);
}
function sound() {
  if (!audio) {
    audio = new AudioContext();
    synth = audio.createOscillator();
    synth.type = 'sawtooth';
    volume = audio.createGain();
    volume.gain.value = 0.024;
    const low = audio.createBiquadFilter();
    low.frequency.value = 210;
    synth.connect(low);
    low.connect(volume);
    volume.connect(audio.destination);
    synth.start();
  } else if (audio.state === 'running') {
    audio.suspend();
    $('sound').textContent = 'Sound off';
    return;
  }
  audio.resume();
  $('sound').textContent = 'Sound on';
}
$('sound').onclick = sound;
function begin() {
  mode = 'race';
  state = race([$('nickname').value.trim().slice(0, 16) || 'You']);
  state.cars[0].paint = $('paint').value;
  state.cars[0].stripe = $('stripe').value;
  $('garage').hidden = true;
  seen = 0;
  driver = 0;
  tapped = {};
  keys = {};
  paused = false;
  acc = 0;
  $('result').hidden = true;
  $('pause').textContent = 'Ⅱ';
}
function pause() {
  if (live || channel || mode !== 'race') return;
  paused = !paused;
  keys = {};
  $('pause').textContent = paused ? '▶' : 'Ⅱ';
}
$('start').onclick = () => {
  solo = true;
  showGarage('driver');
};
$('pause').onclick = pause;
$('watch').onclick = () => {
  driver = (driver + 1) % state.cars.length;
};
function input() {
  return {
    steer: Number(!!keys.right) - Number(!!keys.left),
    brake: !!keys.brake,
    boost: !!keys.boost,
    fire: !!keys.fire,
    mine: !!keys.mine,
  };
}
function controls() {
  const u = { ...input(), ...tapped };
  tapped = {};
  return u;
}
function transmit() {
  if (channel?.open && mode === 'race') channel.send({ action: 'drive', input: controls() });
  if (live && mode === 'race')
    parent.postMessage({ kind: 'drive', input: controls() }, location.origin);
}
function setKey(k, b) {
  if (b && ['boost', 'fire', 'mine'].includes(k)) tapped[k] = true;
  keys[k] = b;
  document.querySelector('[data-key="' + k + '"]')?.classList.toggle('held', b);
  transmit();
}
for (const b of document.querySelectorAll('[data-key]')) {
  b.onpointerdown = (e) => {
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    setKey(b.dataset.key, true);
  };
  b.onlostpointercapture = b.onpointercancel = b.onpointerup = () => setKey(b.dataset.key, false);
}
const bindings = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyS: 'brake',
  ArrowDown: 'brake',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
  ArrowUp: 'boost',
  KeyM: 'mine',
  Space: 'fire',
};
window.onkeydown = window.onkeyup = (e) => {
  const on = e.type === 'keydown';
  if (e.repeat) return;
  if (on && e.code === 'Enter' && mode === 'demo') {
    e.preventDefault();
    $('start').onclick();
  }
  if (on && e.code === 'KeyP') pause();
  if (bindings[e.code]) {
    e.preventDefault();
    setKey(bindings[e.code], on);
  }
};
window.onblur = () => {
  for (const k of Object.keys(keys)) setKey(k, false);
  if (!paused && !live && mode === 'race') pause();
};
window.onresize = resize;
resize();
if (live) {
  $('title').hidden = true;
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== parent) return;
    if (e.data?.kind === 'garage') displayGrid(e.data);
    if (e.data?.kind === 'closed') report(e.data.reason);
    if (e.data?.kind === 'track') receiveRace(e.data.race, e.data.seat);
  });
  parent.postMessage({ kind: 'track-ready' }, location.origin);
}
function remote(t, dt) {
  if (!packet) return;
  const age = clamp((t - received) / 1000, 0, 0.105),
    smooth = 1 - Math.exp(-dt * 24);
  const cars = packet.cars.map((c, i) => {
    const old = state.cars[i],
      roll = packet.time > 0 && !c.done ? age : 0;
    return {
      ...c,
      x: old.x + (c.x + c.dx * roll - old.x) * smooth,
      z: old.z + (c.z + c.v * roll - old.z) * smooth,
    };
  });
  state = { ...packet, time: packet.time + age, cars };
  if (t - lastSent > 100) {
    transmit();
    lastSent = t;
  }
}
function results() {
  mode = 'results';
  const win = $('result');
  win.replaceChildren();
  win.hidden = false;
  const h = document.createElement('strong');
  h.textContent = state.order.length
    ? 'Winner · #' + (state.order[0] + 1) + ' ' + state.cars[state.order[0]].name
    : 'No finishers';
  win.append(h);
  ranking(state).forEach((c, i) => {
    const row = document.createElement('div'),
      a = document.createElement('span'),
      b = document.createElement('span');
    a.textContent = i + 1 + '  #' + (c.i + 1) + ' ' + c.name;
    b.textContent = c.done ? c.done.toFixed(3) + ' s' : 'DNF';
    row.style.borderLeft = '6px solid ' + c.paint;
    row.append(a, b);
    win.append(row);
  });
  if (!live) {
    const b = document.createElement('button');
    b.className = 'lime';
    b.textContent = solo ? 'Race again' : 'New lobby';
    b.onclick = solo ? begin : () => location.assign(location.pathname + '?new=' + Date.now());
    win.append(b);
  }
}
function loop(t) {
  const dt = clamp((t - prev) / 1000, 0, 0.09);
  prev = t;
  if (live || channel) remote(t, dt);
  else if (grid || mode === 'garage') {
  } else if (!paused) {
    acc += dt;
    while (acc >= 1 / 60) {
      stepRace(state, mode === 'demo' ? [] : [controls()], 1 / 60);
      acc -= 1 / 60;
    }
    if (mode === 'demo' && state.time > 30) {
      state = race([]);
      state.time = 0;
      state.cars.forEach((c, i) => {
        c.z = 160 + i * 8;
        c.v = 50;
      });
    }
  }
  const c = state.cars[driver],
    demo = mode === 'demo';
  render(state, driver, state.time);
  if (audio) {
    synth.frequency.value = 40 + c.v * 1.6 + ((c.v * 1.9) % 36);
    volume.gain.value = paused || c.done ? 0 : 0.025;
  }
  for (const e of state.events)
    if (e.id > seen) {
      seen = e.id;
      if (Math.abs(gap(e.z, c.z)) < 28 && e.kind !== 'spark')
        tone(e.kind === 'boom' ? 130 : 260, e.kind === 'boom' ? 26 : 740, 0.31);
    }
  if (!demo && state.finished && mode !== 'results') results();
  $('sound').hidden = !demo && !paused;
  $('title').hidden = !demo;
  if (mode === 'garage') {
    requestAnimationFrame(loop);
    return;
  }
  $('hud').hidden = demo || mode === 'connecting' || mode === 'results';
  $('pause').hidden = live || !!channel || mode !== 'race';
  $('pad').hidden = mode !== 'race' || !!c.done || paused;
  $('watch').hidden = mode !== 'watch';
  $('driver').textContent = '#' + (driver + 1) + ' ' + c.name;
  $('tower').hidden = demo || mode === 'results';
  $('tower').textContent = ranking(state)
    .slice(0, mode === 'watch' ? Math.max(4, Math.floor((innerHeight - 195) / 23)) : 5)
    .map(
      (a, i) => String(i + 1).padStart(2, '0') + '  ' + a.name.slice(0, 11) + (a.done ? ' ✓' : ''),
    )
    .join('\n');
  $('lights').hidden = demo || state.time >= 0;
  if (state.time < 0) $('lights').textContent = '●'.repeat(clamp(6 - Math.ceil(-state.time), 1, 5));
  $('lap').textContent = 'LAP ' + clamp(Math.floor(c.z / L) + 1, 1, 2) + ' / 2';
  $('rank').textContent =
    ranking(state).findIndex((x) => x.i === driver) + 1 + ' / ' + state.cars.length;
  $('velocity').textContent = Math.round(c.v * 3.6);
  $('energy').style.transform = 'scaleX(' + c.energy / 100 + ')';
  $('ammo').textContent = state.expiry
    ? 'Finish in ' + Math.max(0, Math.ceil(Math.min(210, state.expiry) - state.time)) + 's'
    : c.cool
      ? 'Reload ' + c.cool.toFixed(1)
      : 'Weapons ready';
  $('message').textContent =
    demo || mode === 'results'
      ? ''
      : paused
        ? 'PAUSED'
        : mode === 'connecting'
          ? 'CONNECTING'
          : (live || channel) && t - received > 2000
            ? channel
              ? 'RELOAD TO REJOIN'
              : 'RECONNECTING'
            : state.time < 0
              ? Math.ceil(-state.time)
              : state.time < 0.8
                ? 'GO!'
                : c.done
                  ? 'FINISHED'
                  : c.hit > 0.2
                    ? 'HIT!'
                    : c.boost > 0.6
                      ? 'TURBO'
                      : Math.abs(c.x) > 6.9
                        ? 'OFF ROAD'
                        : '';
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// The standalone demo uses the screen as the authority. Embedded play uses Socket.IO.
let roomPeer,
  channel,
  grid,
  role = '',
  invite = '',
  solo = false,
  seatIndex = -1;
function showGarage(next) {
  role = next;
  mode = 'garage';
  $('garage').hidden = false;
  $('title').hidden = true;
  $('sound').hidden = true;
  $('custom').hidden = $('station').hidden = true;
  $('launch').hidden = true;
  $('backGP').hidden = live;
  $('garageTitle').textContent = role === 'host' ? 'Starting grid' : 'Choose your livery';
  $('nameField').hidden = live;
  $('custom').hidden = role === 'host';
  $('ready').textContent = solo ? 'Start practice' : 'Join grid';
  $('notice').textContent = live
    ? 'Connecting to room…'
    : solo
      ? 'Race 19 computer drivers'
      : 'Connecting…';
}
function displayGrid({ drivers, seat }) {
  if (mode !== 'garage') return;
  seatIndex = seat;
  $('lineup').replaceChildren();
  drivers.forEach((p, i) => {
    const li = document.createElement('li');
    li.style.borderColor = p.paint;
    li.textContent = '#' + (i + 1) + ' ' + p.name + (seat === i ? ' • You' : '');
    $('lineup').append(li);
  });
  if (role === 'host') {
    $('launch').hidden = false;
    $('launch').disabled = drivers.length < 2;
  } else $('ready').textContent = seat >= 0 ? 'Update car' : 'Join grid';
  $('notice').textContent =
    drivers.length +
    ' / 20 drivers · ' +
    (seat >= 0
      ? 'You’re on the grid. Waiting for lights.'
      : role === 'host'
        ? 'Start with 2 or more drivers.'
        : drivers.length >= 20
          ? 'Grid full'
          : 'Choose colors and join the grid.');
}
function receiveRace(r, seat) {
  if (!packet) {
    state = JSON.parse(JSON.stringify(r));
    driver = Math.max(0, seat);
    $('garage').hidden = true;
  }
  packet = r;
  received = performance.now();
  if (mode !== 'results') mode = seat < 0 ? 'watch' : 'race';
}
function loadLib(url) {
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = ok;
    s.onerror = fail;
    document.head.append(s);
  });
}
function report(msg) {
  $('notice').textContent = msg;
}
function sendGarage(data) {
  if (live) parent.postMessage({ kind: 'garage', input: data }, location.origin);
  else if (channel?.open) channel.send(data);
  else report('Waiting for a connection. Try again shortly.');
}
$('paint').oninput = $('stripe').oninput = () => {
  $('bodyPaint').setAttribute('fill', $('paint').value);
  $('bodyStripe').setAttribute('fill', $('stripe').value);
};
$('custom').onsubmit = (e) => {
  e.preventDefault();
  if (solo) {
    begin();
    return;
  }
  sendGarage({
    action: 'join',
    name: $('nickname').value,
    paint: $('paint').value,
    stripe: $('stripe').value,
  });
};
$('launch').onclick = () => {
  if (live) sendGarage({ action: 'start' });
  else if (grid && launch(grid)) {
    state = grid.state;
    mode = 'watch';
    driver = 0;
    seen = 0;
    $('garage').hidden = true;
  }
};
$('share').onclick = async () => {
  try {
    await navigator.clipboard.writeText(invite);
    $('share').textContent = 'Copied!';
  } catch {
    window.prompt('Copy invite link', invite);
  }
};
$('backGP').onclick = () => {
  if (solo) {
    solo = false;
    mode = 'demo';
    $('garage').hidden = true;
  } else location.assign(location.pathname + '?reset=' + Date.now());
};
$('hostGP').onclick = () => startPeer('');
function hostPeer() {
  grid = garage();
  const peers = new Map();
  function publish() {
    const drivers = roster(grid);
    displayGrid({ drivers, seat: -1 });
    for (const [key, c] of peers)
      if (c.open) c.send({ drivers, seat: grid.drivers.findIndex((p) => p.id === key) });
  }
  roomPeer.on('connection', (c) => {
    const key = c.metadata?.ticket;
    if (
      typeof key !== 'string' ||
      key.length > 64 ||
      (!peers.has(key) && peers.size >= 20) ||
      (grid.state && !grid.drivers.some((p) => p.id === key))
    ) {
      c.on('open', () => {
        c.send({ error: 'Grid full or race started' });
        setTimeout(() => c.close(), 800);
      });
      return;
    }
    const old = peers.get(key);
    peers.set(key, c);
    old?.close();
    c.on('open', () => {
      if (!grid.state) publish();
    });
    c.on('error', () => c.close());
    c.on('data', (u) => {
      if (peers.get(key) !== c) return;
      if (u?.action === 'join' && !grid.state) {
        const error = enter(grid, key, u.name, u.paint, u.stripe);
        if (error) c.send({ error });
        else publish();
      }
      if (u?.action === 'drive')
        drive(
          grid,
          grid.drivers.findIndex((p) => p.id === key),
          u.input,
          performance.now(),
        );
    });
    c.on('close', () => {
      if (peers.get(key) !== c) return;
      peers.delete(key);
      leave(grid, key);
      if (!grid.state) publish();
    });
  });
  let prev = performance.now(),
    acc = 0,
    tick = 0;
  setInterval(() => {
    const t = performance.now();
    acc += Math.min(0.15, (t - prev) / 1000);
    prev = t;
    while (acc >= 1 / 60) {
      advanceGrid(grid, t, 1 / 60);
      acc -= 1 / 60;
    }
    if (!grid.state || ++tick % (grid.state.finished ? 30 : 2)) return;
    for (const [key, c] of peers) {
      const seat = grid.drivers.findIndex((p) => p.id === key);
      if (seat < 0) {
        if (tick % 30 === 0 && c.open) c.send({ error: 'Race started. Join the next grid.' });
        continue;
      }
      if (c.open && (c.dataChannel?.bufferedAmount ?? 0) < 32000)
        c.send({ race: grid.state, seat });
    }
  }, 1000 / 30);
  roomPeer.on('open', async (id) => {
    invite = location.origin + location.pathname + '#join=' + id;
    $('station').hidden = false;
    publish();
    try {
      await loadLib('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js');
      const qr = qrcode(0, 'M');
      qr.addData(invite);
      qr.make();
      $('qr').innerHTML = qr.createSvgTag(4, 16);
    } catch {
      $('qr').textContent = 'QR unavailable. Copy invite instead.';
    }
  });
}
async function startPeer(remoteId) {
  showGarage(remoteId ? 'driver' : 'host');
  try {
    await loadLib('https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js');
    roomPeer = new Peer();
    roomPeer.on('error', () =>
      report('Connection failed. Check your network and reopen the invite.'),
    );
    if (!remoteId) {
      hostPeer();
      return;
    }
    const k = 'sunset-' + remoteId;
    const ticket = sessionStorage.getItem(k) || crypto.randomUUID();
    sessionStorage.setItem(k, ticket);
    roomPeer.on('open', () => {
      channel = roomPeer.connect(remoteId, { metadata: { ticket }, serialization: 'json' });
      channel.on('error', () => report('Reload to rejoin the host.'));
      channel.on('data', (data) => {
        if (data.error) report(data.error);
        else if (data.drivers) displayGrid(data);
        else if (data.race) receiveRace(data.race, data.seat);
      });
      channel.on('close', () => {
        report('Room disconnected. Reload to reconnect.');
        if (packet) $('message').textContent = 'RELOAD TO REJOIN';
      });
    });
  } catch {
    report('Could not open multiplayer. Check your connection and reload.');
  }
}
if (live) showGarage(location.search === '?host' ? 'host' : 'driver');
else if (location.hash.startsWith('#join=')) startPeer(location.hash.slice(6));
