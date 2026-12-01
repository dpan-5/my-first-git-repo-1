import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../src/sim/world.js';
import { serializeWorld, deserializeWorld } from '../src/sim/serialize.js';
import { TRAITS } from '../src/sim/genome.js';
import { computeTraitSeries, normTrait, TRAIT_KEYS } from '../src/ui/chart.js';

const run = (w, n) => { for (let i = 0; i < n; i++) step(w); };
const inBounds = (obj) => {
  for (const k of TRAIT_KEYS) {
    const [a, b] = TRAITS[k];
    assert.equal(typeof obj[k], 'number', k);
    assert.ok(obj[k] >= a - 1e-9 && obj[k] <= b + 1e-9, `${k}=${obj[k]} outside [${a}, ${b}]`);
  }
};

test('history samples carry trait means, diet splits and generation stats', () => {
  const w = createWorld({ seed: 7 });
  run(w, 1500);
  const withTraits = w.history.filter((s) => s.traits);
  assert.ok(withTraits.length >= w.history.length - 1, 'every populated sample has traits');
  for (const s of withTraits) {
    inBounds(s.traits);
    if (s.predators) { inBounds(s.traitsP); assert.ok(s.traitsP.diet > 0.5); } else assert.equal(s.traitsP, null);
    if (s.grazers) { inBounds(s.traitsG); assert.ok(s.traitsG.diet <= 0.5); } else assert.equal(s.traitsG, null);
    assert.ok(s.gen >= 0 && s.gen <= s.genMax);
    assert.ok(Number.isInteger(s.genMax));
  }
  const last = w.history.at(-1);
  assert.ok(last.genMax > 0, 'generations advance');
});

test('trait sampling does not disturb determinism', () => {
  const a = createWorld({ seed: 21 }), b = createWorld({ seed: 21 });
  run(a, 900); run(b, 900);
  assert.deepEqual(a.history, b.history);
  assert.equal(a._rng.state, b._rng.state);
});

test('serialize round-trip keeps trait samples', () => {
  const a = createWorld({ seed: 5 });
  run(a, 1200);
  const b = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(a))));
  assert.deepEqual(b.history, a.history);
  assert.ok(b.history.at(-1).traits);
  assert.deepEqual(b.history.at(-1).traitsP, a.history.at(-1).traitsP);
});

test('computeTraitSeries normalizes to 0..1 and tolerates old-format samples', () => {
  const w = createWorld({ seed: 9 });
  run(w, 900);
  const old = [
    { tick: 0, population: 40, food: 300, grazers: 30, predators: 10, species: { 1: 40 } },
    { tick: 30, population: 41, food: 290 },
    null,
  ];
  const hist = [...old, ...w.history];
  let S;
  assert.doesNotThrow(() => { S = computeTraitSeries(hist); });
  assert.equal(S.n, hist.length);
  assert.ok(S.hasAny);
  for (const k of TRAIT_KEYS) {
    assert.ok(Number.isNaN(S.all[k][0]) && Number.isNaN(S.all[k][1]) && Number.isNaN(S.all[k][2]));
    for (let i = old.length; i < S.n; i++) {
      const v = S.all[k][i];
      assert.ok(v >= 0 && v <= 1, `${k}[${i}]=${v}`);
    }
  }
  assert.ok(Number.isNaN(S.gen[0]));
  assert.ok(S.genPeak > 0);

  // Entirely old history / garbage input: no throw, nothing to draw.
  const O = computeTraitSeries(old);
  assert.equal(O.hasAny, false);
  assert.equal(computeTraitSeries(undefined).n, 0);
  assert.equal(normTrait('speed', TRAITS.speed[1]), 1);
  assert.ok(Number.isNaN(normTrait('speed', undefined)));
});
