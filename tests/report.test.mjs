import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, drainEvents } from '../src/sim/world.js';
import { createChronicle } from '../src/chronicle/chronicle.js';
import { createChallenges } from '../src/challenges/challenges.js';
import { buildReport, sanitizeEntry, reportFilename } from '../src/report/report.js';

function checkHtml(html, world) {
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes(`seed ${world.seed}`), 'seed in title');
  assert.ok(!/undefined|NaN/.test(html), 'no undefined/NaN');
  assert.ok(!/<script/i.test(html), 'no script tags');
}

test('buildReport renders a full expedition report from a real run', () => {
  const world = createWorld({ seed: 11, creatures: 60 });
  const chronicle = createChronicle();
  const challenges = createChallenges({ storage: null });
  const target = 5 * 60 * 30;
  while (world.tick < target) {
    for (let i = 0; i < 3; i++) step(world);
    const ev = drainEvents(world);
    chronicle.observe(ev, world);
    challenges.observe(ev, world);
  }
  // Hostile text in a chronicle entry must be escaped.
  chronicle.entries.push({ tick: world.tick, era: 'Tide 6', title: 'Probe <b>', text: 'x <script>alert(1)</script> <i data-species="1">Name</i> &amp; y', kind: 'note', hue: 10 });
  const html = buildReport(world, { chronicle, challenges });
  checkHtml(html, world);
  assert.ok(html.includes('<svg'), 'has svg charts');
  assert.ok(html.includes('<polygon'), 'population chart drawn');
  assert.ok(html.includes('<polyline'), 'trait chart drawn');
  const names = [...world.species.values()].map((s) => s.name);
  assert.ok(names.some((n) => html.includes(n)), 'species name present');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'script escaped');
  assert.ok(html.includes('<i>Name</i> &amp; y'), 'italics kept, entity not doubled');
  assert.ok(html.includes('@media print'));
  assert.equal(reportFilename(world), `lumen-deep-report-seed11-t${world.tick}.html`);
});

test('buildReport tolerates an old-format world without traits or extras', () => {
  const world = createWorld({ seed: 3, creatures: 30 });
  for (let i = 0; i < 1200; i++) step(world);
  for (const s of world.history) { delete s.traits; delete s.traitsP; delete s.traitsG; delete s.gen; }
  for (const sp of world.species.values()) { delete sp.founder; delete sp.peak; }
  delete world.totals;
  const html = buildReport(world);
  checkHtml(html, world);
  assert.match(html, /No trait samples/);
  const empty = buildReport({ seed: 5, tick: 0, species: new Map(), history: [], creatures: [] });
  checkHtml(empty, { seed: 5 });
});

test('sanitizeEntry keeps only bare <i>', () => {
  assert.equal(sanitizeEntry('<i data-species="2" onclick="x">A</i> <img src=x onerror=y>'), '<i>A</i> &lt;img src=x onerror=y&gt;');
});
