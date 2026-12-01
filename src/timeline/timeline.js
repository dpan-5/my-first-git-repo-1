// Lumen Deep — Timeline: rewind the ocean and branch alternate histories.
// Pure JS, no DOM; runs in the browser and in Node.
//
//   const tl = createTimeline({ every: 900, max: 40 });
//   tl.observe(world);            // call every frame (cheap unless a snapshot is due)
//   tl.snapshots;                 // [{ tick, population, species, branch, data }] active lineage, sorted by tick
//   tl.restore(tick) -> world     // nearest snapshot <= tick (or the first one); later observe()s grow a new branch
//   tl.branches;                  // [{ id, parent, fromTick, lastTick, snapshots, active, forkTick }]
//   tl.restoreBranch(id, tick?)   // jump to an abandoned branch (its latest snapshot, or nearest <= tick)
//   tl.branchSnapshots(id)        // lineage of any known branch (same records as `snapshots`)
//   tl.reset();                   // forget everything (new world)
//   tl.branch, tl.version, tl.stats, tl.every, tl.max
//
// Snapshots are serializeWorld() output stored as a JSON string: serializing a ~400-creature
// world costs ~10-15 ms in V8 either way, and one flat string is far lighter on memory and GC
// than the equivalent object graph (~0.8 MB vs several MB), and deserializeWorld() takes it directly.
//
// Determinism: the sim is fully deterministic, so a restored snapshot run forward reproduces the
// original future exactly — until the user intervenes (god powers, feeding, parameter changes).
//
// Branch model: every snapshot records the branch that captured it. A branch's lineage is the
// array of snapshots from the start of the run to its tip (prefixes are shared by reference
// between branches, so they cost nothing extra). Restoring to a snapshot that has later snapshots
// after it moves the active lineage into `abandoned` (cap 3) and starts a new branch id.

import { serializeWorld, deserializeWorld } from '../sim/serialize.js';

export const TIDE = 30 * 60; // ticks per tide (matches chronicle.js)
export const tideOf = (tick) => Math.floor(tick / TIDE) + 1;
const MAX_ABANDONED = 3;

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

function aliveSpecies(world) {
  let n = 0;
  for (const sp of world.species.values()) if (sp.extinctTick === null || sp.extinctTick === undefined) n++;
  return n;
}

export function createTimeline({ every = 900, max = 40 } = {}) {
  every = Math.max(1, Math.floor(every));
  max = Math.max(4, Math.floor(max));

  let active = [];          // active lineage
  let activeId = 1;
  let nextId = 2;
  let abandoned = [];       // [{ id, snaps }] oldest first
  let info = new Map();     // branch id -> { id, parent, fromTick }
  let seed = null;
  let lastWorld = null;     // world object last observed
  let restored = null;      // world object handed out by restore*
  let nextDue = 0;
  let version = 0;
  const stats = { count: 0, lastMs: 0, avgMs: 0, bytes: 0, lastBytes: 0 };

  function reset() {
    active = [];
    activeId = 1;
    nextId = 2;
    abandoned = [];
    info = new Map([[1, { id: 1, parent: null, fromTick: 0 }]]);
    seed = null;
    lastWorld = null;
    restored = null;
    nextDue = 0;
    version++;
  }
  reset();

  const dueAfter = (tick) => (Math.floor(tick / every) + 1) * every;
  const last = () => active[active.length - 1];

  function capture(world) {
    const t0 = now();
    const data = JSON.stringify(serializeWorld(world));
    const ms = now() - t0;
    stats.count++;
    stats.lastMs = ms;
    stats.avgMs = stats.count === 1 ? ms : stats.avgMs * 0.8 + ms * 0.2;
    stats.lastBytes = data.length;
    const snap = { tick: world.tick, population: world.creatures.length, species: aliveSpecies(world), branch: activeId, data };
    active.push(snap);
    if (active.length > max) thin();
    stats.bytes = totalBytes();
    version++;
  }

  // Keep every other snapshot in the older half (always keeping the very first), so the
  // lineage spans the whole run with recent history densest.
  function thin() {
    while (active.length > max) {
      const half = active.length >> 1;
      active = active.filter((s, i) => i === 0 || i >= half || i % 2 === 0);
    }
  }

  function totalBytes() {
    const seen = new Set();
    let b = 0;
    for (const s of active) if (!seen.has(s)) { seen.add(s); b += s.data.length; }
    for (const a of abandoned) for (const s of a.snaps) if (!seen.has(s)) { seen.add(s); b += s.data.length; }
    return b;
  }

  function observe(world) {
    if (!world || !Array.isArray(world.creatures)) return;
    const lt = last();
    const foreign = lastWorld && world !== lastWorld && world !== restored;
    if (foreign || (seed !== null && world.seed !== seed) || (lt && world.tick < lt.tick)) reset();
    lastWorld = world;
    if (seed === null) {
      seed = world.seed;
      info.get(activeId).fromTick = world.tick;
    }
    if (!active.length) { capture(world); nextDue = dueAfter(world.tick); return; }
    if (world.tick >= nextDue) { capture(world); nextDue = dueAfter(world.tick); }
  }

  function ancestry(id) {
    const out = [];
    for (let b = info.get(id); b; b = b.parent == null ? null : info.get(b.parent)) out.push(b);
    return out;
  }

  // Tick at which branch `id` departs from the active lineage.
  function forkTick(id) {
    if (id === activeId) return null;
    const a = ancestry(activeId), b = ancestry(id);
    const bIds = new Set(b.map((x) => x.id));
    const ai = a.findIndex((x) => bIds.has(x.id));
    if (ai < 0) return 0;
    const lca = a[ai].id;
    const bi = b.findIndex((x) => x.id === lca);
    const ta = ai > 0 ? a[ai - 1].fromTick : Infinity;
    const tb = bi > 0 ? b[bi - 1].fromTick : Infinity;
    const t = Math.min(ta, tb);
    return Number.isFinite(t) ? t : 0;
  }

  function hand(snap) {
    const w = deserializeWorld(snap.data);
    restored = w;
    lastWorld = w;
    nextDue = dueAfter(w.tick);
    version++;
    return w;
  }

  function pushAbandoned(id, snaps) {
    abandoned = abandoned.filter((a) => a.id !== id);
    abandoned.push({ id, snaps });
    while (abandoned.length > MAX_ABANDONED) abandoned.shift();
  }

  function restore(tick) {
    if (!active.length) return null;
    let i = 0;
    for (let k = 0; k < active.length; k++) if (active[k].tick <= tick) i = k;
    const snap = active[i];
    const tail = active.slice(i + 1);
    if (tail.length) {
      const ownTail = tail.some((s) => s.branch === activeId);
      if (ownTail) {
        pushAbandoned(activeId, active);
        activeId = nextId++;
        info.set(activeId, { id: activeId, parent: snap.branch, fromTick: snap.tick });
      } else {
        // The active branch had nothing of its own past this point; just re-root it.
        const me = info.get(activeId);
        if (me.id !== snap.branch) { me.parent = snap.branch; me.fromTick = snap.tick; }
      }
      active = active.slice(0, i + 1);
    }
    stats.bytes = totalBytes();
    return hand(snap);
  }

  function restoreBranch(id, tick) {
    if (id === activeId) return restore(tick ?? Infinity);
    const target = abandoned.find((a) => a.id === id);
    if (!target || !target.snaps.length) return null;
    abandoned = abandoned.filter((a) => a !== target);
    // Keep the current lineage unless it is only a prefix of the target (nothing of its own).
    const targetSet = new Set(target.snaps);
    if (active.some((s) => !targetSet.has(s))) pushAbandoned(activeId, active);
    active = target.snaps;
    activeId = id;
    if (tick !== undefined && tick !== null && tick < active[active.length - 1].tick) return restore(tick);
    stats.bytes = totalBytes();
    return hand(active[active.length - 1]);
  }

  const meta = (s) => ({ tick: s.tick, population: s.population, species: s.species, branch: s.branch });

  function lineage(id) {
    if (id === activeId) return active;
    return abandoned.find((a) => a.id === id)?.snaps || null;
  }

  return {
    observe,
    restore,
    restoreBranch,
    reset,
    get snapshots() { return active.slice(); },
    branchSnapshots(id) { const l = lineage(id); return l ? l.map(meta) : null; },
    get branches() {
      const row = (id, snaps) => {
        const b = info.get(id) || { parent: null, fromTick: 0 };
        return {
          id, parent: b.parent, fromTick: b.fromTick,
          lastTick: snaps.length ? snaps[snaps.length - 1].tick : b.fromTick,
          snapshots: snaps.length, active: id === activeId, forkTick: forkTick(id),
        };
      };
      return [row(activeId, active), ...abandoned.slice().reverse().map((a) => row(a.id, a.snaps))];
    },
    get branch() { return activeId; },
    get version() { return version; },
    get stats() { return { ...stats, snapshots: active.length }; },
    get every() { return every; },
    get max() { return max; },
  };
}
