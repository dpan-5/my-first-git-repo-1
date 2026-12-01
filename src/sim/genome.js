// Genome = heritable traits + neural-net brain weights.
//
// Brain: inputs -> hidden(tanh) -> outputs, plus a direct linear "instinct" path
// (inputs -> outputs). Initial genomes get a sensible instinct (turn toward food
// for grazers, toward prey for predators) so the first generation survives long
// enough for selection to take over.

export const IN = {
  FOOD_X: 0, FOOD_Y: 1, FOOD_NEAR: 2,       // nearest edible food, heading-relative unit dir * nearness
  OTH_X: 3, OTH_Y: 4, OTH_NEAR: 5,           // nearest other creature
  OTH_SIZE: 6, OTH_DIET: 7, OTH_KIN: 8,       // relative size (-1..1), its diet, same species
  ENERGY: 9, WALL: 10, MEMORY: 11, BIAS: 12, CLOCK: 13,
};
export const N_IN = 14;
export const N_HID = 8;
export const OUT = { TURN: 0, THRUST: 1, MEMORY: 2 };
export const N_OUT = 3;

const W1 = N_IN * N_HID;
const W2 = N_HID * N_OUT;
const WD = N_IN * N_OUT;
export const N_WEIGHTS = W1 + W2 + WD + N_HID + N_OUT; // + biases

// Trait bounds [min, max]; mutation step is a fraction of range.
export const TRAITS = {
  size: [0.4, 1.6],     // -> radius
  speed: [0.4, 1.6],
  sense: [0.5, 1.8],
  diet: [0, 1],
  glow: [0.2, 1],
  fertility: [0.55, 0.95], // fraction of maxEnergy needed to reproduce
  hue: [0, 360],         // wraps
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function randomGenome(rng, diet = rng.next() < 0.75 ? rng.range(0, 0.25) : rng.range(0.75, 1)) {
  const traits = {
    size: rng.range(0.7, 1.2) + diet * 0.2,
    speed: rng.range(0.7, 1.2),
    sense: rng.range(0.8, 1.3),
    diet,
    glow: rng.range(0.4, 1),
    fertility: rng.range(0.65, 0.85),
    hue: diet > 0.5 ? rng.range(-40, 30) : rng.range(140, 260),
  };
  traits.hue = ((traits.hue % 360) + 360) % 360;
  const w = new Float32Array(N_WEIGHTS);
  for (let i = 0; i < N_WEIGHTS; i++) w[i] = rng.gauss() * 0.35;
  // Instincts on the direct path.
  const d = (i, o) => W1 + W2 + i * N_OUT + o;
  const graze = 1 - diet;
  w[d(IN.FOOD_Y, OUT.TURN)] = 2.5 * graze + rng.gauss() * 0.3;
  w[d(IN.FOOD_NEAR, OUT.THRUST)] = 0.8 * graze;
  w[d(IN.OTH_Y, OUT.TURN)] = (diet > 0.5 ? 2.5 : -1.2) + rng.gauss() * 0.3; // chase vs flee
  w[d(IN.OTH_NEAR, OUT.THRUST)] = diet > 0.5 ? 1.2 : 0.6;
  w[d(IN.WALL, OUT.TURN)] = 1.5;
  w[d(IN.BIAS, OUT.THRUST)] = 0.6;
  return { traits, w };
}

export function mutate(rng, g, rate = 1) {
  const t = { ...g.traits };
  for (const k of Object.keys(TRAITS)) {
    if (!rng.chance(0.35 * rate)) continue;
    const [a, b] = TRAITS[k];
    const step = (b - a) * 0.06 * rng.gauss();
    if (k === 'hue') t.hue = (((t.hue + step * 1.5) % 360) + 360) % 360;
    else t[k] = clamp(t[k] + step, a, b);
  }
  // Hue drifts with diet a little so lineages stay visually coherent-ish.
  const w = Float32Array.from(g.w);
  const n = Math.max(1, Math.round(N_WEIGHTS * 0.06 * rate));
  for (let i = 0; i < n; i++) {
    const j = Math.floor(rng.next() * N_WEIGHTS);
    w[j] = clamp(w[j] + rng.gauss() * 0.3, -4, 4);
  }
  if (rng.chance(0.02 * rate)) { // rare big jump
    const j = Math.floor(rng.next() * N_WEIGHTS);
    w[j] = rng.gauss() * 1.5;
  }
  return { traits: t, w };
}

// Genetic distance used for speciation. Traits dominate; brains contribute a bit.
export function distance(a, b) {
  let d = 0;
  for (const k of Object.keys(TRAITS)) {
    const [lo, hi] = TRAITS[k];
    let diff = a.traits[k] - b.traits[k];
    if (k === 'hue') {
      diff = Math.abs(diff) % 360; if (diff > 180) diff = 360 - diff;
      d += (diff / 180) ** 2 * 0.5;
    } else {
      const n = diff / (hi - lo);
      d += n * n * (k === 'diet' ? 3 : 1);
    }
  }
  let wd = 0;
  for (let i = 0; i < N_WEIGHTS; i++) { const x = a.w[i] - b.w[i]; wd += x * x; }
  d += (wd / N_WEIGHTS) * 0.4;
  return Math.sqrt(d);
}

// Forward pass. `inp` Float32Array(N_IN), `out` Float32Array(N_OUT), `hid` scratch Float32Array(N_HID).
export function think(w, inp, out, hid) {
  const bH = W1 + W2 + WD;
  const bO = bH + N_HID;
  for (let h = 0; h < N_HID; h++) {
    let s = w[bH + h];
    for (let i = 0; i < N_IN; i++) s += inp[i] * w[i * N_HID + h];
    hid[h] = Math.tanh(s);
  }
  for (let o = 0; o < N_OUT; o++) {
    let s = w[bO + o];
    for (let h = 0; h < N_HID; h++) s += hid[h] * w[W1 + h * N_OUT + o];
    for (let i = 0; i < N_IN; i++) s += inp[i] * w[W1 + W2 + i * N_OUT + o];
    out[o] = Math.tanh(s);
  }
  return out;
}
