import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, spawnFood, drainEvents } from '../src/sim/world.js';
import { createTimeline } from '../src/timeline/timeline.js';

// One "frame" = one tick + drain + observe, like main.js at 1x.
const run = (w, tl, n, onTick) => {
  for (let i = 0; i < n; i++) {
    step(w); drainEvents(w); tl?.observe(w);
    onTick?.(w);
  }
};
const fingerprint = (w) => w.creatures.map((c) => `${c.id}:${c.x.toFixed(6)},${c.y.toFixed(6)},${c.energy.toFixed(6)}`).join('|');

test('snapshots accumulate every N ticks and thin when full, spanning the whole run', () => {
  const w = createWorld({ seed: 21, creatures: 40 });
  const tl = createTimeline({ every: 50, max: 10 });
  tl.observe(w);
  assert.equal(tl.snapshots.length, 1);
  assert.equal(tl.snapshots[0].tick, 0);
  run(w, tl, 200);
  assert.deepEqual(tl.snapshots.map((s) => s.tick), [0, 50, 100, 150, 200]);
  const s = tl.snapshots[2];
  assert.equal(typeof s.data, 'string');
  assert.ok(s.population > 0 && s.species > 0 && s.branch === 1);

  run(w, tl, 1800);
  const ticks = tl.snapshots.map((x) => x.tick);
  assert.ok(ticks.length <= 10, `kept ${ticks.length}`);
  assert.equal(ticks[0], 0, 'first snapshot always kept');
  assert.equal(ticks[ticks.length - 1], 2000, 'latest snapshot kept');
  for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i] > ticks[i - 1]);
  // Older gaps are wider than recent ones (thinned older half).
  assert.ok(ticks[1] - ticks[0] > ticks[ticks.length - 1] - ticks[ticks.length - 2]);
});

test('restore(t) then stepping reproduces the original future exactly', () => {
  const w = createWorld({ seed: 5 });
  const tl = createTimeline({ every: 300, max: 40 });
  const future = new Map();
  tl.observe(w);
  run(w, tl, 2400, (x) => { if (x.tick > 1000 && x.tick % 100 === 0) future.set(x.tick, fingerprint(x)); });

  const r = tl.restore(1000); // nearest <= 1000 is 900
  assert.equal(r.tick, 900);
  assert.notEqual(r, w);
  assert.equal(tl.branch, 2, 'snapshots past 900 existed, so a new branch starts');
  let checked = 0;
  run(r, tl, 1500, (x) => { const fp = future.get(x.tick); if (fp) { assert.equal(fingerprint(x), fp, `diverged at ${x.tick}`); checked++; } });
  assert.ok(checked >= 14, `checked ${checked}`);
  assert.ok(r.creatures.length > 0);
  // Restoring to the tip of the lineage does not fork.
  const tip = tl.snapshots.at(-1).tick;
  const branch = tl.branch;
  assert.equal(tl.restore(tip + 50).tick, tip);
  assert.equal(tl.branch, branch);
});

test('an intervention after a restore grows a new branch; the old one is kept and can be restored', () => {
  const w = createWorld({ seed: 9 });
  const tl = createTimeline({ every: 200 });
  tl.observe(w);
  run(w, tl, 2000);
  const original = tl.snapshots.map((s) => s.tick);
  assert.equal(original[original.length - 1], 2000);
  const origAt1600 = fingerprint(w);

  const r = tl.restore(1000);
  assert.equal(r.tick, 1000);
  assert.equal(tl.branch, 2, 'restoring before the tip starts branch 2');
  assert.deepEqual(tl.snapshots.map((s) => s.tick), original.filter((t) => t <= 1000));
  let b = tl.branches;
  assert.equal(b.length, 2);
  assert.deepEqual(b.map((x) => [x.id, x.active]), [[2, true], [1, false]]);
  assert.equal(b[1].lastTick, 2000);
  assert.equal(b[1].forkTick, 1000);
  assert.equal(b[0].fromTick, 1000);

  spawnFood(r, 800, 600, 200); // intervene: fate changes
  run(r, tl, 1000);
  assert.equal(tl.snapshots[tl.snapshots.length - 1].tick, 2000);
  assert.equal(tl.snapshots[tl.snapshots.length - 1].branch, 2);
  assert.notEqual(fingerprint(r), origAt1600, 'history diverged');
  b = tl.branches;
  assert.equal(b.find((x) => x.id === 1).snapshots, original.length);
  assert.equal(tl.branchSnapshots(1).length, original.length);

  // Jump back to the abandoned original branch: its tip, exactly as it was.
  const back = tl.restoreBranch(1);
  assert.equal(back.tick, 2000);
  assert.equal(fingerprint(back), origAt1600);
  assert.equal(tl.branch, 1);
  assert.deepEqual(tl.branches.map((x) => [x.id, x.active, x.forkTick]), [[1, true, null], [2, false, 1000]]);

  // restoreBranch with a tick inside the other branch's own segment forks again.
  const mid = tl.restoreBranch(2, 1400);
  assert.equal(mid.tick, 1400);
  assert.equal(tl.branch, 3);
  const ids = tl.branches.map((x) => x.id).sort();
  assert.deepEqual(ids, [1, 2, 3]);
  assert.equal(tl.branches.find((x) => x.id === 2).forkTick, 1400);
  assert.equal(tl.branches.find((x) => x.id === 1).forkTick, 1000);
});

test('abandoned branches are capped at 3', () => {
  const w = createWorld({ seed: 3, creatures: 30 });
  const tl = createTimeline({ every: 100 });
  tl.observe(w);
  let cur = w;
  run(cur, tl, 600);
  for (let i = 0; i < 5; i++) {
    cur = tl.restore(200);
    spawnFood(cur, 400, 400, 20);
    run(cur, tl, 300);
  }
  const b = tl.branches;
  assert.equal(b.length, 4);
  assert.equal(b.filter((x) => !x.active).length, 3);
  assert.equal(tl.branch, 6);
});

test('auto-resets for a different seed, a rewound tick, or a foreign world; reset() clears', () => {
  const w = createWorld({ seed: 1, creatures: 20 });
  const tl = createTimeline({ every: 100 });
  tl.observe(w); run(w, tl, 300);
  assert.equal(tl.snapshots.length, 4);
  const other = createWorld({ seed: 2, creatures: 20 });
  tl.observe(other);
  assert.equal(tl.snapshots.length, 1);
  assert.equal(tl.snapshots[0].tick, 0);
  run(other, tl, 250);
  const fresh = createWorld({ seed: 2, creatures: 20 }); // same seed, new object => new run
  tl.observe(fresh);
  assert.equal(tl.snapshots.length, 1);
  tl.reset();
  assert.equal(tl.snapshots.length, 0);
  assert.equal(tl.branches.length, 1);
  assert.equal(tl.restore(0), null);
});
