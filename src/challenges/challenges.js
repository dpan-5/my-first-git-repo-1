// Lumen Deep — Challenges & Discoveries. Pure logic, no DOM; runs in Node too.
//
//   const ch = createChallenges({ storage });   // storage: optional { get(k), set(k, v) } (strings)
//   ch.observe(events, world);   // every frame; heavy checks throttled by world.tick (~2 Hz at 1x)
//   ch.notePower(name);          // from controls onPower
//   ch.list();                   // [{ id, title, desc, hint, category, done, doneAtTick, progress, hidden, failed, failText }]
//   ch.drainUnlocked();          // newly completed since last call -> [{ id, title, desc, category }]
//   ch.resetRun();               // new world: per-run progress resets, lifetime discoveries stay
//
// Discoveries are lifetime (persisted); challenges are per-run (they reset with the world).

export const TIDE = 1800;
export const STORAGE_KEY = 'lumen-deep:discoveries';
const HEAVY_EVERY = 15;          // ticks between heavy checks (30 ticks/s => 2 Hz at 1x)
const BALANCE_GRACE = 300;       // ticks a predator share may stray out of range before the streak breaks

const clamp01 = (v) => (v > 1 ? 1 : v > 0 ? v : 0);

// check(s, world) returns progress 0..1 for the current run; >= 1 completes it.
export const DEFS = [
  // ---- discoveries (lifetime)
  { id: 'first-split', category: 'discovery', title: 'First split', desc: 'A lineage splits into a new species.',
    check: (s) => (s.splits > 0 ? 1 : 0) },
  { id: 'apex', category: 'discovery', title: 'Apex', desc: 'A single predator makes 10 kills.',
    check: (s) => s.maxKills / 10 },
  { id: 'dynasty', category: 'discovery', title: 'Dynasty', desc: 'A lineage reaches generation 50.',
    check: (s) => s.maxGen / 50 },
  { id: 'deep-time', category: 'discovery', title: 'Deep time', desc: 'A lineage reaches generation 200.',
    check: (s) => s.maxGen / 200 },
  { id: 'leviathan', category: 'discovery', title: 'Leviathan', desc: 'An evolved creature grows to radius 13 or more.',
    check: (s) => (s.maxRadius - 4) / (13 - 4) },
  { id: 'dart', category: 'discovery', title: 'Dart', desc: 'A descendant evolves a speed trait of 1.5.',
    check: (s) => (s.maxSpeedTrait - 0.8) / (1.5 - 0.8) },
  { id: 'omnivore', category: 'discovery', title: 'Omnivore', desc: 'A species of mixed diet (0.4–0.6) reaches 15 individuals.',
    check: (s) => s.bestOmnivore / 15 },
  { id: 'lantern', category: 'discovery', title: 'Lantern', desc: 'A creature of generation 5+ glows at 95% brilliance.', hidden: true,
    hint: 'Watch for an unusually bright creature.',
    check: (s) => (s.maxGlow - 0.6) / (0.95 - 0.6) },
  { id: 'mass-extinction', category: 'discovery', title: 'Mass extinction', desc: 'Five species vanish within a single tide.', hidden: true,
    hint: 'Several species lost in a short span.',
    check: (s) => s.extWindowMax / 5 },
  { id: 'phoenix', category: 'discovery', title: 'Phoenix', desc: 'Population recovers from under 15 to over 150.', hidden: true,
    hint: 'A population that nearly dies out, then recovers.',
    check: (s) => (s.lowSeen ? 0.1 + 0.9 * (s.bestAfterLow - 15) / (150 - 15) : 0) },
  { id: 'hundred', category: 'discovery', title: 'Hundred species', desc: 'One hundred species have ever lived in this sea.',
    check: (s, w) => (w.totals?.speciesEver || 0) / 100 },
  { id: 'monoculture', category: 'discovery', title: 'Monoculture', desc: 'One species makes up 70% of a population of at least 80.', hidden: true,
    hint: 'One species crowding out the rest.',
    check: (s) => s.bestMono },

  // ---- challenges (per run)
  { id: 'garden', category: 'challenge', title: 'Garden', desc: 'Keep 10 species alive at the same time.',
    check: (s) => s.bestAlive / 10 },
  { id: 'balance', category: 'challenge', title: 'Balance of power', desc: 'Hold predators at 25–40% of the population for 3 consecutive tides.',
    check: (s) => s.balanceBest / (3 * TIDE) },
  { id: 'pacifist', category: 'challenge', title: 'Pacifist sea', desc: 'Reach generation 60 with no predator species alive.',
    check: (s) => s.pacifist },
  { id: 'hands-off', category: 'challenge', title: 'Hands off', desc: 'Let 10 tides pass without using an intervention.',
    live: true, failed: (s) => s.powers > 0, failText: 'Failed: an intervention was used this run.',
    check: (s) => (s.powers > 0 ? 0 : s.elapsed / (10 * TIDE)) },
  { id: 'survivor', category: 'challenge', title: 'Survivor', desc: 'A single species endures for 10 tides.',
    check: (s) => s.oldestSpecies / (10 * TIDE) },
  { id: 'arms-race', category: 'challenge', title: 'Arms race', desc: 'A predator species and a grazer species both average speed 1.4 at once.',
    check: (s) => s.armsRace },
  { id: 'rebirth', category: 'challenge', title: 'Rebirth', desc: 'After a red tide or plague, regrow the population past its level before the cull.',
    check: (s) => s.rebirth },
];

function defaultStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return {
      get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
      set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* full / blocked */ } },
    };
  } catch { return null; }
}

function freshRun() {
  return {
    done: new Map(),          // id -> tick (challenges, and discoveries first seen this run)
    progress: new Map(),      // id -> best progress this run
    startTick: null,
    lastHeavy: -Infinity,
    lastPop: 0,
    // tracked stats
    splits: 0, maxKills: 0, maxGen: 0, maxRadius: 0, maxSpeedTrait: 0, maxGlow: 0, bestOmnivore: 0,
    extTicks: [], extWindowMax: 0,
    lowSeen: false, bestAfterLow: 0,
    bestMono: 0, bestAlive: 0,
    balanceStart: null, balanceOutSince: null, balanceBest: 0,
    pacifist: 0, powers: 0, elapsed: 0, oldestSpecies: 0, armsRace: 0,
    cata: null,               // { pre, trough } after redtide / plague
    rebirth: 0,
  };
}

export function createChallenges({ storage } = {}) {
  const store = storage === undefined ? defaultStorage() : storage;
  const lifetime = new Map();   // id -> { tick, at }
  try {
    const raw = store?.get(STORAGE_KEY);
    const obj = raw ? JSON.parse(raw) : null;
    if (obj && typeof obj === 'object') {
      for (const [id, v] of Object.entries(obj)) {
        if (DEFS.some((d) => d.id === id && d.category === 'discovery')) lifetime.set(id, { tick: v?.tick ?? null, at: v?.at ?? null });
      }
    }
  } catch { /* corrupt storage: start clean */ }

  let run = freshRun();
  let lastWorld = null;
  let pendingPower = [];
  const unlocked = [];

  function persist() {
    if (!store) return;
    try { store.set(STORAGE_KEY, JSON.stringify(Object.fromEntries(lifetime))); } catch { /* ignore */ }
  }

  function complete(def, tick) {
    if (def.category === 'discovery') {
      if (!run.done.has(def.id)) run.done.set(def.id, tick);
      if (lifetime.has(def.id)) return;
      lifetime.set(def.id, { tick, at: Date.now() });
      persist();
    } else {
      if (run.done.has(def.id)) return;
      run.done.set(def.id, tick);
    }
    unlocked.push({ id: def.id, title: def.title, desc: def.desc, category: def.category });
  }

  function heavy(world) {
    const s = run;
    const cr = world.creatures;
    const pop = cr.length;
    s.elapsed = world.tick - s.startTick;

    // per-creature maxima + per-species aggregates
    const agg = new Map(); // speciesId -> { n, diet, speed }
    let preds = 0;
    for (let i = 0; i < pop; i++) {
      const c = cr[i];
      if (c.kills > s.maxKills) s.maxKills = c.kills;
      if (c.generation > s.maxGen) s.maxGen = c.generation;
      const sp = c.genome?.traits?.speed;
      // Trait discoveries count evolved creatures only (founders can spawn near the limits).
      if (c.generation >= 1) {
        if (c.radius > s.maxRadius) s.maxRadius = c.radius;
        if (sp > s.maxSpeedTrait) s.maxSpeedTrait = sp;
      }
      if (c.generation >= 5 && c.glow > s.maxGlow) s.maxGlow = c.glow;
      if (c.diet > 0.5) preds++;
      let a = agg.get(c.speciesId);
      if (!a) agg.set(c.speciesId, (a = { n: 0, diet: 0, speed: 0 }));
      a.n++; a.diet += c.diet; a.speed += sp || 0;
    }
    let alive = 0, biggest = 0, predSpecies = 0, fastPred = 0, fastGraze = 0;
    for (const a of agg.values()) {
      alive++;
      const diet = a.diet / a.n, speed = a.speed / a.n;
      if (a.n > biggest) biggest = a.n;
      if (diet >= 0.4 && diet <= 0.6 && a.n > s.bestOmnivore) s.bestOmnivore = a.n;
      if (diet > 0.5) {
        predSpecies++;
        if (speed > fastPred) fastPred = speed;
      } else if (speed > fastGraze) fastGraze = speed;
    }
    if (alive > s.bestAlive) s.bestAlive = alive;
    if (pop > 0) s.bestMono = Math.max(s.bestMono, Math.min(1, (biggest / pop) / 0.7) * Math.min(1, pop / 80));

    // Phoenix
    if (pop > 0 && pop < 15) s.lowSeen = true;
    if (s.lowSeen && pop > s.bestAfterLow) s.bestAfterLow = pop;

    // Balance of power (with a short grace for noise)
    const share = pop > 0 ? preds / pop : 0;
    if (pop >= 20 && share >= 0.25 && share <= 0.40) {
      if (s.balanceStart == null) s.balanceStart = world.tick;
      s.balanceOutSince = null;
    } else if (s.balanceStart != null) {
      if (s.balanceOutSince == null) s.balanceOutSince = world.tick;
      else if (world.tick - s.balanceOutSince > BALANCE_GRACE) { s.balanceStart = null; s.balanceOutSince = null; }
    }
    if (s.balanceStart != null) s.balanceBest = Math.max(s.balanceBest, world.tick - s.balanceStart);

    // Pacifist sea
    const genP = Math.min(1, s.maxGen / 60);
    s.pacifist = Math.max(s.pacifist, predSpecies === 0 && pop > 0 ? genP : Math.min(genP, 0.95));

    // Arms race: both sides' best mean speed trait toward 1.4 (from a typical ~0.95 start)
    const toward = (v) => clamp01((v - 0.95) / (1.4 - 0.95));
    s.armsRace = Math.max(s.armsRace, fastPred >= 1.4 && fastGraze >= 1.4 ? 1 : Math.min(0.99, Math.min(toward(fastPred), toward(fastGraze))));

    // Survivor: oldest living species
    let oldest = 0;
    for (const sp of world.species.values()) {
      if (sp.extinctTick == null && sp.count > 0 && sp.bornTick != null) oldest = Math.max(oldest, world.tick - sp.bornTick);
    }
    s.oldestSpecies = oldest;

    // Rebirth
    if (s.cata) {
      if (pop < s.cata.trough) s.cata.trough = pop;
      const span = s.cata.pre - s.cata.trough;
      // Only a real cataclysm counts: the population must have fallen at least 15% first.
      if (s.cata.trough > s.cata.pre * 0.85) { /* not (yet) a real fall */ }
      else if (pop > s.cata.pre) s.rebirth = 1;
      else s.rebirth = Math.max(s.rebirth, Math.min(0.99, (pop - s.cata.trough) / span));
    }

    for (const def of DEFS) {
      const p = clamp01(def.check(s, world));
      if (def.live || p > (s.progress.get(def.id) || 0)) s.progress.set(def.id, p);
      if (p >= 1) complete(def, world.tick);
    }
  }

  const api = {
    observe(events, world) {
      if (!world) return;
      if (lastWorld && world !== lastWorld) api.resetRun();
      lastWorld = world;
      const s = run;
      if (s.startTick == null) s.startTick = world.tick;
      if (world.tick < s.lastHeavy) s.lastHeavy = -Infinity; // tick went backwards (load)

      // God powers since the last frame (pre-cataclysm population = population last frame).
      for (const name of pendingPower) {
        s.powers++;
        if (name === 'redtide' || name === 'plague') {
          const pre = Math.max(s.lastPop, world.creatures.length);
          s.cata = { pre, trough: world.creatures.length };
          s.rebirth = 0;
        }
      }
      if (pendingPower.length) { pendingPower = []; s.lastHeavy = -Infinity; }

      if (events && events.length) {
        for (const e of events) {
          if (e.type === 'speciation' && !e.immigrant && !e.designed) s.splits++;
          else if (e.type === 'extinction') s.extTicks.push(world.tick);
        }
      }
      if (s.extTicks.length) {
        const cutoff = world.tick - TIDE;
        while (s.extTicks.length && s.extTicks[0] < cutoff) s.extTicks.shift();
        if (s.extTicks.length > s.extWindowMax) s.extWindowMax = s.extTicks.length;
      }

      if (world.tick - s.lastHeavy >= HEAVY_EVERY) {
        s.lastHeavy = world.tick;
        heavy(world);
      }
      s.lastPop = world.creatures.length;
    },

    notePower(name) { pendingPower.push(String(name || '')); },

    list() {
      return DEFS.map((d) => {
        const life = d.category === 'discovery' ? lifetime.get(d.id) : null;
        const done = d.category === 'discovery' ? !!life : run.done.has(d.id);
        const doneAtTick = done ? (run.done.get(d.id) ?? life?.tick ?? null) : null;
        const failed = !done && !!d.failed?.(run);
        return {
          id: d.id, title: d.title, desc: d.desc, hint: d.hint || null, category: d.category,
          done, doneAtTick, progress: done ? 1 : failed ? 0 : (run.progress.get(d.id) || 0), hidden: !!d.hidden,
          failed, failText: failed ? d.failText : null,
        };
      });
    },

    drainUnlocked() { return unlocked.splice(0, unlocked.length); },

    // Rewind: keep progress, just follow the restored world object.
    adopt(world) { lastWorld = world; },
    resetRun() {
      run = freshRun();
      pendingPower = [];
      lastWorld = null;
    },

    /** Forget lifetime discoveries (debug / settings). */
    clearLifetime() { lifetime.clear(); persist(); },
  };
  return api;
}
