// Small, fast, seedable PRNG (mulberry32) plus helpers.
export function createRng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    // approx standard normal (Irwin–Hall, cheap and deterministic)
    gauss: () => next() + next() + next() + next() + next() + next() - 3,
    get state() { return s; },
    set state(v) { s = v >>> 0; },
  };
  return rng;
}
