// Audio engine smoke tests with a minimal fake WebAudio graph (runs in plain Node).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const counts = { osc: 0, delay: 0, filter: 0 };

function param(v = 0) {
  return {
    value: v,
    setValueAtTime(x) { this.value = x; return this; },
    linearRampToValueAtTime(x) { this.value = x; return this; },
    exponentialRampToValueAtTime(x) {
      if (!(x > 0)) throw new RangeError('exponential ramp target must be > 0');
      this.value = x; return this;
    },
    setTargetAtTime(x) { this.value = x; return this; },
    cancelScheduledValues() { return this; },
  };
}
function node(extra = {}) {
  return {
    connect(n) { return n; },
    disconnect() {},
    ...extra,
  };
}
function source(extra = {}) {
  return node({ start() {}, stop() {}, onended: null, ...extra });
}

class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 8000;
    this.state = 'running';
    this.destination = node();
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  createGain() { return node({ gain: param(1) }); }
  createStereoPanner() { return node({ pan: param(0) }); }
  createBiquadFilter() { counts.filter++; return node({ type: 'lowpass', frequency: param(350), Q: param(1) }); }
  createDelay() { counts.delay++; return node({ delayTime: param(0) }); }
  createConvolver() { return node({ buffer: null }); }
  createDynamicsCompressor() {
    return node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
  }
  createOscillator() {
    counts.osc++;
    return source({ type: 'sine', frequency: param(440), detune: param(0) });
  }
  createBufferSource() { return source({ buffer: null, loop: false }); }
  createBuffer(ch, len, rate) {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: (c) => data[c] };
  }
}

// Remember the context the engine created so tests can drive its clock.
let lastCtx = null;
function getCtx() { return lastCtx; }
globalThis.window = globalThis;
globalThis.AudioContext = class extends FakeAudioContext { constructor() { super(); lastCtx = this; } };

const { createAudio, speciesFingerprint } = await import('../src/audio/audio.js');

const ALL_TYPES = ['birth', 'kill', 'speciation', 'extinction', 'bloom', 'season', 'eat', 'death'];
function world() {
  const creatures = [];
  for (let i = 0; i < 40; i++) {
    creatures.push({ id: i + 1, x: (i * 97) % 3200, y: (i * 53) % 2000, hue: (i * 37) % 360, diet: i % 4 === 0 ? 0.9 : 0.1, speciesId: i % 5 });
  }
  return { width: 3200, height: 2000, creatures, species: new Map(), season: { enabled: true, plankton: 1.2 } };
}
function ev(type, i = 0) {
  return { type, x: (i * 131) % 3200, y: (i * 71) % 2000, hue: (i * 29) % 360, speciesId: i % 7, name: 'Bloom' };
}
async function started() {
  const a = createAudio();
  await a.start();
  return a;
}

test('everything is a no-op before start()', () => {
  const a = createAudio();
  const w = world();
  assert.doesNotThrow(() => {
    a.setListener({ x: 100, y: 100, zoom: 1, width: 800, height: 600 });
    a.select(w.creatures[0], w);
    a.handleEvents(ALL_TYPES.map((t) => ev(t)), w);
    a.update(w);
    a.select(null);
    a.setVolume(0.4);
    a.setEnabled(false);
  });
  assert.equal(a.started, false);
});

test('start + each event type plays without throwing (with and without a listener)', async () => {
  const a = await started();
  const w = world();
  for (const withListener of [false, true]) {
    if (withListener) a.setListener({ x: 1600, y: 1000, zoom: 2, width: 1280, height: 720 });
    for (const t of ALL_TYPES) {
      assert.doesNotThrow(() => a.handleEvents([ev(t, 3)], w));
    }
    // off-screen events too
    assert.doesNotThrow(() => a.handleEvents([{ type: 'birth', x: 10, y: 10, hue: 40, speciesId: 2 }], w));
  }
  assert.doesNotThrow(() => a.setListener(null));
  assert.doesNotThrow(() => a.setListener({ x: NaN, y: 0, zoom: 0, width: 0, height: 0 }));
});

test('select pings immediately and then quietly every ~3.5 s, stops on null', async () => {
  const a = await started();
  const w = world();
  const ctx = getCtx(a);
  a.setListener({ x: 1600, y: 1000, zoom: 1, width: 1280, height: 720 });
  let before = counts.osc;
  a.select(w.creatures[0], w);
  assert.equal(counts.osc - before, 1, 'one sonar oscillator for the selection ping');
  assert.ok(counts.delay > 0, 'echo taps use delay nodes');
  assert.equal(a.stats.selectedId, w.creatures[0].id);

  before = counts.osc;
  let pings = 0;
  for (let t = 0.25; t <= 10.5; t += 0.25) {
    ctx.currentTime = t;
    const b = counts.osc;
    a.update(w);
    if (counts.osc > b) pings++;
  }
  assert.ok(pings >= 2 && pings <= 3, `periodic pings over ~10 s: ${pings}`);

  a.select(null);
  before = counts.osc;
  for (let t = 10.75; t <= 20; t += 0.25) { ctx.currentTime = t; a.update(w); }
  assert.equal(counts.osc, before, 'no pings after select(null)');

  // a creature that disappears stops the sonar too
  a.select(w.creatures[1], w);
  w.creatures.splice(1, 1);
  for (let t = 20.25; t <= 30; t += 0.25) { ctx.currentTime = t; a.update(w); }
  assert.equal(a.stats.selectedId, null);
});

test('rate limiting caps voices over a burst', async () => {
  const a = await started();
  const ctx = getCtx(a);
  const w = world();
  ctx.currentTime = 100;
  const before = counts.osc;
  // a huge burst in a single instant: every type, many times
  for (let k = 0; k < 50; k++) {
    a.handleEvents(Array.from({ length: 80 }, (_, i) => ev(ALL_TYPES[i % ALL_TYPES.length], i + k)), w);
  }
  const voices = a.stats.active;
  assert.ok(voices <= 8, `voices in one instant capped (got ${voices})`); // MAX_PER_SECOND + 2 borrowed
  assert.ok(voices >= 1);
  // speciation (8 osc+1 shimmer) + season (9) + extinction (2) + bloom (1) + kill (1) + birth (2) worst case
  assert.ok(counts.osc - before <= 30, `oscillators created in burst: ${counts.osc - before}`);
  // over one simulated second at 60 fps, still capped by the per-second budget and concurrency
  for (let f = 1; f <= 60; f++) {
    ctx.currentTime = 100 + f / 60;
    a.handleEvents(Array.from({ length: 20 }, (_, i) => ev(ALL_TYPES[i % ALL_TYPES.length], i + f)), w);
  }
  assert.ok(a.stats.active <= 12, `concurrency cap (got ${a.stats.active})`);
});

test('species fingerprint is deterministic and varied', () => {
  const a = speciesFingerprint(17, 200);
  const b = speciesFingerprint(17, 200);
  assert.deepEqual(a, b);
  const prints = new Set();
  for (let i = 0; i < 40; i++) prints.add(JSON.stringify(speciesFingerprint(i, (i * 41) % 360)));
  assert.ok(prints.size > 20);
  assert.equal(speciesFingerprint(null).fm, 3.5, 'events without speciesId keep the original timbre');
});

