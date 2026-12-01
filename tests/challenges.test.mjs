import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, drainEvents } from '../src/sim/world.js';
import { createChallenges, DEFS, STORAGE_KEY, TIDE } from '../src/challenges/challenges.js';

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, v), m };
}

function checkList(list) {
  assert.ok(list.length >= 18, 'about twenty items');
  const ids = new Set();
  for (const it of list) {
    assert.equal(typeof it.id, 'string'); assert.ok(!ids.has(it.id)); ids.add(it.id);
    assert.equal(typeof it.title, 'string'); assert.equal(typeof it.desc, 'string');
    assert.ok(it.category === 'discovery' || it.category === 'challenge');
    assert.equal(typeof it.done, 'boolean'); assert.equal(typeof it.hidden, 'boolean');
    assert.ok(it.progress >= 0 && it.progress <= 1, `${it.id} progress ${it.progress}`);
    if (it.done) assert.equal(it.progress, 1);
    else assert.equal(it.doneAtTick, null);
  }
  assert.ok(list.some((i) => i.category === 'discovery') && list.some((i) => i.category === 'challenge'));
}

// Synthetic world helper: creatures with the fields challenges.js reads.
function fakeWorld(creatures, extra = {}) {
  const species = new Map();
  for (const c of creatures) {
    if (!species.has(c.speciesId)) species.set(c.speciesId, { id: c.speciesId, bornTick: 0, extinctTick: null, count: 0 });
    species.get(c.speciesId).count++;
  }
  return { tick: 0, creatures, species, totals: { speciesEver: species.size }, ...extra };
}
let nid = 1;
const mk = (o = {}) => ({ id: nid++, speciesId: 1, diet: 0.1, kills: 0, generation: 0, radius: 7, glow: 0.5, genome: { traits: { speed: 1 } }, ...o });

test('real sim: discoveries unlock over ~5 sim-minutes and persist', () => {
  const world = createWorld({ seed: 7, creatures: 60 });
  const store = memStore();
  const ch = createChallenges({ storage: store });
  checkList(ch.list());
  const drained = [];
  let f = 0;
  while (world.tick < 9000) {
    const n = 1 + (f++ % 3);
    for (let i = 0; i < n; i++) step(world);
    ch.observe(drainEvents(world), world);
    if (f % 50 === 0) drained.push(...ch.drainUnlocked());
  }
  drained.push(...ch.drainUnlocked());
  const list = ch.list();
  checkList(list);
  const done = new Set(list.filter((i) => i.done).map((i) => i.id));
  assert.ok(done.has('first-split'), 'First split unlocked');
  assert.ok(done.size >= 3, `several unlocked: ${[...done]}`);
  assert.deepEqual(new Set(drained.map((d) => d.id)), done, 'every unlock drained exactly once');
  assert.equal(drained.length, done.size);
  for (const d of drained) assert.ok(d.title && d.desc);
  for (const it of list.filter((i) => i.done)) assert.ok(it.doneAtTick >= 0 && it.doneAtTick <= world.tick);
  // Progress is meaningful for things that haven't happened yet.
  const handsOff = list.find((i) => i.id === 'hands-off');
  assert.ok(Math.abs(handsOff.progress - 9000 / (10 * TIDE)) < 0.02, `hands-off ${handsOff.progress}`);

  // Persistence: a fresh instance sees lifetime discoveries; challenges don't carry over.
  const saved = JSON.parse(store.get(STORAGE_KEY));
  assert.ok(saved['first-split']);
  const ch2 = createChallenges({ storage: store });
  assert.ok(ch2.list().find((i) => i.id === 'first-split').done);
  assert.deepEqual(ch2.drainUnlocked(), []);
  ch.resetRun();
  assert.ok(ch.list().find((i) => i.id === 'first-split').done, 'lifetime survives resetRun');
  assert.equal(ch.list().find((i) => i.id === 'hands-off').progress, 0);
});

test('hands off fails once a power is used; succeeds otherwise', () => {
  const run = (usePower) => {
    const ch = createChallenges({ storage: null });
    const w = fakeWorld([mk(), mk()]);
    for (w.tick = 0; w.tick <= 10 * TIDE + 30; w.tick += 15) {
      if (usePower && w.tick === 600) ch.notePower('bloom');
      ch.observe([], w);
    }
    return ch;
  };
  const ok = run(false);
  assert.ok(ok.list().find((i) => i.id === 'hands-off').done);
  assert.ok(ok.drainUnlocked().some((u) => u.id === 'hands-off'));
  const bad = run(true);
  const it = bad.list().find((i) => i.id === 'hands-off');
  assert.equal(it.done, false);
  assert.equal(it.failed, true);
  assert.equal(it.progress, 0);
  assert.equal(ok.list().find((i) => i.id === 'garden').failed, false);
});

test('synthetic conditions: apex, garden, monoculture, mass extinction, rebirth', () => {
  const ch = createChallenges({ storage: null });
  const crs = [];
  for (let s = 1; s <= 10; s++) for (let k = 0; k < 2; k++) crs.push(mk({ speciesId: s }));
  crs[0].kills = 10;
  const w = fakeWorld(crs);
  ch.observe([], w);
  let ids = ch.drainUnlocked().map((u) => u.id);
  assert.ok(ids.includes('apex')); assert.ok(ids.includes('garden'));
  assert.ok(!ids.includes('monoculture'));

  // Five extinctions within one tide -> mass extinction.
  for (let i = 0; i < 5; i++) { w.tick += 100; ch.observe([{ type: 'extinction', speciesId: 99 }], w); }
  ids = ch.drainUnlocked().map((u) => u.id);
  assert.ok(ids.includes('mass-extinction'));

  // Monoculture: 85 creatures, 80 in one species.
  const mono = [];
  for (let i = 0; i < 80; i++) mono.push(mk({ speciesId: 1 }));
  for (let i = 0; i < 5; i++) mono.push(mk({ speciesId: 2 }));
  w.creatures = mono; w.tick += 15;
  ch.observe([], w);
  assert.ok(ch.drainUnlocked().some((u) => u.id === 'monoculture'));

  // Rebirth: red tide halves the population, then it regrows past the old level.
  ch.notePower('redtide');
  w.creatures = mono.slice(0, 40); w.tick += 15;
  ch.observe([], w);
  const mid = ch.list().find((i) => i.id === 'rebirth');
  assert.equal(mid.done, false);
  w.creatures = mono.slice(0, 70); w.tick += 15;
  ch.observe([], w);
  const p = ch.list().find((i) => i.id === 'rebirth').progress;
  assert.ok(p > 0.5 && p < 1, `rebirth progress ${p}`);
  w.creatures = [...mono, mk(), mk()]; w.tick += 15;
  ch.observe([], w);
  assert.ok(ch.drainUnlocked().some((u) => u.id === 'rebirth'));
});

test('pacifist sea needs no predator species at generation 60; world swap resets the run', () => {
  const ch = createChallenges({ storage: null });
  const w = fakeWorld([mk({ generation: 61 }), mk({ speciesId: 2, diet: 0.9 })]);
  ch.observe([], w);
  assert.equal(ch.list().find((i) => i.id === 'pacifist').done, false);
  w.creatures = [mk({ generation: 61 })]; w.tick += 15;
  ch.observe([], w);
  assert.ok(ch.list().find((i) => i.id === 'pacifist').done);
  // A different world object implicitly resets per-run challenges.
  ch.observe([], fakeWorld([mk()]));
  assert.equal(ch.list().find((i) => i.id === 'pacifist').done, false);
});

test('corrupt storage is ignored; every def has a unique id', () => {
  const ch = createChallenges({ storage: memStore({ [STORAGE_KEY]: '{nope' }) });
  checkList(ch.list());
  assert.equal(new Set(DEFS.map((d) => d.id)).size, DEFS.length);
  const throwing = { get() { throw new Error('x'); }, set() { throw new Error('y'); } };
  const ch2 = createChallenges({ storage: throwing });
  ch2.observe([], fakeWorld([mk({ kills: 12 })]));
  assert.ok(ch2.list().find((i) => i.id === 'apex').done);
});
