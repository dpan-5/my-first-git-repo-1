// Lumen Deep — Genome Lab design model (pure, no DOM; runs in Node for tests).
//
// A "design" is the editable description of a creature:
//   { traits: { size, speed, sense, diet, glow, fertility, hue }, preset, seed, name }
// `seed` fixes the random brain so it stays stable while sliders move; `preset` adjusts the
// brain's direct "instinct" path the same way genome.js randomGenome() wires instincts.

import { createRng } from '../sim/rng.js';
import { randomGenome, TRAITS, IN, OUT, N_IN, N_HID, N_OUT } from '../sim/genome.js';
import { speciesName } from '../sim/names.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Direct-path weight index (layout from genome.js: W1 | W2 | direct | biases).
const D0 = N_IN * N_HID + N_HID * N_OUT;
const d = (i, o) => D0 + i * N_OUT + o;

export const PRESETS = {
  cautious: { label: 'Cautious', blurb: 'Turns tail and bolts from anything nearby.' },
  bold: { label: 'Bold', blurb: 'Closes in on whatever it meets — prey or rival.' },
  wanderer: { label: 'Wanderer', blurb: 'Roams far on a steady stroke; lazy about food.' },
};

export const NAME_MAX = 32;
export function sanitizeName(s) {
  return String(s ?? '').replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

export function procName(seed, diet) {
  return speciesName(createRng((seed ^ 0x5bd1e995) >>> 0), diet, null);
}

export function clampTraits(t) {
  const out = {};
  for (const k of Object.keys(TRAITS)) {
    const [a, b] = TRAITS[k];
    const v = Number(t?.[k]);
    out[k] = k === 'hue' ? (((Number.isFinite(v) ? v : 190) % 360) + 360) % 360 : clamp(Number.isFinite(v) ? v : (a + b) / 2, a, b);
  }
  return out;
}

export function defaultDesign(seed = 1) {
  const traits = { size: 0.8, speed: 0.95, sense: 0.95, diet: 0.06, glow: 0.6, fertility: 0.68, hue: 188 };
  return { traits, preset: 'cautious', seed, name: procName(seed, traits.diet) };
}

// Random but sensible design (mostly grazers), driven by `rng` (any {next, range}).
export function randomDesign(rng) {
  const seed = (rng.next() * 2 ** 31) | 0;
  const pred = rng.next() < 0.3;
  const diet = pred ? rng.range(0.7, 1) : rng.range(0, 0.25);
  const traits = clampTraits({
    size: rng.range(0.6, 1.25) + diet * 0.15, speed: rng.range(0.7, 1.3), sense: rng.range(0.8, 1.4),
    diet, glow: rng.range(0.35, 1), fertility: rng.range(0.62, 0.85),
    hue: pred ? rng.range(-40, 40) : rng.range(130, 300),
  });
  const keys = Object.keys(PRESETS);
  const preset = pred ? (rng.next() < 0.7 ? 'bold' : 'wanderer') : keys[(rng.next() * 3) | 0];
  return { traits, preset, seed, name: procName(seed, diet) };
}

export function applyPreset(w, preset, diet) {
  const graze = 1 - diet;
  if (preset === 'cautious') {
    w[d(IN.OTH_Y, OUT.TURN)] = -1.9;            // strong flee
    w[d(IN.OTH_NEAR, OUT.THRUST)] = 1.1;        // and bolt
  } else if (preset === 'bold') {
    w[d(IN.OTH_Y, OUT.TURN)] = 2.2;             // chase / approach
    w[d(IN.OTH_NEAR, OUT.THRUST)] = 1.2;
  } else if (preset === 'wanderer') {
    w[d(IN.FOOD_Y, OUT.TURN)] = 1.3 * graze + 0.3 * diet; // weaker food steering
    w[d(IN.FOOD_NEAR, OUT.THRUST)] = 0.3 * graze;
    w[d(IN.OTH_Y, OUT.TURN)] *= 0.5;
    w[d(IN.BIAS, OUT.THRUST)] = 1.3;            // strong cruising stroke
    w[d(IN.CLOCK, OUT.TURN)] = 0.7;             // slow meander
  }
  return w;
}

// Genome ({traits, w}) for a design; deterministic in (design.seed, diet, preset).
export function buildGenome(design) {
  const traits = clampTraits(design.traits);
  const g = randomGenome(createRng(design.seed >>> 0), traits.diet);
  g.traits = traits;
  applyPreset(g.w, design.preset, traits.diet);
  return g;
}

// Metabolic cost per second, replicating world.js step():
//   (0.9 s² + 2.2 v² thrust² s + 0.5 sense² + 0.25 glow) × params.metabolism (× vent heat)
export function metabolicCost(t, thrust, metabolism = 1) {
  return (0.9 * t.size * t.size + 2.2 * t.speed * t.speed * thrust * thrust * t.size + 0.5 * t.sense * t.sense + 0.25 * t.glow) * metabolism;
}

const tanh = Math.tanh;
// Typical cruising thrust implied by the brain's bias + nearby-creature instinct.
export function cruiseThrust(design) {
  const w = buildGenome(design).w;
  const bias = w[d(IN.BIAS, OUT.THRUST)] + w[D0 + N_IN * N_OUT + N_HID + OUT.THRUST] * 0.5;
  return (tanh(bias + 0.25 * w[d(IN.OTH_NEAR, OUT.THRUST)]) + 1) / 2;
}

// Energy budget: cost vs. a typical creature of the same size, plus a viability verdict.
export function estimateBudget(design, metabolism = 1) {
  const t = clampTraits(design.traits);
  const thrust = cruiseThrust(design);
  const cost = metabolicCost(t, thrust, metabolism);
  const ref = metabolicCost({ size: t.size, speed: 1, sense: 1.05, glow: 0.6 }, 0.75, metabolism);
  const ratio = cost / ref;
  const maxEnergy = 40 + 100 * t.size * t.size;
  const reserve = (maxEnergy * 0.8) / cost;                  // seconds from release to starvation
  const level = ratio < 0.85 ? 'lean' : ratio <= 1.2 ? 'balanced' : 'hungry';
  const pred = t.diet > 0.6, mid = t.diet >= 0.4 && t.diet <= 0.6;
  // Thresholds calibrated by releasing designs into fresh worlds (seeds 5–10, 2 sim-minutes):
  // grazers costing much over ~4.8/s almost never establish; predators tolerate more because
  // each kill is a big meal, but a huge, fast, keen-sighted hunter still burns out.
  const limit = (pred ? 8.5 : mid ? 4.2 : 4.8) * metabolism;
  const unviable = cost > limit;
  const warnings = [];
  if (unviable) warnings.push(pred ? 'A hunter this costly starves between kills.' : 'Burns energy faster than grazing can replace it.');
  else if (cost > limit * 0.8) warnings.push('Running close to empty — it will struggle in lean seasons.');
  if (mid) warnings.push('Omnivores digest neither food well.');
  if (pred && design.preset === 'cautious') warnings.push('A cautious hunter flees from its own prey.');
  if (!pred && design.preset === 'bold') warnings.push('Bold grazers chase company instead of food.');
  return { cost, ref, ratio, level, reserve, thrust, unviable, warnings };
}
