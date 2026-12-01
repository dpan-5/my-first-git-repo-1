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
//
// Performance notes (hot path: once per creature per tick):
// - Loops are unrolled into local accumulators (N_HID = 8, N_OUT = 3). Every sum is still
//   accumulated in exactly the reference order (bias, then inputs 0..N_IN-1 / hidden 0..N_HID-1),
//   so results are bit-identical to the straightforward nested-loop version.
// - Zero inputs are skipped: adding x*w = ±0 to a sum is the identity (sums can never be -0
//   here because weights are finite and never -0), and sensors that see nothing are 0.
// - Hidden activations are rounded through Float32 (Math.fround) exactly as storing them in the
//   Float32Array `hid` and reading them back did.
const fround = Math.fround, tanh = Math.tanh;
const B_H = W1 + W2 + WD, B_O = B_H + N_HID, D0 = W1 + W2;
export function think(w, inp, out, hid) {
  if (N_HID !== 8 || N_OUT !== 3) return thinkGeneric(w, inp, out, hid);
  let s0 = w[B_H], s1 = w[B_H + 1], s2 = w[B_H + 2], s3 = w[B_H + 3];
  let s4 = w[B_H + 4], s5 = w[B_H + 5], s6 = w[B_H + 6], s7 = w[B_H + 7];
  for (let i = 0, k = 0; i < N_IN; i++, k += 8) {
    const x = inp[i];
    if (x === 0) continue;
    s0 += x * w[k]; s1 += x * w[k + 1]; s2 += x * w[k + 2]; s3 += x * w[k + 3];
    s4 += x * w[k + 4]; s5 += x * w[k + 5]; s6 += x * w[k + 6]; s7 += x * w[k + 7];
  }
  const h0 = fround(tanh(s0)), h1 = fround(tanh(s1)), h2 = fround(tanh(s2)), h3 = fround(tanh(s3));
  const h4 = fround(tanh(s4)), h5 = fround(tanh(s5)), h6 = fround(tanh(s6)), h7 = fround(tanh(s7));
  hid[0] = h0; hid[1] = h1; hid[2] = h2; hid[3] = h3; hid[4] = h4; hid[5] = h5; hid[6] = h6; hid[7] = h7;
  // hidden -> out (W1 + h*3 + o)
  let o0 = w[B_O] + h0 * w[W1], o1 = w[B_O + 1] + h0 * w[W1 + 1], o2 = w[B_O + 2] + h0 * w[W1 + 2];
  o0 += h1 * w[W1 + 3]; o1 += h1 * w[W1 + 4]; o2 += h1 * w[W1 + 5];
  o0 += h2 * w[W1 + 6]; o1 += h2 * w[W1 + 7]; o2 += h2 * w[W1 + 8];
  o0 += h3 * w[W1 + 9]; o1 += h3 * w[W1 + 10]; o2 += h3 * w[W1 + 11];
  o0 += h4 * w[W1 + 12]; o1 += h4 * w[W1 + 13]; o2 += h4 * w[W1 + 14];
  o0 += h5 * w[W1 + 15]; o1 += h5 * w[W1 + 16]; o2 += h5 * w[W1 + 17];
  o0 += h6 * w[W1 + 18]; o1 += h6 * w[W1 + 19]; o2 += h6 * w[W1 + 20];
  o0 += h7 * w[W1 + 21]; o1 += h7 * w[W1 + 22]; o2 += h7 * w[W1 + 23];
  // direct path (W1 + W2 + i*3 + o)
  for (let i = 0, k = D0; i < N_IN; i++, k += 3) {
    const x = inp[i];
    if (x === 0) continue;
    o0 += x * w[k]; o1 += x * w[k + 1]; o2 += x * w[k + 2];
  }
  out[0] = tanh(o0); out[1] = tanh(o1); out[2] = tanh(o2);
  return out;
}

// Reference implementation (kept for clarity / other layer sizes).
function thinkGeneric(w, inp, out, hid) {
  for (let h = 0; h < N_HID; h++) {
    let s = w[B_H + h];
    for (let i = 0; i < N_IN; i++) s += inp[i] * w[i * N_HID + h];
    hid[h] = Math.tanh(s);
  }
  for (let o = 0; o < N_OUT; o++) {
    let s = w[B_O + o];
    for (let h = 0; h < N_HID; h++) s += hid[h] * w[W1 + h * N_OUT + o];
    for (let i = 0; i < N_IN; i++) s += inp[i] * w[W1 + W2 + i * N_OUT + o];
    out[o] = Math.tanh(s);
  }
  return out;
}
