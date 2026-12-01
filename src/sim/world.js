// Lumen Deep — simulation core. Pure JS, no DOM; runs in browser and Node.
import { createRng } from './rng.js';
import { randomGenome, mutate, distance, think, IN, N_IN, N_HID, N_OUT, OUT, TRAITS, N_WEIGHTS } from './genome.js';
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

// Species names stay unique within a world: re-roll a few times, then fall
// back to a Roman-numeral suffix ("Vela lucens II").
function uniqueSpeciesName(world, rng, diet, parentName) {
  const taken = new Set();
  for (const sp of world.species.values()) taken.add(sp.name);
  let name = speciesName(rng, diet, parentName);
  for (let i = 0; i < 6 && taken.has(name); i++) name = speciesName(rng, diet, parentName);
  if (!taken.has(name)) return name;
  const ROMAN = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  for (const r of ROMAN) if (!taken.has(`${name} ${r}`)) return `${name} ${r}`;
  return `${name} ${world.totals.speciesEver + 1}`;
}

function foundSpecies(world, genome, parentSpecies) {
  const rng = world._rng;
  const id = ++world.totals.speciesEver;
  const sp = {
    id,
    name: uniqueSpeciesName(world, rng, genome.traits.diet, parentSpecies ? parentSpecies.name : null),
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
// Flat counting-sort grid: items of cell k live in slots start[k] .. start[k+1]-1, in the same
// (insertion) order the old per-cell bucket arrays had, so neighbourhood scans visit candidates in
// exactly the same order (ties and rng draws stay deterministic). Cells of one grid row are
// contiguous, so a query scans one slot range per row. Positions and flags are mirrored into
// typed arrays (structure-of-arrays) so the distance tests scan contiguous memory and only touch
// the entity object for real candidates. step() keeps the mirrors in sync (creature moves, kills,
// deaths, food eaten). Rebuilt once per tick without allocation.
//   food flags:     bit0 = eaten, bit1 = carcass
//   creature flags: bit0 = alive
function makeLayer(n) {
  return {
    start: new Int32Array(n + 1), cursor: new Int32Array(n + 1), items: [],
    cell: new Int32Array(0), slot: new Int32Array(0),
    xs: new Float64Array(0), ys: new Float64Array(0), flag: new Uint8Array(0),
  };
}

function fillLayer(layer, list, cols, rows, n, isFood) {
  const len = list.length;
  if (layer.cell.length < len) {
    const cap = Math.max(256, len, layer.cell.length * 2);
    layer.cell = new Int32Array(cap); layer.slot = new Int32Array(cap);
    layer.xs = new Float64Array(cap); layer.ys = new Float64Array(cap); layer.flag = new Uint8Array(cap);
  }
  const cell = layer.cell, slot = layer.slot, start = layer.start, cursor = layer.cursor, items = layer.items;
  const xs = layer.xs, ys = layer.ys, flag = layer.flag;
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
  for (let i = 0; i < len; i++) {
    const e = list[i];
    const j = cursor[cell[i]]++;
    slot[i] = j;
    items[j] = e;
    xs[j] = e.x; ys[j] = e.y;
    flag[j] = isFood ? (e._eaten ? 1 : 0) | (e.kind === 'carcass' ? 2 : 0) : (e._alive ? 1 : 0);
  }
}

function buildGrid(world) {
  const cols = Math.ceil(world.width / CELL), rows = Math.ceil(world.height / CELL);
  let g = world._grid;
  if (!g || g.cols !== cols || g.rows !== rows || !g.cl) {
    const n = cols * rows;
    g = world._grid = { cols, rows, n, cl: makeLayer(n), fl: makeLayer(n), births: [] };
  }
  fillLayer(g.cl, world.creatures, cols, rows, g.n, false);
  fillLayer(g.fl, world.food, cols, rows, g.n, true);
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
  const births = g.births;
  births.length = 0;
  const W = world.width, H = world.height;
  const list = world.creatures;
  const crowded = list.length > SOFT_CAP;
  const cols = g.cols, cmax = g.cols - 1, rmax = g.rows - 1;
  const cStart = g.cl.start, cItems = g.cl.items, fStart = g.fl.start, fItems = g.fl.items;
  const cX = g.cl.xs, cY = g.cl.ys, cFlag = g.cl.flag, cSlot = g.cl.slot;
  const fX = g.fl.xs, fY = g.fl.ys, fFlag = g.fl.flag;
  const nRocks = rocks.length, nVents = vents.length;
  const VH2 = VENT_HEAT_RADIUS * VENT_HEAT_RADIUS;

  // Neighbourhood scans below are inlined (no closures): for each grid row overlapping the query
  // box, scan the contiguous item range [start[row+x0], start[row+x1+1]). Visiting order and every
  // check are identical to the previous forNear(fn) version.
  for (let ci = 0, nC = list.length; ci < nC; ci++) {
    const c = list[ci];
    if (!c._alive) continue;
    c.age++;
    const ca = Math.cos(c.angle), sa = Math.sin(c.angle);
    const px = c.x, py = c.y, sense = c.sense;
    const cs = cSlot[ci];                                       // this creature's grid slot

    // --- senses
    const sr2 = sense * sense;
    const diet = c.diet;
    const vPl = 1 - diet * 0.95, vCa = 0.25 + diet * 0.75;   // food value: plankton/vent, carcass
    const plOk = !(vPl < 0.15), caOk = !(vCa < 0.15);
    let x0 = ((px - sense) / CELL) | 0, x1 = ((px + sense) / CELL) | 0;
    let y0 = ((py - sense) / CELL) | 0, y1 = ((py + sense) / CELL) | 0;
    x0 = x0 < 0 ? 0 : x0 > cmax ? cmax : x0; x1 = x1 < 0 ? 0 : x1 > cmax ? cmax : x1;
    y0 = y0 < 0 ? 0 : y0 > rmax ? rmax : y0; y1 = y1 < 0 ? 0 : y1 > rmax ? rmax : y1;
    let bestF = null, bestFS = 0;
    let bestO = null, bestOD = sr2;
    for (let gy = y0; gy <= y1; gy++) {
      const row = gy * cols;
      for (let j = fStart[row + x0], e = fStart[row + x1 + 1]; j < e; j++) {
        const fl = fFlag[j];
        if (fl & 1) continue;                                   // eaten
        const dx = fX[j] - px, dy = fY[j] - py;
        const d2 = dx * dx + dy * dy;
        if (d2 > sr2) continue;
        let v;
        if (!(fl & 2)) { if (!plOk) continue; v = vPl; } else { if (!caOk) continue; v = vCa; }
        const score = v / (d2 + 400);
        if (score > bestFS) { bestFS = score; bestF = fItems[j]; }
      }
    }
    for (let gy = y0; gy <= y1; gy++) {
      const row = gy * cols;
      for (let j = cStart[row + x0], e = cStart[row + x1 + 1]; j < e; j++) {
        if (j === cs || !(cFlag[j] & 1)) continue;             // self / dead
        const dx = cX[j] - px, dy = cY[j] - py;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestOD) { bestOD = d2; bestO = cItems[j]; }
      }
    }

    inp.fill(0);
    if (bestF) {
      const dx = bestF.x - px, dy = bestF.y - py, d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      inp[IN.FOOD_X] = (dx * ca + dy * sa) / d;
      inp[IN.FOOD_Y] = (-dx * sa + dy * ca) / d;
      inp[IN.FOOD_NEAR] = 1 - d / sense;
    }
    if (bestO) {
      const dx = bestO.x - px, dy = bestO.y - py, d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      inp[IN.OTH_X] = (dx * ca + dy * sa) / d;
      inp[IN.OTH_Y] = (-dx * sa + dy * ca) / d;
      inp[IN.OTH_NEAR] = 1 - d / sense;
      inp[IN.OTH_SIZE] = clamp((bestO.radius - c.radius) / 8, -1, 1);
      inp[IN.OTH_DIET] = bestO.diet * 2 - 1;
      inp[IN.OTH_KIN] = bestO.speciesId === c.speciesId ? 1 : -1;
    }
    inp[IN.ENERGY] = c.energy / c.maxEnergy * 2 - 1;
    // Wall: steer toward centre when heading toward a nearby wall.
    const lx = px + ca * 140, ly = py + sa * 140;
    if (lx < 0 || lx > W || ly < 0 || ly > H) {
      const tx = W / 2 - px, ty = H / 2 - py, td = Math.hypot(tx, ty) + 1e-6;
      const side = (-tx * sa + ty * ca) / td;
      inp[IN.WALL] = side >= 0 ? Math.max(side, 0.6) : Math.min(side, -0.6);
    } else if (nRocks) {
      // Rocks ahead (same look-ahead, plus a nearer probe): steer away from the rock centre.
      const mx = px + ca * 70, my = py + sa * 70;
      for (let i = 0; i < nRocks; i++) {
        const o = rocks[i];
        const rr = o.r + c.radius;
        if ((lx - o.x) ** 2 + (ly - o.y) ** 2 > rr * rr && (mx - o.x) ** 2 + (my - o.y) ** 2 > rr * rr) continue;
        const tx = px - o.x, ty = py - o.y, td = Math.hypot(tx, ty) + 1e-6;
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
    if (nRocks) pushOutOfRocks(world, c);
    const nx = c.x, ny = c.y;
    cX[cs] = nx; cY[cs] = ny;

    // --- metabolism
    const t = c.genome.traits;
    let heat = 1;
    for (let i = 0; i < nVents; i++) {
      const v = vents[i];
      const dx = nx - v.x, dy = ny - v.y, d2 = dx * dx + dy * dy;
      if (d2 < VH2) heat += VENT_HEAT * (1 - Math.sqrt(d2) / VENT_HEAT_RADIUS);
    }
    const cost = (0.9 * t.size * t.size + 2.2 * t.speed * t.speed * thrust * thrust * t.size + 0.5 * t.sense * t.sense + 0.25 * t.glow) * TICK_DT * P.metabolism * heat;
    c.energy -= cost;
    c.pulse *= 0.93;
    if (c._cool > 0) c._cool--;
    if (c._attackCool > 0) c._attackCool--;

    // --- eat food in reach (stops scanning once full: later items would all be skipped)
    const reach = c.radius + 4;
    if (!(c.energy >= c.maxEnergy)) {
      const reach2 = reach * reach, rq = reach + 2;
      let ex0 = ((nx - rq) / CELL) | 0, ex1 = ((nx + rq) / CELL) | 0;
      let ey0 = ((ny - rq) / CELL) | 0, ey1 = ((ny + rq) / CELL) | 0;
      ex0 = ex0 < 0 ? 0 : ex0 > cmax ? cmax : ex0; ex1 = ex1 < 0 ? 0 : ex1 > cmax ? cmax : ex1;
      ey0 = ey0 < 0 ? 0 : ey0 > rmax ? rmax : ey0; ey1 = ey1 < 0 ? 0 : ey1 > rmax ? rmax : ey1;
      eat: for (let gy = ey0; gy <= ey1; gy++) {
        const row = gy * cols;
        for (let j = fStart[row + ex0], e = fStart[row + ex1 + 1]; j < e; j++) {
          const fl = fFlag[j];
          if (fl & 1) continue;
          if (c.energy >= c.maxEnergy) break eat;
          const dx = fX[j] - nx, dy = fY[j] - ny;
          if (dx * dx + dy * dy > reach2) continue;
          let v;
          if (!(fl & 2)) { if (!plOk) continue; v = vPl; } else { if (!caOk) continue; v = vCa; }
          const f = fItems[j];
          f._eaten = true;
          fFlag[j] = fl | 1;
          c.energy = Math.min(c.maxEnergy, c.energy + f.energy * v);
          c.pulse = Math.max(c.pulse, 0.5);
          if (f.kind === 'carcass' || rng.next() < 0.04) {
            world.events.push({ type: 'eat', x: f.x, y: f.y, hue: c.hue, creatureId: c.id, speciesId: c.speciesId });
          }
        }
      }
    }

    // --- predation (stops scanning after the first attack: the cooldown blocks the rest)
    if (diet > 0.4 && c._attackCool === 0) {
      const hungry = c.energy < c.maxEnergy * 0.3;
      const rq = c.radius + 16;
      const reachR = c.radius * (0.65 + diet * 0.6);
      let ex0 = ((nx - rq) / CELL) | 0, ex1 = ((nx + rq) / CELL) | 0;
      let ey0 = ((ny - rq) / CELL) | 0, ey1 = ((ny + rq) / CELL) | 0;
      ex0 = ex0 < 0 ? 0 : ex0 > cmax ? cmax : ex0; ex1 = ex1 < 0 ? 0 : ex1 > cmax ? cmax : ex1;
      ey0 = ey0 < 0 ? 0 : ey0 > rmax ? rmax : ey0; ey1 = ey1 < 0 ? 0 : ey1 > rmax ? rmax : ey1;
      hunt: for (let gy = ey0; gy <= ey1; gy++) {
        const row = gy * cols;
        for (let j = cStart[row + ex0], e = cStart[row + ex1 + 1]; j < e; j++) {
          if (j === cs || !(cFlag[j] & 1)) continue;
          const o = cItems[j];
          if (o.speciesId === c.speciesId && !hungry) continue;
          if (reachR < o.radius) continue;
          const dx = cX[j] - nx, dy = cY[j] - ny, rr = c.radius + o.radius + 2;
          if (dx * dx + dy * dy > rr * rr) continue;
          c._attackCool = 12;
          if (rng.next() > (0.18 + 0.5 * diet - 0.2 * o.genome.traits.speed) * P.predation) break hunt;
          o._alive = false;
          cFlag[j] = 0;
          o._cause = 'predation';
          c.energy = Math.min(c.maxEnergy, c.energy + (o.energy * 0.7 + o.maxEnergy * 0.3) * (0.3 + 0.7 * diet));
          c.kills++;
          c.pulse = 1;
          world.events.push({ type: 'kill', x: o.x, y: o.y, hue: o.hue, creatureId: c.id, speciesId: c.speciesId, victimId: o.id });
          break hunt;
        }
      }
    }

    // --- reproduction
    if (!crowded && c._cool === 0 && c.age > 150 && c.energy > c.maxEnergy * t.fertility) {
      births.push(c);
    }

    // --- death
    if (c.energy <= 0) { c._alive = false; c._cause = 'starvation'; cFlag[cs] = 0; }
    else if (c.age > c.maxAge && rng.next() < 0.01) { c._alive = false; c._cause = 'age'; cFlag[cs] = 0; }
  }

  // Births
  for (let bi = 0; bi < births.length; bi++) {
    const p = births[bi];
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
  births.length = 0;

  // Deaths & cleanup (in-place compaction, same order as before)
  const all = world.creatures;
  let live = 0;
  for (let i = 0, n = all.length; i < n; i++) {
    const c = all[i];
    if (c._alive) { all[live++] = c; continue; }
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
  all.length = live;

  // Carcasses & vent food dissolve; drop eaten food (in-place compaction).
  const food = world.food;
  let keep = 0;
  for (let i = 0, n = food.length; i < n; i++) {
    const f = food[i];
    if (f._decay !== undefined && --f._decay <= 0) f._eaten = true;
    if (!f._eaten) food[keep++] = f;
  }
  food.length = keep;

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

// Trait means sampled into history (population-wide, predators diet>0.5, grazers).
const SAMPLE_TRAITS = ['speed', 'size', 'sense', 'diet', 'glow', 'fertility'];
const r3 = (v) => Math.round(v * 1000) / 1000;
function traitMeans(sum, n) {
  if (!n) return null;
  const o = {};
  for (let k = 0; k < SAMPLE_TRAITS.length; k++) o[SAMPLE_TRAITS[k]] = r3(sum[k] / n);
  return o;
}

function sample(world) {
  const species = {};
  let grazers = 0, predators = 0, genSum = 0, genMax = 0;
  const K = SAMPLE_TRAITS.length;
  const sumP = new Array(K).fill(0), sumG = new Array(K).fill(0);
  for (const c of world.creatures) {
    species[c.speciesId] = (species[c.speciesId] || 0) + 1;
    const pred = c.diet > 0.5;
    if (pred) predators++; else grazers++;
    genSum += c.generation;
    if (c.generation > genMax) genMax = c.generation;
    const t = c.genome.traits, acc = pred ? sumP : sumG;
    for (let k = 0; k < K; k++) acc[k] += t[SAMPLE_TRAITS[k]];
  }
  const n = world.creatures.length;
  const s = { tick: world.tick, population: n, food: world.food.length, grazers, predators, species };
  if (n) {
    const sum = new Array(K);
    for (let k = 0; k < K; k++) sum[k] = sumP[k] + sumG[k];
    s.traits = traitMeans(sum, n);
    s.traitsP = traitMeans(sumP, predators);
    s.traitsG = traitMeans(sumG, grazers);
    s.gen = r3(genSum / n);
    s.genMax = genMax;
  }
  world.history.push(s);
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

// Release a hand-designed genome (Genome Lab). Founds ONE new species (marked `designed: true`)
// and adds `count` creatures near (x, y); with count > 1 the extras are slight mutants of the
// design. Traits are clamped to TRAITS bounds and missing weights zero-filled, so any
// genome-like object is safe. Returns the new creatures.
export function introduceGenome(world, genome, x, y, { count = 1, name } = {}) {
  const rng = world._rng;
  const traits = {};
  for (const k of Object.keys(TRAITS)) {
    const [a, b] = TRAITS[k];
    const v = Number(genome?.traits?.[k]);
    const d = (a + b) / 2;
    traits[k] = k === 'hue' ? (((Number.isFinite(v) ? v : 190) % 360) + 360) % 360 : clamp(Number.isFinite(v) ? v : d, a, b);
  }
  const w = new Float32Array(N_WEIGHTS);
  if (genome?.w) for (let i = 0; i < N_WEIGHTS; i++) { const v = Number(genome.w[i]); w[i] = Number.isFinite(v) ? clamp(v, -4, 4) : 0; }
  const base = { traits, w };
  const spId = foundSpecies(world, base, null);
  const sp = world.species.get(spId);
  sp.designed = true;
  const clean = typeof name === 'string' ? name.replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 32) : '';
  if (clean && clean !== sp.name) {
    let nm = clean;
    const taken = new Set();
    for (const o of world.species.values()) if (o !== sp) taken.add(o.name);
    const ROMAN = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
    for (let i = 0; taken.has(nm); i++) nm = `${clean} ${ROMAN[i] ?? i + 2}`;
    sp.name = nm;
  }
  const n = clamp(Math.floor(Number(count)) || 1, 1, 50);
  const cx = clamp(Number.isFinite(x) ? x : world.width / 2, 20, world.width - 20);
  const cy = clamp(Number.isFinite(y) ? y : world.height / 2, 20, world.height - 20);
  const out = [];
  for (let i = 0; i < n; i++) {
    const g = i === 0 ? base : mutate(rng, base, 0.3);
    const r = i === 0 ? 0 : 12 + Math.sqrt(rng.next()) * 50;
    const a = rng.range(0, TAU);
    const c = addCreature(world, g, clamp(cx + Math.cos(a) * r, 10, world.width - 10), clamp(cy + Math.sin(a) * r, 10, world.height - 10), {
      speciesId: spId, energyFrac: 0.8,
    });
    pushOutOfRocks(world, c);
    out.push(c);
  }
  const c0 = out[0];
  world.events.push({ type: 'speciation', x: c0.x, y: c0.y, hue: sp.hue, creatureId: c0.id, speciesId: spId, name: sp.name, designed: true });
  return out;
}
