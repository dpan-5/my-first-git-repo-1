import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, drainEvents, cull, introduce } from '../src/sim/world.js';
import { createChronicle, TIDE } from '../src/chronicle/chronicle.js';

const strip = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

// Run the sim in frame-sized batches (variable steps per frame, like main.js at speed > 1).
function run(world, chron, ticks, onTick) {
  const target = world.tick + ticks;
  let f = 0;
  while (world.tick < target) {
    const n = 1 + (f++ % 4);
    for (let i = 0; i < n && world.tick < target; i++) { step(world); onTick?.(world); }
    chron.observe(drainEvents(world), world);
  }
}

function checkEntries(entries, world) {
  for (const e of entries) {
    assert.ok(Number.isInteger(e.tick) && e.tick >= 0, 'tick');
    assert.match(e.era, /^Tide \d+$/);
    assert.equal(typeof e.kind, 'string');
    assert.ok(Number.isFinite(e.hue));
    assert.ok(!/undefined|NaN|null|\[object/.test(e.text), `bad text: ${e.text}`);
    // Only <i data-species> tags allowed; no stray markup.
    assert.ok(!/<(?!\/?i[ >])/.test(e.text), `stray tag: ${e.text}`);
    for (const m of e.text.matchAll(/<i data-species="(\d+)">([^<]+)<\/i>/g)) {
      const s = world.species.get(+m[1]);
      assert.ok(s, `species ${m[1]} exists`);
      assert.ok(m[2] === s.name || m[2].startsWith(s.name + " "), `name ${m[2]}`);
    }
    if (e.speciesId != null) assert.ok(world.species.has(e.speciesId));
  }
  for (let i = 1; i < entries.length; i++) assert.ok(entries[i].tick >= entries[i - 1].tick, 'chronological');
}

test('chronicle writes a selective, well-formed natural history', () => {
  const world = createWorld({ seed: 7, creatures: 60 });
  const chron = createChronicle();
  run(world, chron, TIDE * 5);
  const E = chron.entries;
  assert.ok(E.length >= 5, `entries produced (${E.length})`);
  assert.ok(E.length <= 60, `rate limited (${E.length})`);
  assert.equal(E[0].kind, 'founding');
  assert.ok(E[0].tick <= 1);
  const founders = [...world.species.values()].filter((s) => s.parentId === null && s.bornTick === 0);
  for (const s of founders) assert.ok(E[0].text.includes(s.name), `founding mentions ${s.name}`);
  assert.ok(E.some((e) => /<i data-species=/.test(e.text) && e.kind !== 'founding'), 'species named later');
  checkEntries(E, world);
  // Ordinary entries are spaced; count entries in any 300-tick window.
  let maxBurst = 0;
  for (let i = 0; i < E.length; i++) {
    let j = i; while (j < E.length && E[j].tick - E[i].tick < 300) j++;
    maxBurst = Math.max(maxBurst, j - i);
  }
  assert.ok(maxBurst <= 5, `bursty (${maxBurst})`);
});

test('cataclysms and immigrants are recorded and aggregated', () => {
  const world = createWorld({ seed: 3, creatures: 60 });
  const chron = createChronicle();
  run(world, chron, TIDE * 2);
  cull(world, 0.85);
  run(world, chron, 60);
  introduce(world, 3);
  run(world, chron, TIDE);
  const cata = chron.entries.filter((e) => e.kind === 'cataclysm');
  assert.equal(cata.length, 1, 'one aggregated cataclysm entry');
  assert.ok(chron.entries.some((e) => e.kind === 'immigration' && /dark beyond/.test(e.text)), 'immigrants noted');
  checkEntries(chron.entries, world);
});

test('reset and world replacement clear the journal; entries are capped', () => {
  const chron = createChronicle();
  const w1 = createWorld({ seed: 1, creatures: 40 });
  run(w1, chron, 600);
  assert.ok(chron.entries.length > 0);
  chron.reset();
  assert.equal(chron.entries.length, 0);
  const w2 = createWorld({ seed: 2, creatures: 40 });
  chron.observe([], w1);
  chron.observe([], w2);
  assert.equal(chron.entries.length, 1);
  assert.ok(chron.entries[0].text.includes([...w2.species.values()][0].name));
});

test('sample journal (printed for review)', () => {
  const lines = [];
  for (const seed of [11, 2]) {
    const world = createWorld({ seed, creatures: 60 });
    const chron = createChronicle();
    run(world, chron, TIDE * 8, (w) => { if (w.tick === TIDE * 5) cull(w, 0.6); });
    checkEntries(chron.entries, world);
    const kinds = {};
    for (const e of chron.entries) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
    lines.push(`--- seed ${seed}: ${chron.entries.length} entries over 8 tides ${JSON.stringify(kinds)}`);
    for (const e of chron.entries.slice(0, seed === 11 ? 15 : 40)) lines.push(`[${e.era}] (${e.kind}) ${e.title ? e.title + ' / ' : ''}${strip(e.text)}`);
  }
  console.log(lines.join('\n'));
});
