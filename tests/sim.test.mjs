import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, drainEvents, spawnFood, creatureAt, TICK_DT } from '../src/sim/world.js';
import { createRng } from '../src/sim/rng.js';
import { randomGenome, mutate, distance, think, N_IN, N_OUT, N_HID } from '../src/sim/genome.js';

const run = (w, n) => { for (let i = 0; i < n; i++) step(w); };

test('rng is deterministic per seed', () => {
  const a = createRng(42), b = createRng(42), c = createRng(43);
  const sa = Array.from({ length: 5 }, a.next), sb = Array.from({ length: 5 }, b.next);
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, Array.from({ length: 5 }, c.next));
});

test('world creation matches spec shape', () => {
  const w = createWorld({ seed: 1, creatures: 40 });
  assert.equal(w.creatures.length, 40);
  assert.ok(w.food.length > 0);
  assert.ok(w.species instanceof Map && w.species.size > 0);
  assert.equal(w.history.length, 1);
  assert.equal(TICK_DT, 1 / 30);
  const c = w.creatures[0];
  for (const k of ['id', 'x', 'y', 'vx', 'vy', 'angle', 'radius', 'energy', 'maxEnergy', 'age', 'generation',
    'parentId', 'speciesId', 'hue', 'glow', 'diet', 'speed', 'sense', 'thrust', 'pulse', 'kills', 'children', 'genome']) {
    assert.ok(k in c, `creature.${k}`);
  }
  const sp = w.species.get(c.speciesId);
  for (const k of ['id', 'name', 'hue', 'parentId', 'bornTick', 'extinctTick', 'count', 'peak', 'diet']) assert.ok(k in sp, `species.${k}`);
  assert.match(sp.name, /^[A-Z][a-z]+ [a-z]+$/);
});

test('same seed => identical simulation', () => {
  const a = createWorld({ seed: 99 }), b = createWorld({ seed: 99 });
  run(a, 900); run(b, 900);
  assert.equal(a.creatures.length, b.creatures.length);
  assert.equal(a.totals.births, b.totals.births);
  assert.deepEqual(a.creatures.slice(0, 5).map((c) => [c.x, c.y]), b.creatures.slice(0, 5).map((c) => [c.x, c.y]));
});

test('creatures stay inside the world and state stays finite', () => {
  const w = createWorld({ seed: 5 });
  run(w, 1500);
  for (const c of w.creatures) {
    assert.ok(c.x >= 0 && c.x <= w.width && c.y >= 0 && c.y <= w.height);
    assert.ok(Number.isFinite(c.energy) && c.energy > 0);
  }
});

test('ecosystem persists and evolves over 5 sim-minutes', () => {
  const w = createWorld({ seed: 3 });
  const seen = new Set();
  for (let i = 0; i < 30 * 300; i++) { step(w); for (const e of drainEvents(w)) seen.add(e.type); }
  assert.ok(w.creatures.length >= 12, `population ${w.creatures.length}`);
  assert.ok(w.totals.births > 200);
  assert.ok(Math.max(...w.creatures.map((c) => c.generation)) >= 10);
  for (const t of ['birth', 'death', 'kill', 'bloom']) assert.ok(seen.has(t), `event ${t}`);
  assert.ok(w.history.length > 100 && w.history.length <= 600);
});

test('species counts agree with live creatures', () => {
  const w = createWorld({ seed: 11 });
  run(w, 3000);
  const counts = new Map();
  for (const c of w.creatures) counts.set(c.speciesId, (counts.get(c.speciesId) || 0) + 1);
  for (const [id, sp] of w.species) {
    assert.equal(sp.count, counts.get(id) || 0, sp.name);
    assert.equal(sp.extinctTick === null, sp.count > 0, `${sp.name} extinct flag`);
  }
});

test('drainEvents clears; spawnFood and creatureAt work', () => {
  const w = createWorld({ seed: 2 });
  run(w, 60);
  drainEvents(w);
  assert.equal(drainEvents(w).length, 0);
  const n = w.food.length;
  spawnFood(w, 500, 500, 30);
  assert.equal(w.food.length, n + 30);
  const c = w.creatures[0];
  assert.equal(creatureAt(w, c.x + 1, c.y, 20)?.id, c.id);
  assert.equal(creatureAt(w, -999, -999, 5), null);
});

test('genome mutation, distance, brain output range', () => {
  const rng = createRng(7);
  const g = randomGenome(rng);
  assert.equal(distance(g, g), 0);
  let m = g;
  for (let i = 0; i < 40; i++) m = mutate(rng, m);
  assert.ok(distance(g, m) > 0.1);
  const out = think(g.w, new Float32Array(N_IN).fill(0.5), new Float32Array(N_OUT), new Float32Array(N_HID));
  for (const v of out) assert.ok(v >= -1 && v <= 1);
});
