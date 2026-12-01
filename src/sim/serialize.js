// Lumen Deep — world (de)serialization. Pure JS, no DOM; runs in browser and Node.
//
//   serializeWorld(world) -> plain JSON-safe object  {format:'lumen-deep', version:1, ...}
//   deserializeWorld(obj) -> world that step() continues bit-for-bit identically
//
// Genomes are stored once in a table and referenced by index (creatures and species
// founders often share the same genome object). Brain weights (Float32Array) are
// stored as base64 of their raw bytes so they survive exactly.
//
// Unknown/extra fields (creature, food, species, world) are copied generically with a
// small tagged encoding for values JSON can't represent (Map, Set, typed arrays,
// NaN/±Infinity, -0), so fields added to the sim later still round-trip.
import { createRng } from './rng.js';
import { N_IN, N_HID, N_OUT } from './genome.js';

export const FORMAT = 'lumen-deep';
export const VERSION = 1;

// World keys handled explicitly (everything else goes through the generic encoder).
const SPECIAL_WORLD_KEYS = new Set(['creatures', 'food', 'species', '_rng', '_grid', '_scratch']);

// ---------------------------------------------------------------- base64 (portable, no Buffer/btoa needed)
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INV = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

export function bytesToBase64(bytes) {
  let out = '';
  const n = bytes.length;
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(v >> 18) & 63] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
  }
  if (i < n) {
    const v = (bytes[i] << 16) | ((i + 1 < n ? bytes[i + 1] : 0) << 8);
    out += B64[(v >> 18) & 63] + B64[(v >> 12) & 63] + (i + 1 < n ? B64[(v >> 6) & 63] : '=') + '=';
  }
  return out;
}

export function base64ToBytes(str) {
  if (typeof str !== 'string') throw new Error('Expected base64 string');
  const s = str.replace(/[\s=]+/g, '');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const v = c < 128 ? B64_INV[c] : -1;
    if (v < 0) throw new Error('Invalid base64 data');
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
  }
  return o === out.length ? out : out.slice(0, o);
}

// ---------------------------------------------------------------- generic tagged value encoding
const TYPED = { Float32Array, Float64Array, Int8Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, Uint8ClampedArray };

function enc(v) {
  if (v === null || v === undefined) return v ?? null;
  const t = typeof v;
  if (t === 'number') {
    if (Number.isFinite(v)) return Object.is(v, -0) ? { $num: '-0' } : v;
    return { $num: String(v) }; // 'NaN' | 'Infinity' | '-Infinity'
  }
  if (t === 'string' || t === 'boolean') return v;
  if (t === 'function' || t === 'symbol' || t === 'bigint') return undefined;
  if (Array.isArray(v)) return v.map((x) => { const e = enc(x); return e === undefined ? null : e; });
  if (ArrayBuffer.isView(v)) {
    const name = v.constructor && v.constructor.name;
    if (!TYPED[name]) return undefined;
    return { $typed: name, b64: bytesToBase64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
  }
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [enc(k), enc(x) ?? null]) };
  if (v instanceof Set) return { $set: [...v].map((x) => enc(x) ?? null) };
  const o = {};
  for (const k of Object.keys(v)) {
    const e = enc(v[k]);
    if (e !== undefined) o[k.startsWith('$') ? '$' + k : k] = e; // escape keys that collide with tags
  }
  return o;
}

function dec(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(dec);
  if (typeof v.$num === 'string') return v.$num === '-0' ? -0 : Number(v.$num);
  if (typeof v.$typed === 'string') {
    const C = TYPED[v.$typed];
    if (!C) throw new Error(`Unknown typed array ${v.$typed}`);
    const bytes = base64ToBytes(v.b64);
    return new C(bytes.buffer, bytes.byteOffset, bytes.byteLength / C.BYTES_PER_ELEMENT);
  }
  if (Array.isArray(v.$map)) return new Map(v.$map.map(([k, x]) => [dec(k), dec(x)]));
  if (Array.isArray(v.$set)) return new Set(v.$set.map(dec));
  const o = {};
  for (const k of Object.keys(v)) o[k.startsWith('$$') ? k.slice(1) : k] = dec(v[k]);
  return o;
}

// ---------------------------------------------------------------- genomes
function encGenome(g) {
  const w = g.w instanceof Float32Array ? g.w : Float32Array.from(g.w);
  const out = { traits: enc(g.traits), w: bytesToBase64(new Uint8Array(w.buffer, w.byteOffset, w.byteLength)) };
  for (const k of Object.keys(g)) if (k !== 'traits' && k !== 'w') { const e = enc(g[k]); if (e !== undefined) out[k] = e; }
  return out;
}

function decGenome(o) {
  if (!o || typeof o !== 'object' || typeof o.w !== 'string' || !o.traits) throw new Error('Corrupt genome');
  const bytes = base64ToBytes(o.w);
  if (bytes.length % 4) throw new Error('Corrupt genome weights');
  const w = new Float32Array(bytes.length / 4);
  new Uint8Array(w.buffer).set(bytes);
  const g = { traits: dec(o.traits), w };
  for (const k of Object.keys(o)) if (k !== 'traits' && k !== 'w') g[k] = dec(o[k]);
  return g;
}

// Copies an entity's own fields, replacing `genome`/`founder` with a genome-table index.
function encEntity(e, genomeKey, genomeIndex) {
  const o = {};
  for (const k of Object.keys(e)) {
    if (k === genomeKey) { o[k] = e[k] ? genomeIndex(e[k]) : null; continue; }
    const v = enc(e[k]);
    if (v !== undefined) o[k.startsWith('$') ? '$' + k : k] = v;
  }
  return o;
}

function decEntity(o, genomeKey, genomes) {
  if (!o || typeof o !== 'object') throw new Error('Corrupt entity');
  const e = {};
  for (const k of Object.keys(o)) {
    if (k === genomeKey) {
      const i = o[k];
      if (i === null) { e[k] = null; continue; }
      if (!Number.isInteger(i) || !genomes[i]) throw new Error('Corrupt genome reference');
      e[k] = genomes[i];
      continue;
    }
    e[k.startsWith('$$') ? k.slice(1) : k] = dec(o[k]);
  }
  return e;
}

// ---------------------------------------------------------------- public API
export function serializeWorld(world) {
  if (!world || !Array.isArray(world.creatures)) throw new Error('serializeWorld: not a world');
  const genomes = [];
  const index = new Map();
  const genomeIndex = (g) => {
    let i = index.get(g);
    if (i === undefined) { i = genomes.length; index.set(g, i); genomes.push(encGenome(g)); }
    return i;
  };

  const extra = {};
  for (const k of Object.keys(world)) {
    if (SPECIAL_WORLD_KEYS.has(k)) continue;
    const v = enc(world[k]);
    if (v !== undefined) extra[k] = v;
  }

  const creatures = world.creatures.map((c) => encEntity(c, 'genome', genomeIndex));
  const species = [...world.species].map(([id, sp]) => [id, encEntity(sp, 'founder', genomeIndex)]);
  const food = world.food.map((f) => encEntity(f, null, genomeIndex));

  return {
    format: FORMAT,
    version: VERSION,
    savedAt: new Date().toISOString(),
    seed: world.seed,
    tick: world.tick,
    rngState: world._rng ? world._rng.state >>> 0 : null,
    world: extra,        // seed, width, height, tick, events, history, totals, params, _nextId, _currents, _nextBloom, ...
    genomes,
    creatures,
    species,
    food,
  };
}

export function deserializeWorld(obj) {
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch { throw new Error('Not a Lumen Deep save (invalid JSON)'); }
  }
  if (!obj || typeof obj !== 'object' || obj.format !== FORMAT) throw new Error('Not a Lumen Deep save file');
  if (!Number.isInteger(obj.version) || obj.version < 1) throw new Error('Lumen Deep save has an invalid version');
  if (obj.version > VERSION) throw new Error(`This save is from a newer version of Lumen Deep (v${obj.version}); please update`);
  if (!obj.world || typeof obj.world !== 'object' || !Array.isArray(obj.genomes) || !Array.isArray(obj.creatures)
    || !Array.isArray(obj.species) || !Array.isArray(obj.food)) {
    throw new Error('Lumen Deep save is incomplete or corrupt');
  }

  const genomes = obj.genomes.map(decGenome);
  const world = {};
  for (const k of Object.keys(obj.world)) world[k] = dec(obj.world[k]);
  if (!Number.isFinite(world.width) || !Number.isFinite(world.height) || !Number.isInteger(world.tick)) {
    throw new Error('Lumen Deep save is missing world dimensions');
  }

  world.creatures = obj.creatures.map((c) => decEntity(c, 'genome', genomes));
  world.food = obj.food.map((f) => decEntity(f, null, genomes));
  world.species = new Map(obj.species.map(([id, sp]) => [id, decEntity(sp, 'founder', genomes)]));

  // Defaults for anything an older/foreign save might lack.
  world.events ??= [];
  world.history ??= [];
  world.totals ??= { births: 0, deaths: 0, speciesEver: world.species.size };
  world._currents ??= [];

  const rng = createRng(world.seed >>> 0);
  if (obj.rngState !== null && obj.rngState !== undefined) rng.state = obj.rngState;
  world._rng = rng;
  world._grid = null;
  world._scratch = { inp: new Float32Array(N_IN), out: new Float32Array(N_OUT), hid: new Float32Array(N_HID) };
  return world;
}
