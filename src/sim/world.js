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

export const DEFAULT_PARAMS = {
  plankton: 1,        // multiplier on plankton spawn rate (0..3)
  mutation: 1,        // multiplier on mutation rate (0..4)
  speciation: SPECIATION_DISTANCE, // genetic distance to found a new species (0.3..1.2)
  metabolism: 1,      // multiplier on energy costs (0.5..2)
  predation: 1,       // multiplier on predator attack success (0..2)
  immigration: true,  // spawn random newcomers when population collapses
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
    // Live-tunable environment knobs (UI may mutate these at any time).
    params: { ...DEFAULT_PARAMS },
  };
  for (let i = 0; i < 5; i++) {
    world._currents.push({
      x: rng.range(150, width - 150), y: rng.range(150, height - 150),
      a: rng.range(0, TAU), s: rng.range(8, 20), hue: rng.range(150, 200),
    });
  }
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
    addCreature(world, genome, rng.range(50, width - 50), rng.range(50, height - 50), {
      speciesId: spId, energyFrac: rng.range(0.4, 0.7),
    });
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
  const f = {
    id: world._nextId++,
    x: clamp(x, 4, world.width - 4), y: clamp(y, 4, world.height - 4),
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
function buildGrid(world) {
  const cols = Math.ceil(world.width / CELL), rows = Math.ceil(world.height / CELL);
  let g = world._grid;
  if (!g || g.cols !== cols || g.rows !== rows) {
    g = world._grid = { cols, rows, c: Array.from({ length: cols * rows }, () => []), f: Array.from({ length: cols * rows }, () => []) };
  }
  for (const b of g.c) b.length = 0;
  for (const b of g.f) b.length = 0;
  const idx = (x, y) => clamp((y / CELL) | 0, 0, rows - 1) * cols + clamp((x / CELL) | 0, 0, cols - 1);
  for (const c of world.creatures) g.c[idx(c.x, c.y)].push(c);
  for (const f of world.food) g.f[idx(f.x, f.y)].push(f);
  return g;
}

// Visit buckets overlapping circle (x,y,r).
function forNear(g, buckets, x, y, r, fn) {
  const x0 = clamp(((x - r) / CELL) | 0, 0, g.cols - 1), x1 = clamp(((x + r) / CELL) | 0, 0, g.cols - 1);
  const y0 = clamp(((y - r) / CELL) | 0, 0, g.rows - 1), y1 = clamp(((y + r) / CELL) | 0, 0, g.rows - 1);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const b = buckets[cy * g.cols + cx];
      for (let i = 0; i < b.length; i++) fn(b[i]);
    }
  }
}

// How much a creature gets from a food item (0 = not worth it).
function foodValue(c, f) {
  if (f.kind === 'plankton') return 1 - c.diet * 0.95;
  return 0.25 + c.diet * 0.75; // carcass: scavenging favours carnivores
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
  let spawn = PLANKTON_PER_SEC * P.plankton * TICK_DT;
  while (spawn > 0) { if (rng.next() < spawn) addPlankton(world); spawn -= 1; }
  if (world.tick >= world._nextBloom) {
    world._nextBloom = world.tick + rng.int(30 * 15, 30 * 35);
    const cur = rng.pick(world._currents);
    for (let i = 0; i < 70; i++) addPlankton(world, cur.x + rng.gauss() * 90, cur.y + rng.gauss() * 90, true);
    world.events.push({ type: 'bloom', x: cur.x, y: cur.y, hue: cur.hue });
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

    // --- metabolism
    const t = c.genome.traits;
    const cost = (0.9 * t.size * t.size + 2.2 * t.speed * t.speed * thrust * thrust * t.size + 0.5 * t.sense * t.sense + 0.25 * t.glow) * TICK_DT * P.metabolism;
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
    if (f.kind === 'carcass' && --f._decay <= 0) f._eaten = true;
    if (f._eaten) anyEaten = true;
  }
  if (anyEaten) world.food = world.food.filter((f) => !f._eaten);

  // Immigration keeps the world from dying out completely.
  if (P.immigration && world.creatures.length < MIN_POPULATION && world.tick % 45 === 0) {
    const genome = randomGenome(rng);
    const spId = foundSpecies(world, genome, null);
    const c = addCreature(world, genome, rng.range(50, W - 50), rng.range(50, H - 50), { speciesId: spId, energyFrac: 0.7 });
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
    const sp = world.species.get(spId);
    world.events.push({ type: 'speciation', x: c.x, y: c.y, hue: sp.hue, creatureId: c.id, speciesId: spId, name: sp.name, immigrant: true });
    out.push(c);
  }
  return out;
}
