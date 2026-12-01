import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, drainEvents, introduceGenome } from '../src/sim/world.js';
import { TRAITS, N_WEIGHTS, N_IN, N_HID, N_OUT, IN, OUT } from '../src/sim/genome.js';
import { serializeWorld, deserializeWorld } from '../src/sim/serialize.js';
import {
  buildGenome, defaultDesign, estimateBudget, sanitizeName, metabolicCost, randomDesign, applyPreset,
} from '../src/lab/design.js';
import { createRng } from '../src/sim/rng.js';

const run = (w, n) => { for (let i = 0; i < n; i++) step(w); };
const grazer = (seed = 3) => ({
  traits: { size: 0.8, speed: 0.95, sense: 0.95, diet: 0.05, glow: 0.6, fertility: 0.68, hue: 190 }, preset: 'cautious', seed,
});

test('introduceGenome founds one designed species, adds creatures near the drop point, emits speciation', () => {
  const w = createWorld({ seed: 5 });
  drainEvents(w);
  const before = w.creatures.length, speciesBefore = w.species.size, ever = w.totals.speciesEver;
  const out = introduceGenome(w, buildGenome(grazer()), 1000, 700, { count: 5, name: 'Lumina  <b>testa</b>!!' });
  assert.equal(out.length, 5);
  assert.equal(w.creatures.length, before + 5);
  assert.equal(w.species.size, speciesBefore + 1);
  assert.equal(w.totals.speciesEver, ever + 1);
  const sp = w.species.get(out[0].speciesId);
  assert.equal(sp.designed, true);
  assert.equal(sp.name, 'Lumina btestab');          // sanitized: tags/punctuation stripped, spaces collapsed
  assert.equal(sp.count, 5);
  assert.equal(sp.parentId, null);
  for (const c of out) {
    assert.equal(c.speciesId, sp.id);
    assert.ok(Math.hypot(c.x - 1000, c.y - 700) < 200, 'near drop point (allowing rock push-out)');
  }
  assert.equal(out[0].genome.traits.size, 0.8);       // first is the exact design
  const ev = drainEvents(w).filter((e) => e.type === 'speciation');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].designed, true);
  assert.equal(ev[0].speciesId, sp.id);
  assert.equal(ev[0].name, sp.name);
});

test('introduceGenome: procedural name by default, clamps traits, tolerates junk input, max name 32', () => {
  const w = createWorld({ seed: 2, creatures: 20 });
  const [c] = introduceGenome(w, { traits: { size: 99, speed: -3, hue: 725, diet: NaN }, w: [1, 2] }, -50, 99999);
  const sp = w.species.get(c.speciesId);
  assert.match(sp.name, /^\S+ \S+$/);
  assert.equal(c.genome.traits.size, TRAITS.size[1]);
  assert.equal(c.genome.traits.speed, TRAITS.speed[0]);
  assert.equal(c.genome.traits.hue, 5);
  assert.ok(c.genome.traits.diet >= 0 && c.genome.traits.diet <= 1);
  assert.equal(c.genome.w.length, N_WEIGHTS);
  assert.ok(c.x >= 0 && c.x <= w.width && c.y >= 0 && c.y <= w.height);
  const [d] = introduceGenome(w, buildGenome(grazer()), 500, 500, { name: 'x'.repeat(80) });
  assert.equal(w.species.get(d.speciesId).name.length, 32);
  run(w, 30); // stepping with designed creatures works
});

test('serialize round-trip keeps the designed flag', () => {
  const w = createWorld({ seed: 9, creatures: 30 });
  const [c] = introduceGenome(w, buildGenome(grazer()), 800, 800, { count: 3, name: 'Abyssa nova' });
  run(w, 60);
  const b = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
  const sp = b.species.get(c.speciesId);
  assert.equal(sp.designed, true);
  assert.equal(sp.name, 'Abyssa nova');
  // non-designed species stay undesigned
  assert.ok([...b.species.values()].some((s) => !s.designed));
});

test('a reasonable designed grazer is added with consistent counts over 2 sim-minutes (seed 5)', () => {
  const w = createWorld({ seed: 5 });
  const out = introduceGenome(w, buildGenome(grazer(33)), w.width / 2, w.height / 2, { count: 10 });
  const id = out[0].speciesId;
  for (let i = 0; i < 3600; i++) {
    step(w);
    if (i % 600 === 0) {
      const sp = w.species.get(id);
      assert.equal(sp.count, w.creatures.filter((c) => c.speciesId === id).length);
    }
  }
  const sp = w.species.get(id);
  const live = w.creatures.filter((c) => c.speciesId === id).length;
  assert.equal(sp.count, live);
  assert.ok(sp.peak >= 10);
  assert.equal(sp.extinctTick === null, live > 0);
});

test('design helpers: deterministic brains, presets, budget, sanitize', () => {
  const a = buildGenome(grazer(7)), b = buildGenome(grazer(7));
  assert.deepEqual([...a.w], [...b.w]);
  const D0 = N_IN * N_HID + N_HID * N_OUT;
  const idx = (i, o) => D0 + i * N_OUT + o;
  const caut = buildGenome({ ...grazer(7), preset: 'cautious' }).w;
  const bold = buildGenome({ ...grazer(7), preset: 'bold' }).w;
  const wand = buildGenome({ ...grazer(7), preset: 'wanderer' }).w;
  assert.ok(caut[idx(IN.OTH_Y, OUT.TURN)] < -1.5);
  assert.ok(bold[idx(IN.OTH_Y, OUT.TURN)] > 1.5);
  assert.ok(wand[idx(IN.BIAS, OUT.THRUST)] > caut[idx(IN.BIAS, OUT.THRUST)]);
  assert.ok(wand[idx(IN.FOOD_Y, OUT.TURN)] < caut[idx(IN.FOOD_Y, OUT.TURN)]);
  assert.equal(applyPreset(new Float32Array(N_WEIGHTS), 'none', 0).every((x) => x === 0), true);

  // formula mirrors world.js
  const t = { size: 1, speed: 1, sense: 1, glow: 1 };
  assert.ok(Math.abs(metabolicCost(t, 1) - (0.9 + 2.2 + 0.5 + 0.25)) < 1e-9);
  const ok = estimateBudget(defaultDesign(4));
  assert.equal(ok.unviable, false);
  const monster = estimateBudget({ traits: { size: 1.6, speed: 1.6, sense: 1.8, diet: 1, glow: 1, fertility: 0.8, hue: 0 }, preset: 'bold', seed: 1 });
  assert.equal(monster.unviable, true);
  assert.equal(monster.level, 'hungry');
  assert.ok(['lean', 'balanced', 'hungry'].includes(estimateBudget(randomDesign(createRng(3))).level));

  assert.equal(sanitizeName('  Vela   <script>lucens '), 'Vela scriptlucens');
  assert.equal(sanitizeName('a'.repeat(50)).length, 32);
});
