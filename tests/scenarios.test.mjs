import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, DEFAULT_PARAMS, PARAM_RANGES } from '../src/sim/world.js';
import { SCENARIOS, createScenarioWorld, getScenario } from '../src/scenarios/scenarios.js';

const run = (w, n) => { for (let i = 0; i < n; i++) step(w); };
const fingerprint = (w) => JSON.stringify({
  tick: w.tick, n: w.creatures.length, food: w.food.length, species: w.totals.speciesEver,
  xs: w.creatures.slice(0, 20).map((c) => [Math.round(c.x * 100), Math.round(c.y * 100), c.speciesId]),
});

test('scenario list is well formed', () => {
  assert.equal(SCENARIOS.length, 6);
  const ids = new Set();
  for (const sc of SCENARIOS) {
    for (const k of ['id', 'title', 'blurb', 'icon']) assert.equal(typeof sc[k], 'string', `${sc.id}.${k}`);
    assert.match(sc.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(sc.id), `duplicate id ${sc.id}`); ids.add(sc.id);
    assert.ok(Number.isInteger(sc.seed), `${sc.id}.seed`);
    assert.ok(Number.isFinite(sc.hue), `${sc.id}.hue`);
    for (const [k, v] of Object.entries(sc.params || {})) {
      assert.ok(k in DEFAULT_PARAMS, `${sc.id}: unknown param ${k}`);
      if (PARAM_RANGES[k]) assert.ok(v >= PARAM_RANGES[k][0] && v <= PARAM_RANGES[k][1], `${sc.id}.${k} in range`);
    }
    assert.equal(getScenario(sc.id), sc);
  }
  assert.throws(() => createScenarioWorld('nope', createWorld), /Unknown scenario/);
});

for (const sc of SCENARIOS) {
  test(`scenario ${sc.id}: deterministic world with its seed, params and options`, () => {
    const a = createScenarioWorld(sc.id, createWorld);
    const b = createScenarioWorld(sc.id, createWorld);
    assert.equal(a.seed, sc.seed);
    assert.equal(a.scenario, sc.id);
    assert.deepEqual(a.params, { ...DEFAULT_PARAMS, ...sc.params });
    if (sc.worldOpts?.creatures) assert.equal(a.creatures.length, sc.worldOpts.creatures);
    assert.equal(fingerprint(a), fingerprint(b));
    // Scenario params must not leak into the shared defaults.
    assert.notEqual(a.params, DEFAULT_PARAMS);
    run(a, 2 * 60 * 30);          // 2 sim-minutes
    run(b, 2 * 60 * 30);
    assert.ok(a.creatures.length > 0, 'population survives 2 sim-minutes');
    assert.equal(fingerprint(a), fingerprint(b), 'same history');
  });
}
