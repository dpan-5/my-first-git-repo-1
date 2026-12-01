// Lumen Deep — generative WebAudio soundscape.
// Pure synthesis: an evolving drone bed driven by the world state, plus sparse,
// pentatonic-quantized event voices. Everything is a no-op until start().

const ROOT = 73.42; // D2
// D minor pentatonic intervals (semitones)
const PENTA = [0, 3, 5, 7, 10];

// Rate limiting
const MAX_PER_SECOND = 6;
const TYPE_GAP = 0.12; // seconds between two voices of the same type
const MAX_CONCURRENT = 12;
const EAT_SAMPLE = 10; // play at most 1 in N eat events (then still rate-limited)
const TYPE_MIN_GAP = { eat: 0.5, extinction: 0.9, speciation: 0.6, bloom: 0.5, season: 6, ping: 3 };
// Selection sonar: the follow-up ping period while a creature stays selected.
const PING_PERIOD = 3.5;
const PING_SENSE = 220; // world units: prey/predators within this make the ping a touch louder
// Priority order when many events arrive in one frame (rare / meaningful first)
const PRIORITY = ['season', 'speciation', 'extinction', 'bloom', 'kill', 'birth', 'eat'];
const IMPORTANT = new Set(['season', 'speciation', 'extinction', 'bloom']);
// Season cue: semitone offsets of a soft two/three-note chime (Bloom rises, Scarcity sinks).
const SEASON_CUES = {
  Bloom: [0, 7, 12],
  Waning: [7, 3],
  Scarcity: [3, 0, -5],
  Return: [0, 5, 10],
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Per-species voice fingerprint: small, deterministic timbre differences derived from
// speciesId (+ hue) so lineages sound subtly different. Pitches stay on the scale.
const FM_RATIOS = [2, 3, 3.5, 4, 5, 2.5];
const DEFAULT_PRINT = { fm: 3.5, index: 1.4, attack: 0.006, bright: 0, shimmer: 5.5, second: 'triangle', pattern: [0, 2, 4, 6] };
const PATTERNS = [[0, 2, 4, 6], [0, 2, 3, 5], [0, 1, 3, 5], [0, 3, 5, 7]];
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const printCache = new Map();
export function speciesFingerprint(speciesId, hue) {
  if (speciesId == null) return DEFAULT_PRINT;
  const key = String(speciesId);
  let fp = printCache.get(key);
  if (fp) return fp;
  // hue only nudges the seed's low bits, so the print is stable for a species
  const h = hashStr(key + ':' + Math.round(((hue ?? 0) % 360) / 30));
  const pick = (shift, n) => (h >>> shift) % n;
  const frac = (shift) => ((h >>> shift) & 255) / 255;
  fp = {
    fm: FM_RATIOS[pick(0, FM_RATIOS.length)],
    index: 0.8 + frac(4) * 1.0,          // FM depth multiplier (glassier ↔ purer)
    attack: 0.004 + frac(12) * 0.03,     // soft ↔ plucked
    bright: 2200 + frac(20) * 4800,      // lowpass cutoff (Hz)
    shimmer: 4 + frac(8) * 3,            // speciation vibrato rate
    second: pick(16, 2) ? 'triangle' : 'sine',
    pattern: PATTERNS[pick(24, PATTERNS.length)],
  };
  if (printCache.size > 512) printCache.delete(printCache.keys().next().value);
  printCache.set(key, fp);
  return fp;
}

// Map a hue (0..360) to a pentatonic frequency, spanning `octaves` from base.
function hueToFreq(hue, base, octaves = 2) {
  const steps = PENTA.length * octaves;
  const h = (((hue ?? 180) % 360) + 360) % 360;
  const idx = Math.min(steps - 1, Math.floor((h / 360) * steps));
  const oct = Math.floor(idx / PENTA.length);
  const semi = PENTA[idx % PENTA.length] + 12 * oct;
  return base * Math.pow(2, semi / 12);
}
// Frequency of the pentatonic degree `n` steps above the one for `hue`.
function hueStep(hue, base, n) {
  const steps = PENTA.length * 2;
  const h = (((hue ?? 180) % 360) + 360) % 360;
  const idx = Math.floor((h / 360) * steps) + n;
  const oct = Math.floor(idx / PENTA.length);
  const deg = ((idx % PENTA.length) + PENTA.length) % PENTA.length;
  return base * Math.pow(2, (PENTA[deg] + 12 * oct) / 12);
}

export function createAudio() {
  let ctx = null;
  let startPromise = null;
  let enabled = true;
  let volume = 0.7;

  // graph nodes
  let master, comp, dry, reverb, reverbIn, ambientBus;
  let droneFilter, droneLfo, noiseGain, noiseFilter;
  const droneVoices = [];

  // state
  let active = 0;
  const recent = []; // timestamps of recent voices (ctx time)
  const lastByType = Object.create(null);
  let eatCounter = 0;
  let lastUpdate = -1;
  let listener = null; // { x, y, zoom, width, height } — camera centre + viewport (CSS px)
  let selected = null; // { id, hue, diet, speciesId, x, y }
  let nextPing = Infinity;
  let lastWorld = null;

  // ---------------------------------------------------------------- helpers
  function makeImpulse(seconds, decay) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // gently lowpassed noise, so the tail is dark like water
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);
        const pre = i < rate * 0.02 ? i / (rate * 0.02) : 1; // soft onset
        d[i] = lp * pre * Math.pow(1 - t, decay);
      }
    }
    return buf;
  }

  function makeNoiseBuffer(seconds) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(1, len, rate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // brown noise
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    return buf;
  }

  function makePanner(pan) {
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      return p;
    }
    return ctx.createGain();
  }

  // Route a voice output (pre-pan) to dry + reverb, returns the input node.
  // `sp` (optional spatial info from spatialFor) is either a number (legacy pan) or
  // { pan, gain, cutoff, wet }: off-screen voices are quieter, darker and wetter.
  let curSpatial = null; // set by playEvent for the voice being built
  function voiceOut(pan, wet) {
    const sp = curSpatial;
    const g = ctx.createGain();
    const p = makePanner(sp ? sp.pan : pan);
    const send = ctx.createGain();
    send.gain.value = wet * (sp ? sp.wet : 1);
    const nodes = [g, p, send];
    let head = g;
    if (sp) {
      g.gain.value = sp.gain;
      if (sp.cutoff) {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = sp.cutoff;
        lp.Q.value = 0.5;
        g.connect(lp);
        head = lp;
        nodes.push(lp);
      }
    }
    head.connect(p);
    p.connect(dry);
    p.connect(send);
    send.connect(reverbIn);
    return { input: g, nodes };
  }

  // Camera-relative placement of a world point. null = no listener (legacy world-x pan).
  function spatialFor(x, y, world) {
    if (!listener || x == null || y == null) return null;
    const ww = (world && world.width) || 3200;
    const halfW = Math.max(1, listener.width / 2 / listener.zoom);
    const halfH = Math.max(1, listener.height / 2 / listener.zoom);
    const sx = (x - listener.x) / halfW; // -1..1 across the screen
    const sy = (y - listener.y) / halfH;
    const off = Math.max(0, Math.max(Math.abs(sx), Math.abs(sy)) - 1); // 0 on screen, screens away beyond
    const zoomedIn = ww / (2 * halfW); // 1 ≈ whole world visible, >1 zoomed in
    const presence = clamp(0.88 + 0.1 * Math.log2(Math.max(zoomedIn, 0.25)), 0.75, 1.15);
    return {
      pan: clamp(sx, -1, 1) * 0.8,
      gain: clamp(presence / (1 + off * 1.5), 0.12, 1.15),
      cutoff: off > 0 ? clamp(7000 / (1 + off * 4), 380, 7000) : 0,
      wet: 1 + Math.min(off, 1.5) * 0.25,
      off,
    };
  }

  // Track a voice's lifetime for the concurrency cap and disconnect afterwards.
  function track(sources, nodes, endTime) {
    active++;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      active = Math.max(0, active - 1);
      for (const n of nodes) { try { n.disconnect(); } catch (_) {} }
    };
    for (const s of sources) {
      s.start(ctx.currentTime);
      s.stop(endTime);
    }
    sources[0].onended = finish;
    // safety net in case onended never fires
    const tm = setTimeout(finish, (endTime - ctx.currentTime + 0.5) * 1000);
    if (tm && typeof tm.unref === 'function') tm.unref(); // (Node tests) don't hold the process open
  }

  function env(param, t, peak, attack, release, floor = 0.0001) {
    param.setValueAtTime(floor, t);
    param.linearRampToValueAtTime(peak, t + attack);
    param.exponentialRampToValueAtTime(floor, t + attack + release);
  }

  // ---------------------------------------------------------------- graph
  function build() {
    master = ctx.createGain();
    master.gain.value = 0;
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.01;
    comp.release.value = 0.4;
    master.connect(comp);
    comp.connect(ctx.destination);

    dry = ctx.createGain();
    dry.gain.value = 0.9;
    dry.connect(master);

    reverbIn = ctx.createGain();
    reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(5.5, 3.2);
    const reverbOut = ctx.createGain();
    reverbOut.gain.value = 0.85;
    reverbIn.connect(reverb);
    reverb.connect(reverbOut);
    reverbOut.connect(master);

    buildAmbient();
  }

  function buildAmbient() {
    const t = ctx.currentTime;
    ambientBus = ctx.createGain();
    ambientBus.gain.value = 0;
    ambientBus.gain.setTargetAtTime(1, t, 3); // slow bloom-in
    ambientBus.connect(dry);
    const ambSend = ctx.createGain();
    ambSend.gain.value = 0.6;
    ambientBus.connect(ambSend);
    ambSend.connect(reverbIn);

    droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 320;
    droneFilter.Q.value = 0.7;
    droneFilter.connect(ambientBus);

    // slow filter sweep
    droneLfo = ctx.createOscillator();
    droneLfo.frequency.value = 0.045;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 110;
    droneLfo.connect(lfoDepth);
    lfoDepth.connect(droneFilter.frequency);
    droneLfo.start(t);

    // harmonic voices: [ratio to root, gain, waveform]; index 3 is the "third"
    // which glides between major (5/4) and minor (6/5) with predator ratio.
    const defs = [
      [1, 0.10, 'sawtooth'],
      [1.5, 0.07, 'sawtooth'],
      [2, 0.05, 'triangle'],
      [2 * 1.25, 0.035, 'triangle'],
      [2 * 1.125 * 2, 0.025, 'sine'], // E4-ish (ninth, high)
      [3, 0.03, 'triangle'],
      [4, 0.02, 'sine'],
      [0.5, 0.06, 'sine'],
    ];
    defs.forEach(([ratio, gain, type], i) => {
      const vg = ctx.createGain();
      vg.gain.value = 0;
      vg.connect(droneFilter);
      const oscs = [];
      for (const cents of [-7, 6]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = ROOT * ratio;
        o.detune.value = cents + (Math.random() * 4 - 2);
        // very slow per-oscillator drift for evolving beating
        const drift = ctx.createOscillator();
        drift.frequency.value = 0.02 + Math.random() * 0.05;
        const dg = ctx.createGain();
        dg.gain.value = 3 + Math.random() * 3;
        drift.connect(dg);
        dg.connect(o.detune);
        drift.start(t);
        o.connect(vg);
        o.start(t);
        oscs.push(o);
      }
      droneVoices.push({ gainNode: vg, oscs, ratio, gain, on: i < 3 });
      if (i < 3) vg.gain.setTargetAtTime(gain, t, 2);
    });

    // underwater rumble: looping brown noise through a lowpass + slow LFO
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(6);
    noise.loop = true;
    noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.value = 180;
    noiseFilter.Q.value = 1.5;
    noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.12;
    const nLfo = ctx.createOscillator();
    nLfo.frequency.value = 0.07;
    const nLfoG = ctx.createGain();
    nLfoG.gain.value = 60;
    nLfo.connect(nLfoG);
    nLfoG.connect(noiseFilter.frequency);
    const nAmpLfo = ctx.createOscillator();
    nAmpLfo.frequency.value = 0.031;
    const nAmpG = ctx.createGain();
    nAmpG.gain.value = 0.04;
    nAmpLfo.connect(nAmpG);
    nAmpG.connect(noiseGain.gain);
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(ambientBus);
    noise.start(t);
    nLfo.start(t);
    nAmpLfo.start(t);
  }

  function applyMaster(time = 0.3) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const target = enabled ? volume * 0.8 : 0;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(target, t + time);
  }

  // ---------------------------------------------------------------- voices
  function playBirth(f, pan, fp = DEFAULT_PRINT) {
    const t = ctx.currentTime;
    const out = voiceOut(pan, 0.45);
    const car = ctx.createOscillator();
    car.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f * fp.fm; // per-species FM ratio (3.5 = glassy default)
    const modG = ctx.createGain();
    modG.gain.setValueAtTime(f * fp.index, t);
    modG.gain.exponentialRampToValueAtTime(1, t + 0.35);
    mod.connect(modG);
    modG.connect(car.frequency);
    const amp = ctx.createGain();
    env(amp.gain, t, 0.07, fp.attack, 1.3);
    car.connect(amp);
    const nodes = [car, mod, modG, amp, ...out.nodes];
    if (fp.bright) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = fp.bright;
      amp.connect(lp);
      lp.connect(out.input);
      nodes.push(lp);
    } else {
      amp.connect(out.input);
    }
    track([car, mod], nodes, t + 1.4);
  }

  function playKill(f, pan) {
    const t = ctx.currentTime;
    const out = voiceOut(pan, 0.25);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(140, t + 0.35);
    lp.connect(out.input);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f * 1.5, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.08);
    const amp = ctx.createGain();
    env(amp.gain, t, 0.16, 0.004, 0.45);
    o.connect(amp);
    amp.connect(lp);
    // soft noise "thump"
    const n = ctx.createBufferSource();
    n.buffer = makeNoiseBufferShort();
    const nG = ctx.createGain();
    env(nG.gain, t, 0.08, 0.002, 0.12);
    n.connect(nG);
    nG.connect(lp);
    track([o, n], [o, amp, n, nG, lp, ...out.nodes], t + 0.55);
  }

  let shortNoise = null;
  function makeNoiseBufferShort() {
    if (!shortNoise) {
      const len = Math.floor(ctx.sampleRate * 0.3);
      shortNoise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = shortNoise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return shortNoise;
  }

  function playSpeciation(hue, pan, fp = DEFAULT_PRINT) {
    const t = ctx.currentTime;
    const out = voiceOut(pan, 0.75);
    const base = ROOT * 4; // D4
    const notes = fp.pattern.map((n) => hueStep(hue, base, n));
    const srcs = [];
    const nodes = [...out.nodes];
    const shimmer = ctx.createOscillator();
    shimmer.frequency.value = fp.shimmer;
    const shG = ctx.createGain();
    shG.gain.value = 4; // cents
    shimmer.connect(shG);
    srcs.push(shimmer);
    nodes.push(shimmer, shG);
    notes.forEach((f, i) => {
      const st = t + i * 0.11;
      for (const [type, det, lvl] of [['sine', -4, 0.035], [fp.second, 5, 0.018]]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f;
        o.detune.value = det;
        shG.connect(o.detune);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.setValueAtTime(0.0001, st);
        g.gain.linearRampToValueAtTime(lvl, st + 0.35);
        g.gain.exponentialRampToValueAtTime(0.0001, st + 3.2);
        o.connect(g);
        g.connect(out.input);
        srcs.push(o);
        nodes.push(o, g);
      }
    });
    track(srcs, nodes, t + 0.11 * notes.length + 3.3);
  }

  function playExtinction(hue, pan) {
    const t = ctx.currentTime;
    const out = voiceOut(pan, 0.7);
    const f = hueToFreq(hue, ROOT * 2, 1); // D3 octave
    const fDown = f * Math.pow(2, -5 / 12); // sink a fourth
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1200, t);
    lp.frequency.exponentialRampToValueAtTime(300, t + 4);
    lp.connect(out.input);
    const srcs = [];
    const nodes = [lp, ...out.nodes];
    for (const [type, det, lvl] of [['sine', 0, 0.09], ['triangle', 7, 0.035]]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = det;
      o.frequency.setValueAtTime(f, t);
      o.frequency.setValueAtTime(f, t + 0.8);
      o.frequency.exponentialRampToValueAtTime(fDown, t + 3.5);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(lvl, t + 0.6);
      g.gain.setTargetAtTime(lvl * 0.6, t + 0.6, 1.2);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 4.6);
      o.connect(g);
      g.connect(lp);
      srcs.push(o);
      nodes.push(o, g);
    }
    track(srcs, nodes, t + 4.7);
  }

  function playBloom(hue, pan) {
    const t = ctx.currentTime;
    const out = voiceOut(pan, 0.8);
    const f = hueToFreq(hue, ROOT * 4, 2);
    const n = ctx.createBufferSource();
    n.buffer = makeNoiseBufferShort();
    n.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(f, t);
    bp.frequency.linearRampToValueAtTime(f * 1.5, t + 2.5);
    const nG = ctx.createGain();
    nG.gain.setValueAtTime(0.0001, t);
    nG.gain.linearRampToValueAtTime(0.09, t + 1.1);
    nG.gain.exponentialRampToValueAtTime(0.0001, t + 3);
    n.connect(bp);
    bp.connect(nG);
    nG.connect(out.input);
    const o = ctx.createOscillator();
    o.frequency.value = f / 2;
    const oG = ctx.createGain();
    oG.gain.setValueAtTime(0.0001, t);
    oG.gain.linearRampToValueAtTime(0.025, t + 1.2);
    oG.gain.exponentialRampToValueAtTime(0.0001, t + 3);
    o.connect(oG);
    oG.connect(out.input);
    track([n, o], [n, bp, nG, o, oG, ...out.nodes], t + 3.1);
  }

  function playEat(f, pan) {
    const t = ctx.currentTime;
    const out = voiceOut(pan, 0.2);
    const o = ctx.createOscillator();
    o.frequency.value = f;
    const g = ctx.createGain();
    env(g.gain, t, 0.012, 0.002, 0.07);
    o.connect(g);
    g.connect(out.input);
    track([o], [o, g, ...out.nodes], t + 0.1);
  }

  // A slow, bell-ish chime marking a change of season: sine partials with a soft attack,
  // drenched in reverb, an octave band no other voice uses (D4–D5 sine bells).
  function playSeason(name) {
    const t = ctx.currentTime;
    const steps = SEASON_CUES[name] || SEASON_CUES.Return;
    const base = ROOT * 4 * (name === 'Scarcity' ? 0.5 : 1);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = name === 'Scarcity' ? 900 : name === 'Bloom' ? 2600 : 1700;
    const out = voiceOut(0, 0.95);
    lp.connect(out.input);
    const srcs = [];
    const nodes = [lp, ...out.nodes];
    steps.forEach((semi, i) => {
      const st = t + i * 0.42;
      const f = base * Math.pow(2, semi / 12);
      for (const [mult, lvl] of [[1, 0.05], [2.01, 0.012], [3.0, 0.006]]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * mult;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.setValueAtTime(0.0001, st);
        g.gain.linearRampToValueAtTime(lvl, st + 0.25);
        g.gain.exponentialRampToValueAtTime(0.0001, st + 4.2);
        o.connect(g);
        g.connect(lp);
        srcs.push(o);
        nodes.push(o, g);
      }
    });
    track(srcs, nodes, t + 0.42 * steps.length + 4.3);
  }

  function playEvent(ev, world) {
    const w = (world && world.width) || 3200;
    const pan = clamp(((ev.x ?? w / 2) / w) * 2 - 1, -1, 1) * 0.8;
    // season is a global cue: never spatialised
    curSpatial = ev.type === 'season' ? null : spatialFor(ev.x, ev.y, world);
    try {
      switch (ev.type) {
        case 'birth': return playBirth(hueToFreq(ev.hue, ROOT * 8, 2), pan, speciesFingerprint(ev.speciesId, ev.hue)); // D5..
        case 'kill': return playKill(hueToFreq(ev.hue, ROOT, 1), pan); // D2 octave
        case 'speciation': return playSpeciation(ev.hue, pan, speciesFingerprint(ev.speciesId, ev.hue));
        case 'extinction': return playExtinction(ev.hue, pan);
        case 'bloom': return playBloom(ev.hue, pan);
        case 'season': return playSeason(ev.name);
        case 'eat': return playEat(hueToFreq(ev.hue, ROOT * 16, 1), pan);
      }
    } finally {
      curSpatial = null;
    }
  }

  // Soft sonar ping: a sine with a short downward pitch glide, then two filtered echo taps.
  // `level` 1 = the selection ping; the periodic follow-up pings are much quieter.
  function playPing(c, level, world) {
    const t = ctx.currentTime;
    const pred = (c.diet ?? 0) > 0.5;
    const f = hueToFreq(c.hue, ROOT * (pred ? 4 : 8), 2); // predators an octave lower (and darker)
    const w = (world && world.width) || 3200;
    curSpatial = spatialFor(c.x, c.y, world);
    const pan = clamp(((c.x ?? w / 2) / w) * 2 - 1, -1, 1) * 0.6;
    let out;
    try { out = voiceOut(pan, pred ? 0.5 : 0.6); } finally { curSpatial = null; }
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f * Math.pow(2, 2 / 12), t); // glide down a whole tone onto the note
    o.frequency.exponentialRampToValueAtTime(f, t + 0.18);
    const amp = ctx.createGain();
    env(amp.gain, t, 0.06 * level, 0.008, pred ? 0.9 : 0.75);
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = pred ? 1100 : 2600;
    o.connect(amp);
    amp.connect(tone);
    tone.connect(out.input);
    const nodes = [o, amp, tone, ...out.nodes];
    if (ctx.createDelay) {
      // echo taps: progressively darker and quieter, like a return from the deep
      const echoLp = ctx.createBiquadFilter();
      echoLp.type = 'lowpass';
      echoLp.frequency.value = pred ? 600 : 1300;
      tone.connect(echoLp);
      nodes.push(echoLp);
      for (const [dt, g] of [[0.32, 0.32], [0.64, 0.14]]) {
        const d = ctx.createDelay(1);
        d.delayTime.value = dt;
        const dg = ctx.createGain();
        dg.gain.value = g;
        echoLp.connect(d);
        d.connect(dg);
        dg.connect(out.input);
        nodes.push(d, dg);
      }
    }
    track([o], nodes, t + 1.8);
  }

  function findCreature(world, id) {
    const cs = (world && world.creatures) || [];
    for (let i = 0; i < cs.length; i++) if (cs[i].id === id) return cs[i];
    return null;
  }

  // 0..1: how much prey/predator activity is close to the selected creature.
  function proximity(c, world) {
    const cs = (world && world.creatures) || [];
    const pred = (c.diet ?? 0) > 0.5;
    let best = Infinity;
    for (let i = 0; i < cs.length; i++) {
      const o = cs[i];
      if (o === c || o.speciesId === c.speciesId) continue;
      const oPred = (o.diet ?? 0) > 0.5;
      if (pred === oPred) continue; // predators care about prey, prey about predators
      const dx = o.x - c.x, dy = o.y - c.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) best = d2;
    }
    return best === Infinity ? 0 : clamp(1 - Math.sqrt(best) / PING_SENSE, 0, 1);
  }

  function updatePing(world, now) {
    if (!selected) return;
    if (nextPing === Infinity) nextPing = now + PING_PERIOD; // selected before start()
    if (now < nextPing) return;
    // loosely synced: next ping on the period grid, with a tiny drift so it never feels mechanical
    nextPing = now + PING_PERIOD + (Math.random() - 0.5) * 0.3;
    const c = findCreature(world, selected.id);
    if (!c) { selected = null; nextPing = Infinity; return; } // it died: let the sonar fall silent
    if (!enabled || ctx.state !== 'running' || !allow('ping', now)) return;
    lastByType.ping = now;
    recent.push(now);
    try { playPing(c, 0.22 + 0.13 * proximity(c, world), world); } catch (_) {}
  }

  function onScreenScore(ev) {
    const sp = spatialFor(ev.x, ev.y, null);
    return sp ? sp.off : 0;
  }

  function allow(type, now) {
    if (active >= MAX_CONCURRENT) return false;
    const gap = Math.max(TYPE_GAP, TYPE_MIN_GAP[type] || 0);
    if (lastByType[type] != null && now - lastByType[type] < gap) return false;
    while (recent.length && now - recent[0] > 1) recent.shift();
    const budget = MAX_PER_SECOND - recent.length;
    if (IMPORTANT.has(type)) {
      // meaningful events may borrow a little headroom
      if (budget <= -2) return false;
    } else if (type === 'eat') {
      if (budget < 3) return false; // only when it's quiet
    } else if (budget <= 0) {
      return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- API
  const api = {
    get enabled() { return enabled; },
    get started() { return !!ctx; },

    start() {
      if (startPromise) {
        if (ctx && ctx.state === 'suspended') return ctx.resume().catch(() => {});
        return startPromise;
      }
      startPromise = (async () => {
        const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
        if (!AC) return;
        ctx = new AC();
        build();
        if (ctx.state === 'suspended') {
          try { await ctx.resume(); } catch (_) {}
        }
        applyMaster(1.5);
      })();
      return startPromise;
    },

    setEnabled(on) {
      enabled = !!on;
      if (ctx && enabled && ctx.state === 'suspended') ctx.resume().catch(() => {});
      applyMaster(0.3);
    },

    setVolume(v) {
      volume = clamp(Number(v) || 0, 0, 1);
      applyMaster(0.1);
    },

    handleEvents(events, world) {
      if (!ctx || !enabled || !events || !events.length || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      // pick one candidate per type (most meaningful types first)
      const byType = Object.create(null);
      for (const ev of events) {
        if (!ev || !ev.type) continue;
        if (ev.type === 'eat') {
          if (++eatCounter % EAT_SAMPLE !== 0) continue;
        }
        const cur = byType[ev.type];
        if (!cur) byType[ev.type] = ev;
        else if (listener) {
          // with a camera, prefer what the player can see (closest to on-screen wins)
          const a = onScreenScore(ev), b = onScreenScore(cur);
          if (a < b || (a === b && Math.random() < 0.3)) byType[ev.type] = ev;
        } else if (Math.random() < 0.3) byType[ev.type] = ev;
      }
      for (const type of PRIORITY) {
        const ev = byType[type];
        if (!ev || !allow(type, now)) continue;
        lastByType[type] = now;
        recent.push(now);
        try { playEvent(ev, world); } catch (_) { /* never break the sim */ }
      }
    },

    // Select a creature (or null to clear). Plays a soft sonar ping immediately (user-initiated,
    // so it bypasses the per-second budget but not the concurrency cap), then very quiet
    // follow-up pings every ~3.5 s from update() while the creature stays selected and alive.
    select(c, world) {
      if (!c || c.id == null) { selected = null; nextPing = Infinity; return; }
      const same = selected && selected.id === c.id;
      selected = { id: c.id };
      if (!ctx) return;
      const now = ctx.currentTime;
      nextPing = now + PING_PERIOD;
      if (same || !enabled || ctx.state !== 'running' || active >= MAX_CONCURRENT) return;
      lastByType.ping = now;
      try { playPing(c, 1, world || lastWorld); } catch (_) {}
    },

    // Camera-aware spatialisation. x, y: camera centre (world units); zoom: px per world unit;
    // width, height: viewport size in CSS px. Pass null to go back to world-x panning.
    setListener(l) {
      if (!l) { listener = null; return; }
      const zoom = Number(l.zoom), width = Number(l.width), height = Number(l.height);
      const x = Number(l.x), y = Number(l.y);
      if (!(zoom > 0) || !(width > 0) || !(height > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return;
      if (!listener) listener = { x, y, zoom, width, height };
      else { listener.x = x; listener.y = y; listener.zoom = zoom; listener.width = width; listener.height = height; }
    },

    get stats() { return { active, selectedId: selected ? selected.id : null, listener: !!listener }; },

    update(world) {
      if (!ctx || !world) return;
      lastWorld = world;
      const now = ctx.currentTime;
      if (now - lastUpdate < 0.25) return;
      lastUpdate = now;
      updatePing(world, now);

      const creatures = world.creatures || [];
      const pop = creatures.length;
      let preds = 0;
      for (let i = 0; i < pop; i++) if (creatures[i].diet > 0.5) preds++;
      const predRatio = pop ? preds / pop : 0;
      let species = 0;
      if (world.species && typeof world.species.forEach === 'function') {
        world.species.forEach((s) => { if (s && s.extinctTick == null && (s.count == null || s.count > 0)) species++; });
      }

      const density = clamp(pop / 160, 0, 1);
      // season mood: +1 at the height of the Bloom, -1 in the depth of Scarcity, 0 when seasons are off
      const s = world.season;
      const mood = s && s.enabled !== false && typeof s.plankton === 'number' ? clamp((s.plankton - 1) / 0.55, -1, 1) : 0;
      const lean = Math.max(0, -mood);
      const dark = clamp((predRatio - 0.15) / 0.35 + lean * 0.35, 0, 1); // 0 = bright, 1 = darkest
      const T = 2.5; // smoothing time-constant (s)

      // brightness: population opens the filter, predators close it a bit
      // (Bloom opens it further and warms it; Scarcity closes it down)
      const cutoff = (220 + density * 650 * (1 - 0.45 * dark)) * (1 + 0.28 * mood);
      droneFilter.frequency.setTargetAtTime(cutoff, now, T);
      droneFilter.Q.setTargetAtTime(0.7 + density * 2.5, now, T);
      noiseGain.gain.setTargetAtTime((0.07 + density * 0.1) * (1 + 0.25 * lean), now, T);
      noiseFilter.frequency.setTargetAtTime(140 + density * 160, now, T);

      // third glides from major to minor with predator ratio
      const third = droneVoices[3];
      const ratio = 2 * (1.25 + (1.2 - 1.25) * dark);
      for (const o of third.oscs) o.frequency.setTargetAtTime(ROOT * ratio, now, 4);

      // number of harmonic voices follows species diversity
      // (+1..2 harmonics in the Bloom, thinned out in Scarcity)
      const voices = clamp(2 + Math.round(species * 0.75 + mood * 1.5), 2, droneVoices.length);
      droneVoices.forEach((v, i) => {
        const on = pop > 0 ? i < voices : i < 2;
        const level = on ? v.gain * (0.6 + 0.4 * density) * (1 + 0.15 * mood) : 0;
        v.gainNode.gain.setTargetAtTime(level, now, 3);
      });
      // an empty ocean fades almost to silence, leaving only rumble
      ambientBus.gain.setTargetAtTime(pop > 0 ? 1 : 0.4, now, 4);
    },
  };
  return api;
}
