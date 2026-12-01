// Lumen Deep — save/load (browser). Files are gzip-compressed JSON (.lumen) when
// CompressionStream is available, else plain .json. Autosave goes to localStorage.
//
//   saveToFile(world)                -> Promise<string filename>
//   loadFromFile()                   -> Promise<world|null>   (null = user cancelled)
//   loadWorldFromBytes(bytes|Blob)   -> Promise<world>        (for drag-and-drop etc.)
//   autosave(world)                  -> Promise<boolean>      (false = skipped/failed)
//   loadAutosave()                   -> Promise<world|null>
//   clearAutosave(), autosaveInfo()  -> {tick, seed, savedAt}|null
import { serializeWorld, deserializeWorld, bytesToBase64, base64ToBytes } from '../sim/serialize.js';

export const AUTOSAVE_KEY = 'lumen-deep:autosave';
export const AUTOSAVE_INFO_KEY = 'lumen-deep:autosave-info';
const AUTOSAVE_MAX_CHARS = 4 * 1024 * 1024;

const hasGzip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function pipeBytes(bytes, stream) {
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(out);
}
const gzip = (bytes) => pipeBytes(bytes, new CompressionStream('gzip'));
const gunzip = (bytes) => pipeBytes(bytes, new DecompressionStream('gzip'));
const isGzip = (b) => b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;

function friendly(msg, cause) {
  const e = new Error(msg);
  if (cause) e.cause = cause;
  return e;
}

// ---------------------------------------------------------------- files
export async function saveToFile(world) {
  const json = JSON.stringify(serializeWorld(world));
  let blob, ext;
  if (hasGzip()) {
    try {
      blob = new Blob([await gzip(new TextEncoder().encode(json))], { type: 'application/octet-stream' });
      ext = 'lumen';
    } catch { /* fall through to plain JSON */ }
  }
  if (!blob) { blob = new Blob([json], { type: 'application/json' }); ext = 'json'; }
  const name = `lumen-deep-seed${world.seed}-t${world.tick}.${ext}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

export async function loadWorldFromBytes(input) {
  let bytes;
  try {
    bytes = input instanceof Uint8Array ? input : new Uint8Array(await (input.arrayBuffer ? input.arrayBuffer() : input));
  } catch (err) { throw friendly('Could not read that file.', err); }
  if (isGzip(bytes)) {
    if (!hasGzip()) throw friendly('This browser cannot open compressed .lumen saves.');
    try { bytes = await gunzip(bytes); } catch (err) { throw friendly('That save file is damaged (could not decompress).', err); }
  }
  let obj;
  try { obj = JSON.parse(new TextDecoder().decode(bytes)); } catch (err) {
    throw friendly("That doesn't look like a Lumen Deep save file.", err);
  }
  try { return deserializeWorld(obj); } catch (err) {
    throw friendly(err && err.message ? err.message : 'That save file could not be loaded.', err);
  }
}

export function loadFromFile() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.lumen,.json';
    input.style.display = 'none';
    let settled = false;
    const done = (fn, v) => { if (settled) return; settled = true; input.remove(); window.removeEventListener('focus', onFocus); fn(v); };
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return done(resolve, null);
      loadWorldFromBytes(file).then((w) => done(resolve, w), (e) => done(reject, e));
    });
    input.addEventListener('cancel', () => done(resolve, null));
    // Fallback cancel detection for browsers without the 'cancel' event.
    const onFocus = () => setTimeout(() => { if (!settled && !(input.files && input.files.length)) done(resolve, null); }, 1000);
    window.addEventListener('focus', onFocus);
    document.body.appendChild(input);
    input.click();
  });
}

// ---------------------------------------------------------------- autosave
// Synchronous variant for pagehide/visibilitychange, when async work may never finish.
export function autosaveSync(world) {
  try {
    const data = 'json:' + JSON.stringify(serializeWorld(world));
    if (data.length > AUTOSAVE_MAX_CHARS) return false;
    localStorage.setItem(AUTOSAVE_KEY, data);
    localStorage.setItem(AUTOSAVE_INFO_KEY, JSON.stringify({ tick: world.tick, seed: world.seed, savedAt: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

export async function autosave(world) {
  try {
    const json = JSON.stringify(serializeWorld(world));
    let data = 'json:' + json;
    if (hasGzip()) {
      try { data = 'gz64:' + bytesToBase64(await gzip(new TextEncoder().encode(json))); } catch { /* keep plain */ }
    }
    if (data.length > AUTOSAVE_MAX_CHARS) return false;
    localStorage.setItem(AUTOSAVE_KEY, data);
    localStorage.setItem(AUTOSAVE_INFO_KEY, JSON.stringify({ tick: world.tick, seed: world.seed, savedAt: Date.now() }));
    return true;
  } catch {
    return false; // quota exceeded, storage blocked, private mode...
  }
}

export async function loadAutosave() {
  let data;
  try { data = localStorage.getItem(AUTOSAVE_KEY); } catch { return null; }
  if (!data) return null;
  try {
    let json;
    if (data.startsWith('gz64:')) {
      if (!hasGzip()) return null;
      json = new TextDecoder().decode(await gunzip(base64ToBytes(data.slice(5))));
    } else if (data.startsWith('json:')) json = data.slice(5);
    else json = data;
    return deserializeWorld(JSON.parse(json));
  } catch {
    return null; // corrupt or incompatible autosave
  }
}

export function clearAutosave() {
  try { localStorage.removeItem(AUTOSAVE_KEY); localStorage.removeItem(AUTOSAVE_INFO_KEY); } catch { /* ignore */ }
}

export function autosaveInfo() {
  try {
    if (!localStorage.getItem(AUTOSAVE_KEY)) return null;
    const info = JSON.parse(localStorage.getItem(AUTOSAVE_INFO_KEY) || 'null');
    if (!info || typeof info !== 'object') return null;
    return { tick: info.tick, seed: info.seed, savedAt: info.savedAt };
  } catch {
    return null;
  }
}
