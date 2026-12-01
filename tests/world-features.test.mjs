import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, drainEvents, spawnFood, introduce, insideRock, DEFAULT_PARAMS, SEASONS } from '../src/sim/world.js';
import { serializeWorld, deserializeWorld } from '../src/sim/serialize.js';

const run = (w, n) => { for (let i = 0; i < n; i++) step(w); };

test('worlds have seeded vents and rocks with the documented shape', () => {
  const a = createWorld({ seed: 21 }), b = createWorld({ seed: 21 }), c = createWorld({ seed: 22 });
  assert.deepEqual(a.vents, b.vents);
  assert.deepEqual(a.rocks, b.rocks);
  assert.notDeepEqual(a.rocks, c.rocks);
  for (const w of [a, c, createWorld({ seed: 3 }), createWorld({ seed: 77 })]) {
    assert.ok(w.vents.length >= 3 && w.vents.length <= 5, `vents ${w.vents.length}`);
    assert.ok(w.rocks.length >= 4 && w.rocks.length <= 8, `rocks ${w.rocks.length}`);
    for (const v of w.vents) {
      for (const k of ['x', 'y', 'r', 'strength', 'hue']) assert.equal(typeof v[k], 'number', `vent.${k}`);
      assert.ok(v.hue >= 30 && v.hue <= 50);
      assert.ok(v.x > 150 && v.x < w.width - 150 && v.y > 150 && v.y < w.height - 150, 'vent avoids edges');
      assert.ok(!insideRock(w, v.x, v.y, 20), 'vent not in a rock');
    }
    for (const r of w.rocks) {
      assert.ok(r.r > 0 && Array.isArray(r.pts) && r.pts.length >= 6);
      for (const p of r.pts) assert.ok(Math.hypot(p[0] - r.x, p[1] - r.y) <= r.r * 1.05);
    }
  }
});

test('vents emit warm, richer food that later dissolves', () => {
  const w = createWorld({ seed: 5, creatures: 0 });
  w.params.immigration = false;
  run(w, 300);
  const vf = w.food.filter((f) => f.kind === 'vent');
  assert.ok(vf.length > 20, `vent food ${vf.length}`);
  const pk = w.food.filter((f) => f.kind === 'plankton');
  const mean = (a) => a.reduce((s, f) => s + f.energy, 0) / a.length;
  assert.ok(mean(vf) > mean(pk) * 1.4, 'vent food is richer than plankton');
  for (const f of vf) {
    assert.ok(f.hue >= 20 && f.hue <= 60);
    assert.ok(w.vents.some((v) => Math.hypot(f.x - v.x, f.y - v.y) <= v.r + 1e-6), 'vent food near a vent');
  }
  const first = vf[0].id;
  run(w, 30 * 46);
  assert.ok(!w.food.some((f) => f.id === first), 'vent food decays');
  for (const v of w.vents) assert.ok(v.output > 0 && v.output <= 1);
});

test('creatures never end a step inside a rock; food never spawns inside one', () => {
  const w = createWorld({ seed: 8, creatures: 90 });
  // Even food dropped straight onto a rock goes elsewhere.
  const r = w.rocks[0];
  spawnFood(w, r.x, r.y, 40);
  introduce(w, 5);
  const inside = () => w.creatures.filter((c) => w.rocks.some((o) => Math.hypot(c.x - o.x, c.y - o.y) < o.r + c.radius - 1e-6));
  assert.equal(inside().length, 0);
  for (let i = 0; i < 2400; i++) {
    step(w);
    if (i % 10 === 0) {
      assert.equal(inside().length, 0, `tick ${w.tick}`);
      assert.ok(!w.food.some((f) => f.kind !== 'carcass' && insideRock(w, f.x, f.y)), `food in rock at ${w.tick}`);
    }
  }
  assert.ok(w.creatures.length > 0);
});

test('seasons cycle through all four quarters, modulate plankton and emit events', () => {
  assert.equal(DEFAULT_PARAMS.seasons, true);
  const w = createWorld({ seed: 2, creatures: 20 });
  assert.equal(w.season.name, 'Bloom');
  const seen = [];
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 7200; i++) {
    step(w);
    lo = Math.min(lo, w.season.plankton); hi = Math.max(hi, w.season.plankton);
    assert.ok(w.season.phase >= 0 && w.season.phase < 1);
    for (const e of drainEvents(w)) if (e.type === 'season') {
      seen.push(e.name);
      assert.equal(e.x, w.width / 2); assert.equal(e.y, w.height / 2);
      assert.equal(typeof e.hue, 'number');
      assert.equal(e.name, w.season.name);
    }
  }
  assert.deepEqual(seen, ['Waning', 'Scarcity', 'Return', 'Bloom']);
  assert.deepEqual(SEASONS, ['Bloom', 'Waning', 'Scarcity', 'Return']);
  assert.ok(lo < 0.5 && hi > 1.5, `range ${lo}..${hi}`);
  w.params.seasons = false;
  run(w, 1);
  assert.equal(w.season.plankton, 1);
  for (let i = 0; i < 3600; i++) { step(w); assert.ok(!drainEvents(w).some((e) => e.type === 'season')); }
});

test('serialize round-trip stays deterministic with geography and seasons', () => {
  const a = createWorld({ seed: 31 });
  run(a, 2000); // crosses into Waning, vents running, rocks in play
  const b = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(a))));
  assert.deepEqual(b.vents, a.vents);
  assert.deepEqual(b.rocks, a.rocks);
  assert.deepEqual(b.season, a.season);
  run(a, 1700); run(b, 1700);
  const snap = (w) => ({
    tick: w.tick, rng: w._rng.state, season: w.season, vents: w.vents,
    creatures: w.creatures.map((c) => [c.id, c.x, c.y, c.energy]),
    food: w.food.map((f) => [f.id, f.kind, f.x, f.y, f.energy]),
  });
  assert.deepEqual(snap(b), snap(a));
  assert.ok(a.food.some((f) => f.kind === 'vent'));
});

test('older saves without geography still load and step', () => {
  const a = createWorld({ seed: 12, creatures: 20 });
  const s = serializeWorld(a);
  delete s.world.vents; delete s.world.rocks; delete s.world.season;
  const b = deserializeWorld(JSON.parse(JSON.stringify(s)));
  run(b, 60);
  assert.ok(Array.isArray(b.vents) && Array.isArray(b.rocks));
  assert.equal(b.season.name, 'Bloom');
});
