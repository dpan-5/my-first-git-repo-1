import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, cull, introduce } from '../src/sim/world.js';
import { serializeWorld, deserializeWorld, bytesToBase64, base64ToBytes, VERSION } from '../src/sim/serialize.js';

const run = (w, n) => { for (let i = 0; i < n; i++) step(w); };
const roundTrip = (w) => deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
const snapshot = (w) => ({
  tick: w.tick,
  totals: w.totals,
  nextId: w._nextId,
  rng: w._rng.state,
  creatures: w.creatures.map((c) => [c.id, c.x, c.y, c.vx, c.vy, c.angle, c.energy, c.speciesId, c._mem]),
  food: w.food.map((f) => [f.id, f.x, f.y, f.energy]),
  species: [...w.species.values()].map((s) => [s.id, s.name, s.count, s.peak, s.extinctTick]),
  history: w.history.length,
});

test('round-trip continues the simulation identically (seed 4, 2000 + 1500 ticks)', () => {
  const a = createWorld({ seed: 4 });
  run(a, 2000);
  const json = JSON.stringify(serializeWorld(a));
  const b = deserializeWorld(JSON.parse(json));
  assert.deepEqual(snapshot(b), snapshot(a));
  run(a, 1500); run(b, 1500);
  assert.ok(a.creatures.length > 0);
  assert.deepEqual(snapshot(b), snapshot(a));
  assert.deepEqual(b.history, a.history);
  // Serializing the continued worlds gives the same data too (ignoring the timestamp).
  const sa = serializeWorld(a), sb = serializeWorld(b);
  delete sa.savedAt; delete sb.savedAt;
  assert.deepEqual(sb, sa);
});

test('round-trip preserves params, species founders, pending deaths and events', () => {
  const a = createWorld({ seed: 11, creatures: 40 });
  a.params.mutation = 2.5; a.params.immigration = false;
  run(a, 300);
  introduce(a, 3, 0.9);
  cull(a, 0.3); // marks creatures dead (_alive=false, _cause) to be processed next step
  const b = roundTrip(a);
  assert.deepEqual(b.params, a.params);
  assert.deepEqual(b.events, a.events);
  assert.ok(b.species instanceof Map && b.species.size === a.species.size);
  for (const [id, sp] of a.species) {
    const bs = b.species.get(id);
    assert.equal(bs.name, sp.name);
    assert.deepEqual(bs.founder.traits, sp.founder.traits);
    assert.deepEqual([...bs.founder.w], [...sp.founder.w]);
  }
  assert.deepEqual(b.creatures.map((c) => [c._alive, c._cause, c._cool, c._attackCool, c.maxAge]),
    a.creatures.map((c) => [c._alive, c._cause, c._cool, c._attackCool, c.maxAge]));
  run(a, 600); run(b, 600);
  assert.deepEqual(snapshot(b), snapshot(a));
});

test('genome weights survive exactly (bit-for-bit Float32)', () => {
  const a = createWorld({ seed: 7 });
  run(a, 500);
  // Inject awkward values to be sure bytes (not decimal text) are preserved.
  const w = a.creatures[0].genome.w;
  w[0] = 1 / 3; w[1] = -0; w[2] = 1e-40; w[3] = 3.4e38;
  const b = roundTrip(a);
  for (let i = 0; i < a.creatures.length; i++) {
    const ga = a.creatures[i].genome, gb = b.creatures[i].genome;
    assert.ok(gb.w instanceof Float32Array);
    assert.equal(gb.w.length, ga.w.length);
    assert.deepEqual(new Uint8Array(gb.w.buffer), new Uint8Array(ga.w.buffer.slice(ga.w.byteOffset, ga.w.byteOffset + ga.w.byteLength)));
    assert.deepEqual(gb.traits, ga.traits);
  }
  // Shared genome objects stay shared (stored once).
  const s = serializeWorld(a);
  assert.ok(s.genomes.length <= a.creatures.length + a.species.size);
});

test('base64 helpers round-trip all lengths', () => {
  for (let n = 0; n < 20; n++) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 97 + n * 13) & 255);
    assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
  }
  assert.equal(bytesToBase64(new TextEncoder().encode('Lumen')), 'THVtZW4=');
});

test('rejects bad input with friendly errors', () => {
  const good = serializeWorld(createWorld({ seed: 3, creatures: 10 }));
  assert.equal(good.format, 'lumen-deep');
  assert.equal(good.version, VERSION);
  assert.throws(() => deserializeWorld(null), /Not a Lumen Deep save/);
  assert.throws(() => deserializeWorld({}), /Not a Lumen Deep save/);
  assert.throws(() => deserializeWorld('not json{'), /invalid JSON/);
  assert.throws(() => deserializeWorld({ ...good, format: 'other' }), /Not a Lumen Deep save/);
  assert.throws(() => deserializeWorld({ ...good, version: VERSION + 1 }), /newer version/);
  assert.throws(() => deserializeWorld({ ...good, version: 'x' }), /invalid version/);
  assert.throws(() => deserializeWorld({ ...good, creatures: undefined }), /incomplete or corrupt/);
  assert.throws(() => deserializeWorld({ ...good, genomes: [{ traits: {}, w: '!!!' }] }), /base64/);
  // A JSON string of a good save is accepted.
  assert.equal(deserializeWorld(JSON.stringify(good)).creatures.length, 10);
});
