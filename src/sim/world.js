// Lumen Deep — simulation core. Pure JS, no DOM; runs in browser and Node.
import { createRng } from './rng.js';
import { randomGenome, mutate, distance, think, IN, N_IN, N_HID, N_OUT, OUT } from './genome.js';
import { speciesName } from './names.js';

export const TICK_DT = 1 / 30;

const CELL = 128;
const MAX_FOOD = 1800;
const PLANKTON_PER_SEC = 55;
const PLANKTON_ENERGY = 9;
const SPECIATION_DISTANCE = 0.65;
const MIN_POPULATION = 12;
const SOFT_CAP = 480;
const HISTORY_EVERY = 30;
const HISTORY_MAX = 600;

const TAU = Math.PI * 2;

// ---- environmental geography
const VENT_RADIUS = 140;          // vent food scatter radius
const VENT_HEAT_RADIUS = 80;      // metabolism raised within this distance
const VENT_HEAT = 0.3;            // +30% metabolism at the vent mouth, fading to 0 at the heat radius
const VENT_PER_SEC = 4;           // vent food items per second at full output
const VENT_ENERGY = PLANKTON_ENERGY * 1.6;
const VENT_FOOD_LIFE = 30 * 45;   // vent food dissolves after 45 s
const VENT_PULSE_TICKS = 720;     // slow breathing of vent output (24 s)
const SEASON_TICKS = 7200;        // one full year = 4 sim-minutes
const SEASON_AMP = 0.55;          // plankton multiplier ranges 1 ± 0.55
export const SEASONS = ['Bloom', 'Waning', 'Scarcity', 'Return'];
const SEASON_HUES = { Bloom: 130, Waning: 48, Scarcity: 215, Return: 175 };

export const DEFAULT_PARAMS = {
  plankton: 1,        // multiplier on plankton spawn rate (0..3)
  mutation: 1,        // multiplier on mutation rate (0..4)
  speciation: SPECIATION_DISTANCE, // genetic distance to found a new species (0.3..1.2)
  metabolism: 1,      // multiplier on energy costs (0.5..2)
  predation: 1,       // multiplier on predator attack success (0..2)
  immigration: true,  // spawn random newcomers when population collapses
  seasons: true,      // slow plankton cycle (Bloom/Waning/Scarcity/Return); false => multiplier 1
};
export const PARAM_RANGES = {
  plankton: [0, 3], mutation: [0, 4], speciation: [0.3, 1.2], metabolism: [0.5, 2], predation: [0, 2],
};
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------- world
export function createWorld({ seed = (Math.random() * 2 ** 31) | 0, width = 3200, height = 2000, creatures = 60 } = {}) {
  const rng = createRng(seed);
  const world = {
    seed, width, height,
    tick: 0,
    creatures: [],
    food: [],
    species: new Map(),
    events: [],
    history: [],
    totals: { births: 0, deaths: 0, speciesEver: 0 },
    // internals (non-enumerable-ish by convention: underscore)
    _rng: rng,
    _nextId: 1,
    _currents: [],
    _grid: null,
    _scratch: { inp: new Float32Array(N_IN), out: new Float32Array(N_OUT), hid: new Float32Array(N_HID) },
    _nextBloom: 600,
    vents: [],                  // [{x,y,r,strength,hue,phase,output}] thermal vents (output 0..1 current pulse)
    rocks: [],                  // [{x,y,r,pts:[[x,y],...]}] reef obstacles: circle for collision, pts for drawing
    season: null,               // {phase 0..1, name, plankton multiplier, index}
    // Live-tunable environment knobs (UI may mutate these at any time).
    params: { ...DEFAULT_PARAMS },
  };
  for (let i = 0; i < 5; i++) {
    world._currents.push({
      x: rng.range(150, width - 150), y: rng.range(150, height - 150),
      a: rng.range(0, TAU), s: rng.range(8, 20), hue: rng.range(150, 200),
    });
  }
  generateGeography(world);
  updateSeason(world, false);
  for (let i = 0; i < 900; i++) addPlankton(world);
  // Founders: a handful of distinct lineages so the tree of life starts bushy.
  const lineages = Math.max(1, Math.min(8, Math.round(creatures / 8)));
  const founders = [];
  for (let l = 0; l < lineages; l++) {
    const diet = l < Math.ceil(lineages * 0.75) ? rng.range(0, 0.2) : rng.range(0.8, 1);
    founders.push(randomGenome(rng, diet));
  }
  for (let i = 0; i < creatures; i++) {
    const g = founders[i % lineages];
    const genome = i < lineages ? g : mutate(rng, g, 0.5);
    const spId = i < lineages ? foundSpecies(world, genome, null) : world.creatures[i % lineages].speciesId;
    const c = addCreature(world, genome, rng.range(50, width - 50), rng.range(50, height - 50), {
      speciesId: spId, energyFrac: rng.range(0.4, 0.7),
    });
    pushOutOfRocks(world, c);
  }
  world.events.length = 0;
  sample(world);
  return world;
}

export function drainEvents(world) {
  const ev = world.events;
  world.events = [];
  return ev;
}

export function spawnFood(world, x, y, n = 25) {
  const rng = world._rng;
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt(rng.next()) * 70;
    const a = rng.range(0, TAU);
    addPlankton(world, x + Math.cos(a) * r, y + Math.sin(a) * r, true);
  }
}

export function creatureAt(world, x, y, r = 30) {
  let best = null, bd = r * r;
  for (const c of world.creatures) {
    const dx = c.x - x, dy = c.y - y;
    const d = dx * dx + dy * dy - c.radius * c.radius;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

// ---------------------------------------------------------------- geography
function generateGeography(world) {
  const rng = world._rng;
  const W = world.width, H = world.height;
  // Rocky reefs: convex-ish blobs, kept apart so passages remain between them.
  const nRocks = rng.int(4, 8);
  for (let tries = 0; world.rocks.length < nRocks && tries < 200; tries++) {
    const r = rng.range(55, 125);
    const m = r + 120;
    if (W <= 2 * m || H <= 2 * m) break;
    const x = rng.range(m, W - m), y = rng.range(m, H - m);
    if (world.rocks.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r + 110)) continue;
    // Outline: low-frequency lumps (elongation + a lobe) plus jitter, scaled so it fits the circle.
    const n = rng.int(10, 14);
    const a0 = rng.range(0, TAU);
    const e1 = rng.range(0.03, 0.11), p1 = rng.range(0, TAU), e2 = rng.range(0, 0.05), p2 = rng.range(0, TAU);
    const ang = [], ks = [];
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU + rng.range(-0.15, 0.15);
      ang.push(a);
      ks.push(0.9 + e1 * Math.cos(2 * (a - p1)) + e2 * Math.cos(3 * (a - p2)) + rng.range(-0.04, 0.04));
    }
    const kmax = Math.max(...ks) / 0.99;
    const pts = ang.map((a, i) => [
      Math.round((x + Math.cos(a) * r * ks[i] / kmax) * 10) / 10,
      Math.round((y + Math.sin(a) * r * ks[i] / kmax) * 10) / 10,
    ]);
    world.rocks.push({ x, y, r, pts });
  }
  // Thermal vents: away from edges, rocks and each other.
  const nVents = rng.int(3, 5);
  for (let tries = 0; world.vents.length < nVents && tries < 300; tries++) {
    const m = 220;
    if (W <= 2 * m || H <= 2 * m) break;
    const x = rng.range(m, W - m), y = rng.range(m, H - m);
    if (world.rocks.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + VENT_HEAT_RADIUS + 40)) continue;
    if (world.vents.some((v) => Math.hypot(v.x - x, v.y - y) < 520)) continue;
    world.vents.push({
      x, y, r: VENT_RADIUS, strength: rng.range(0.8, 1.2), hue: rng.range(30, 50),
      phase: rng.range(0, TAU), output: 1,
    });
  }
}

// True if (x,y) lies within `pad` of any rock.
export function insideRock(world, x, y, pad = 0) {
  const rocks = world.rocks;
  if (!rocks) return false;
  for (let i = 0; i < rocks.length; i++) {
    const o = rocks[i];
    const dx = x - o.x, dy = y - o.y, rr = o.r + pad;
    if (dx * dx + dy * dy < rr * rr) return true;
  }
  return false;
}

// Push a creature out of any rock it overlaps; kills the velocity component into the rock.
function pushOutOfRocks(world, c) {
  const rocks = world.rocks;
  if (!rocks) return;
  for (let i = 0; i < rocks.length; i++) {
    const o = rocks[i];
    let dx = c.x - o.x, dy = c.y - o.y;
    const rr = o.r + c.radius;
    const d2 = dx * dx + dy * dy;
    if (d2 >= rr * rr) continue;
    let d = Math.sqrt(d2);
    if (d < 1e-6) { dx = 1; dy = 0; d = 1; }
    const nx = dx / d, ny = dy / d;
    c.x = o.x + nx * rr; c.y = o.y + ny * rr;
    const vn = c.vx * nx + c.vy * ny;
    if (vn < 0) { c.vx -= vn * nx; c.vy -= vn * ny; }
  }
}

function seasonInfo(tick) {
  const phase = (tick % SEASON_TICKS) / SEASON_TICKS;
  const index = Math.min(3, (phase * 4) | 0);
  // Peak in the middle of Bloom (phase 0.125), trough in the middle of Scarcity (0.625).
  const plankton = 1 + SEASON_AMP * Math.sin(TAU * (phase + 0.125));
  return { phase, index, plankton };
}

function updateSeason(world, emit) {
  const enabled = world.params.seasons !== false;
  const { phase, index, plankton } = seasonInfo(world.tick);
  const name = SEASONS[index];
  const prev = world.season;
  world.season = { phase, name, plankton: enabled ? plankton : 1, index, enabled };
  if (emit && enabled && prev && prev.name !== name) {
    world.events.push({ type: 'season', name, x: world.width / 2, y: world.height / 2, hue: SEASON_HUES[name] });
  }
}

function addVentFood(world, v) {
  if (world.food.length >= MAX_FOOD) return null;
  const rng = world._rng;
  const r = Math.sqrt(rng.next()) * v.r;
  const a = rng.range(0, TAU);
  const x = v.x + Math.cos(a) * r, y = v.y + Math.sin(a) * r;
  if (x < 4 || x > world.width - 4 || y < 4 || y > world.height - 4 || insideRock(world, x, y, 3)) return null;
  const f = {
    id: world._nextId++, x, y,
    energy: VENT_ENERGY * rng.range(0.8, 1.2), kind: 'vent',
    hue: v.hue + rng.range(-8, 8), _eaten: false, _decay: VENT_FOOD_LIFE,
  };
  world.food.push(f);
  return f;
}

// ---------------------------------------------------------------- creation helpers
function addPlankton(world, x, y, force = false) {
  if (!force && world.food.length >= MAX_FOOD) return null;
  const rng = world._rng;
  if (x === undefined) {
    if (rng.chance(0.7)) {
      const c = rng.pick(world._currents);
      x = c.x + rng.gauss() * 130; y = c.y + rng.gauss() * 130;
      if (x < 4 || x > world.width - 4 || y < 4 || y > world.height - 4) {
        x = rng.range(0, world.width); y = rng.range(0, world.height);
      }
    } else {
      x = rng.range(0, world.width); y = rng.range(0, world.height);
    }
  }
  x = clamp(x, 4, world.width - 4); y = clamp(y, 4, world.height - 4);
  // Never inside a rock: retry a couple of random spots, else give up.
  for (let k = 0; insideRock(world, x, y, 3); k++) {
    if (k >= 3) return null;
    x = rng.range(4, world.width - 4); y = rng.range(4, world.height - 4);
  }
  const f = {
    id: world._nextId++,
    x, y,
    energy: PLANKTON_ENERGY * rng.range(0.7, 1.3), kind: 'plankton',
    hue: 150 + rng.next() * 60, _eaten: false,
  };
  world.food.push(f);
  return f;
}

function addCarcass(world, c) {
  world.food.push({
    id: world._nextId++, x: c.x, y: c.y,
    energy: 10 + c.maxEnergy * 0.35, kind: 'carcass', hue: 8 + world._rng.next() * 20, _eaten: false,
    _decay: 30 * 40,
  });
}

function deriveStats(genome) {
  const t = genome.traits;
  const radius = 3 + t.size * 7;
  return {
    radius,
    maxEnergy: 40 + 100 * t.size * t.size,
    speed: (t.speed * 95) / Math.sqrt(t.size),
    sense: t.sense * 150,
  };
}

function addCreature(world, genome, x, y, { parent = null, speciesId, energyFrac = 0.5, energy } = {}) {
  const s = deriveStats(genome);
  const rng = world._rng;
  const c = {
    id: world._nextId++,
    x, y, vx: 0, vy: 0,
    angle: rng.range(0, TAU),
    radius: s.radius,
    energy: energy ?? s.maxEnergy * energyFrac,
    maxEnergy: s.maxEnergy,
    age: 0,
    generation: parent ? parent.generation + 1 : 0,
    parentId: parent ? parent.id : null,
    speciesId,
    hue: genome.traits.hue,
    glow: genome.traits.glow,
    diet: genome.traits.diet,
    speed: s.speed,
    sense: s.sense,
    thrust: 0,
    pulse: 1,
    kills: 0,
    children: 0,
    genome,
    maxAge: Math.round(30 * (110 + 60 * genome.traits.size) * (0.85 + rng.next() * 0.3)),
    _mem: 0,
    _cool: 90,
    _attackCool: 0,
    _alive: true,
  };
  world.creatures.push(c);
  const sp = world.species.get(speciesId);
  if (sp) { sp.count++; if (sp.count > sp.peak) sp.peak = sp.count; }
  return c;
}

function foundSpecies(world, genome, parentSpecies) {
  const rng = world._rng;
  const id = ++world.totals.speciesEver;
  const sp = {
    id,
    name: speciesName(rng, genome.traits.diet, parentSpecies ? parentSpecies.name : null),
    hue: genome.traits.hue,
    parentId: parentSpecies ? parentSpecies.id : null,
    bornTick: world.tick,
    extinctTick: null,
    count: 0,
    peak: 0,
    diet: genome.traits.diet,
    founder: genome,
  };
  world.species.set(id, sp);
  return id;
}

// ---------------------------------------------------------------- spatial grid
// Flat counting-sort grid: items of cell k live in items[start[k] .. start[k+1]-1], in the same
// (insertion) order the old per-cell bucket arrays had, so neighbourhood scans visit candidates in
// exactly the same order (ties and rng draws stay deterministic). Cells of one grid row are
// contiguous, so a query scans one index range per row. Rebuilt once per tick, no allocation.
function makeLayer(n) {
  return { start: new Int32Array(n + 1), cursor: new Int32Array(n + 1), cell: new Int32Array(256), items: [] };
}

function fillLayer(layer, list, cols, rows, n) {
  const len = list.length;
  if (layer.cell.length < len) layer.cell = new Int32Array(Math.max(len, layer.cell.length * 2));
  const cell = layer.cell, start = layer.start, cursor = layer.cursor, items = layer.items;
  start.fill(0);
  const rmax = rows - 1, cmax = cols - 1;
  for (let i = 0; i < len; i++) {
    const e = list[i];
    let gy = (e.y / CELL) | 0, gx = (e.x / CELL) | 0;
    gy = gy < 0 ? 0 : gy > rmax ? rmax : gy;
    gx = gx < 0 ? 0 : gx > cmax ? cmax : gx;
    const k = gy * cols + gx;
    cell[i] = k;
    start[k + 1]++;
  }
  for (let k = 0; k < n; k++) { start[k + 1] += start[k]; cursor[k] = start[k]; }
  items.length = len;
  for (let i = 0; i < len; i++) items[cursor[cell[i]]++] = list[i];
}

function buildGrid(world) {
  const cols = Math.ceil(world.width / CELL), rows = Math.ceil(world.height / CELL);
  let g = world._grid;
  if (!g || g.cols !== cols || g.rows !== rows || !g.cl) {
    const n = cols * rows;
    g = world._grid = { cols, rows, n, cl: makeLayer(n), fl: makeLayer(n), births: [] };
  }
  fillLayer(g.cl, world.creatures, cols, rows, g.n);
  fillLayer(g.fl, world.food, cols, rows, g.n);
  return g;
}

// ---------------------------------------------------------------- step
export function step(world) {
  const rng = world._rng;
  const { inp, out, hid } = world._scratch;
  world.tick++;

  // Environment: drifting plankton currents & blooms.
  for (const cur of world._currents) {
    cur.a += rng.gauss() * 0.02;
    cur.x += Math.cos(cur.a) * cur.s * TICK_DT;
    cur.y += Math.sin(cur.a) * cur.s * TICK_DT;
    if (cur.x < 100 || cur.x > world.width - 100) { cur.a = Math.PI - cur.a; cur.x = clamp(cur.x, 100, world.width - 100); }
    if (cur.y < 100 || cur.y > world.height - 100) { cur.a = -cur.a; cur.y = clamp(cur.y, 100, world.height - 100); }
  }
  const P = world.params;
  updateSeason(world, true);
  let spawn = PLANKTON_PER_SEC * P.plankton * world.season.plankton * TICK_DT;
  while (spawn > 0) { if (rng.next() < spawn) addPlankton(world); spawn -= 1; }
  if (world.tick >= world._nextBloom) {
    world._nextBloom = world.tick + rng.int(30 * 15, 30 * 35);
    const cur = rng.pick(world._currents);
    for (let i = 0; i < 70; i++) addPlankton(world, cur.x + rng.gauss() * 90, cur.y + rng.gauss() * 90, true);
    world.events.push({ type: 'bloom', x: cur.x, y: cur.y, hue: cur.hue });
  }
  // Thermal vents: steady (slowly pulsing) warm food.
  const vents = world.vents || (world.vents = []);
  const rocks = world.rocks || (world.rocks = []);
  for (const v of vents) {
    v.output = 0.675 + 0.325 * Math.sin((world.tick / VENT_PULSE_TICKS) * TAU + v.phase);
    let n = VENT_PER_SEC * v.strength * v.output * TICK_DT;
    while (n > 0) { if (rng.next() < n) addVentFood(world, v); n -= 1; }
  }

  const g = buildGrid(world);
  const births = [];
  const W = world.width, H = world.height;
  const crowded = world.creatures.length > SOFT_CAP;

  for (const c of world.creatures) {
    if (!c._alive) continue;
    c.age++;
    const ca = Math.cos(c.angle), sa = Math.sin(c.angle);

    // --- senses
    let bestF = null, bestFS = 0;
    const sr2 = c.sense * c.sense;
    forNear(g, g.f, c.x, c.y, c.sense, (f) => {
      if (f._eaten) return;
      const dx = f.x - c.x, dy = f.y - c.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > sr2) return;
      const v = foodValue(c, f);
      if (v < 0.15) return;
      const score = v / (d2 + 400);
      if (score > bestFS) { bestFS = score; bestF = f; }
    });
    let bestO = null, bestOD = sr2;
    forNear(g, g.c, c.x, c.y, c.sense, (o) => {
      if (o === c || !o._alive) return;
      const dx = o.x - c.x, dy = o.y - c.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestOD) { bestOD = d2; bestO = o; }
    });

    inp.fill(0);
    if (bestF) {
      const dx = bestF.x - c.x, dy = bestF.y - c.y, d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      inp[IN.FOOD_X] = (dx * ca + dy * sa) / d;
      inp[IN.FOOD_Y] = (-dx * sa + dy * ca) / d;
      inp[IN.FOOD_NEAR] = 1 - d / c.sense;
    }
    if (bestO) {
      const dx = bestO.x - c.x, dy = bestO.y - c.y, d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      inp[IN.OTH_X] = (dx * ca + dy * sa) / d;
      inp[IN.OTH_Y] = (-dx * sa + dy * ca) / d;
      inp[IN.OTH_NEAR] = 1 - d / c.sense;
      inp[IN.OTH_SIZE] = clamp((bestO.radius - c.radius) / 8, -1, 1);
      inp[IN.OTH_DIET] = bestO.diet * 2 - 1;
      inp[IN.OTH_KIN] = bestO.speciesId === c.speciesId ? 1 : -1;
    }
    inp[IN.ENERGY] = c.energy / c.maxEnergy * 2 - 1;
    // Wall: steer toward centre when heading toward a nearby wall.
    const lx = c.x + ca * 140, ly = c.y + sa * 140;
    if (lx < 0 || lx > W || ly < 0 || ly > H) {
      const tx = W / 2 - c.x, ty = H / 2 - c.y, td = Math.hypot(tx, ty) + 1e-6;
      const side = (-tx * sa + ty * ca) / td;
      inp[IN.WALL] = side >= 0 ? Math.max(side, 0.6) : Math.min(side, -0.6);
    } else if (rocks.length) {
      // Rocks ahead (same look-ahead, plus a nearer probe): steer away from the rock centre.
      for (let i = 0; i < rocks.length; i++) {
        const o = rocks[i];
        const mx = c.x + ca * 70, my = c.y + sa * 70;
        const rr = o.r + c.radius;
        if ((lx - o.x) ** 2 + (ly - o.y) ** 2 > rr * rr && (mx - o.x) ** 2 + (my - o.y) ** 2 > rr * rr) continue;
        const tx = c.x - o.x, ty = c.y - o.y, td = Math.hypot(tx, ty) + 1e-6;
        const side = (-tx * sa + ty * ca) / td;
        inp[IN.WALL] = side >= 0 ? Math.max(side, 0.6) : Math.min(side, -0.6);
        break;
      }
    }
    inp[IN.MEMORY] = c._mem;
    inp[IN.BIAS] = 1;
    inp[IN.CLOCK] = Math.sin(c.age * 0.05);

    // --- think & act
    think(c.genome.w, inp, out, hid);
    c._mem = out[OUT.MEMORY];
    const thrust = (out[OUT.THRUST] + 1) * 0.5;
    c.thrust = thrust;
    c.angle += out[OUT.TURN] * 4 * TICK_DT;
    if (c.angle > Math.PI) c.angle -= TAU; else if (c.angle < -Math.PI) c.angle += TAU;
    const acc = c.speed * 3 * thrust * TICK_DT;
    c.vx = c.vx * 0.9 + Math.cos(c.angle) * acc;
    c.vy = c.vy * 0.9 + Math.sin(c.angle) * acc;
    const sp = Math.hypot(c.vx, c.vy), max = c.speed * TICK_DT;
    if (sp > max) { c.vx *= max / sp; c.vy *= max / sp; }
    c.x += c.vx; c.y += c.vy;
    if (c.x < c.radius) { c.x = c.radius; c.vx = Math.abs(c.vx); }
    else if (c.x > W - c.radius) { c.x = W - c.radius; c.vx = -Math.abs(c.vx); }
    if (c.y < c.radius) { c.y = c.radius; c.vy = Math.abs(c.vy); }
    else if (c.y > H - c.radius) { c.y = H - c.radius; c.vy = -Math.abs(c.vy); }
    if (rocks.length) pushOutOfRocks(world, c);

    // --- metabolism
    const t = c.genome.traits;
    let heat = 1;
    for (let i = 0; i < vents.length; i++) {
      const v = vents[i];
      const dx = c.x - v.x, dy = c.y - v.y, d2 = dx * dx + dy * dy;
      if (d2 < VENT_HEAT_RADIUS * VENT_HEAT_RADIUS) heat += VENT_HEAT * (1 - Math.sqrt(d2) / VENT_HEAT_RADIUS);
    }
    const cost = (0.9 * t.size * t.size + 2.2 * t.speed * t.speed * thrust * thrust * t.size + 0.5 * t.sense * t.sense + 0.25 * t.glow) * TICK_DT * P.metabolism * heat;
    c.energy -= cost;
    c.pulse *= 0.93;
    if (c._cool > 0) c._cool--;
    if (c._attackCool > 0) c._attackCool--;

    // --- eat food in reach
    const reach = c.radius + 4;
    forNear(g, g.f, c.x, c.y, reach + 2, (f) => {
      if (f._eaten || c.energy >= c.maxEnergy) return;
      const dx = f.x - c.x, dy = f.y - c.y;
      if (dx * dx + dy * dy > reach * reach) return;
      const v = foodValue(c, f);
      if (v < 0.15) return;
      f._eaten = true;
      c.energy = Math.min(c.maxEnergy, c.energy + f.energy * v);
      c.pulse = Math.max(c.pulse, 0.5);
      if (f.kind === 'carcass' || rng.next() < 0.04) {
        world.events.push({ type: 'eat', x: f.x, y: f.y, hue: c.hue, creatureId: c.id, speciesId: c.speciesId });
      }
    });

    // --- predation
    if (c.diet > 0.4 && c._attackCool === 0) {
      const hungry = c.energy < c.maxEnergy * 0.3;
      forNear(g, g.c, c.x, c.y, c.radius + 16, (o) => {
        if (o === c || !o._alive || !c._alive) return;
        if (o.speciesId === c.speciesId && !hungry) return;
        if (c.radius * (0.65 + c.diet * 0.6) < o.radius) return;
        const dx = o.x - c.x, dy = o.y - c.y, rr = c.radius + o.radius + 2;
        if (dx * dx + dy * dy > rr * rr) return;
        if (c._attackCool > 0) return;
        c._attackCool = 12;
        if (rng.next() > (0.18 + 0.5 * c.diet - 0.2 * o.genome.traits.speed) * P.predation) return;
        o._alive = false;
        o._cause = 'predation';
        c.energy = Math.min(c.maxEnergy, c.energy + (o.energy * 0.7 + o.maxEnergy * 0.3) * (0.3 + 0.7 * c.diet));
        c.kills++;
        c.pulse = 1;
        world.events.push({ type: 'kill', x: o.x, y: o.y, hue: o.hue, creatureId: c.id, speciesId: c.speciesId, victimId: o.id });
      });
    }

    // --- reproduction
    if (!crowded && c._cool === 0 && c.age > 150 && c.energy > c.maxEnergy * t.fertility) {
      births.push(c);
    }

    // --- death
    if (c.energy <= 0) { c._alive = false; c._cause = 'starvation'; }
    else if (c.age > c.maxAge && rng.next() < 0.01) { c._alive = false; c._cause = 'age'; }
  }

  // Births
  for (const p of births) {
    if (!p._alive) continue;
    const genome = P.mutation > 0 ? mutate(rng, p.genome, P.mutation) : p.genome;
    const childMax = deriveStats(genome).maxEnergy;
    const give = Math.min(childMax * 0.45, p.energy * 0.45);
    p.energy -= give / 0.85;
    p._cool = 120;
    p.children++;
    p.pulse = 1;
    const parentSp = world.species.get(p.speciesId);
    let spId = p.speciesId;
    let speciated = false;
    if (parentSp && distance(genome, parentSp.founder) > P.speciation) {
      spId = foundSpecies(world, genome, parentSp);
      speciated = true;
    }
    const a = rng.range(0, TAU);
    const child = addCreature(world, genome, clamp(p.x + Math.cos(a) * p.radius * 2, 5, W - 5), clamp(p.y + Math.sin(a) * p.radius * 2, 5, H - 5), {
      parent: p, speciesId: spId, energy: give,
    });
    pushOutOfRocks(world, child);
    world.totals.births++;
    world.events.push({ type: 'birth', x: child.x, y: child.y, hue: child.hue, creatureId: child.id, speciesId: spId });
    if (speciated) {
      const sp = world.species.get(spId);
      world.events.push({ type: 'speciation', x: child.x, y: child.y, hue: sp.hue, creatureId: child.id, speciesId: spId, name: sp.name, parentName: parentSp.name });
    }
  }

  // Deaths & cleanup
  let anyDead = false;
  for (const c of world.creatures) {
    if (c._alive) continue;
    anyDead = true;
    world.totals.deaths++;
    if (c._cause !== 'predation') addCarcass(world, c);
    world.events.push({ type: 'death', x: c.x, y: c.y, hue: c.hue, creatureId: c.id, speciesId: c.speciesId, cause: c._cause });
    const sp = world.species.get(c.speciesId);
    if (sp) {
      sp.count--;
      if (sp.count <= 0 && sp.extinctTick === null) {
        sp.count = 0;
        sp.extinctTick = world.tick;
        world.events.push({ type: 'extinction', x: c.x, y: c.y, hue: sp.hue, speciesId: sp.id, name: sp.name });
      }
    }
  }
  if (anyDead) world.creatures = world.creatures.filter((c) => c._alive);

  let anyEaten = false;
  for (const f of world.food) {
    if (f._decay !== undefined && --f._decay <= 0) f._eaten = true; // carcasses & vent food dissolve
    if (f._eaten) anyEaten = true;
  }
  if (anyEaten) world.food = world.food.filter((f) => !f._eaten);

  // Immigration keeps the world from dying out completely.
  if (P.immigration && world.creatures.length < MIN_POPULATION && world.tick % 45 === 0) {
    const genome = randomGenome(rng);
    const spId = foundSpecies(world, genome, null);
    const c = addCreature(world, genome, rng.range(50, W - 50), rng.range(50, H - 50), { speciesId: spId, energyFrac: 0.7 });
    pushOutOfRocks(world, c);
    const sp = world.species.get(spId);
    world.events.push({ type: 'speciation', x: c.x, y: c.y, hue: sp.hue, creatureId: c.id, speciesId: spId, name: sp.name, immigrant: true });
  }

  if (world.tick % HISTORY_EVERY === 0) sample(world);
}

function sample(world) {
  const species = {};
  let grazers = 0, predators = 0;
  for (const c of world.creatures) {
    species[c.speciesId] = (species[c.speciesId] || 0) + 1;
    if (c.diet > 0.5) predators++; else grazers++;
  }
  world.history.push({ tick: world.tick, population: world.creatures.length, food: world.food.length, grazers, predators, species });
  if (world.history.length > HISTORY_MAX) world.history.shift();
}

// ---------------------------------------------------------------- god powers
// Kill a random fraction of creatures (optionally only within radius of x,y).
// Deaths/extinctions are processed on the next step(), so events flow normally.
export function cull(world, fraction = 0.5, x = null, y = null, radius = Infinity, cause = 'cataclysm') {
  const rng = world._rng;
  let n = 0;
  for (const c of world.creatures) {
    if (x !== null && Math.hypot(c.x - x, c.y - y) > radius) continue;
    if (rng.next() < fraction) { c._alive = false; c._cause = cause; n++; }
  }
  return n;
}

// Release a few random newcomers (each founds a new species).
export function introduce(world, n = 5, diet) {
  const rng = world._rng;
  const out = [];
  for (let i = 0; i < n; i++) {
    const genome = randomGenome(rng, diet);
    const spId = foundSpecies(world, genome, null);
    const c = addCreature(world, genome, rng.range(50, world.width - 50), rng.range(50, world.height - 50), { speciesId: spId, energyFrac: 0.8 });
    pushOutOfRocks(world, c);
    const sp = world.species.get(spId);
    world.events.push({ type: 'speciation', x: c.x, y: c.y, hue: sp.hue, creatureId: c.id, speciesId: spId, name: sp.name, immigrant: true });
    out.push(c);
  }
  return out;
}
