// Small DOM helpers for the UI layer. Writes are cached so per-frame calls are cheap.

export function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) n.append(c);
  return n;
}

/** textContent, written only when it changed. */
export function setText(node, v) {
  v = String(v);
  if (node._txt !== v) { node._txt = v; node.textContent = v; }
}

export function setClass(node, cls, on) {
  on = !!on;
  if (node.classList.contains(cls) !== on) node.classList.toggle(cls, on);
}

export function setStyle(node, prop, v) {
  const cache = node._sty || (node._sty = {});
  if (cache[prop] !== v) { cache[prop] = v; node.style.setProperty(prop, v); }
}

export function setAttr(node, name, v) {
  const cache = node._att || (node._att = {});
  if (cache[name] !== v) {
    cache[name] = v;
    if (v == null || v === false) node.removeAttribute(name);
    else node.setAttribute(name, v === true ? '' : v);
  }
}

const PATHS = {
  play: '<path d="M8.5 5.8v12.4a.6.6 0 0 0 .9.5l9.6-6.2a.6.6 0 0 0 0-1L9.4 5.3a.6.6 0 0 0-.9.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="7" y="5.5" width="3.4" height="13" rx="1.1" fill="currentColor" stroke="none"/><rect x="13.6" y="5.5" width="3.4" height="13" rx="1.1" fill="currentColor" stroke="none"/>',
  inspect: '<circle cx="11" cy="11" r="6"/><path d="M19.5 19.5l-4.2-4.2"/>',
  feed: '<g fill="currentColor" stroke="none"><circle cx="8" cy="8.5" r="1.7"/><circle cx="15.5" cy="6.8" r="1.3"/><circle cx="12" cy="13" r="2"/><circle cx="17.6" cy="14.6" r="1.3"/><circle cx="6.8" cy="16.4" r="1.3"/><circle cx="12.6" cy="19" r="1"/></g>',
  soundOn: '<path d="M4.5 9.6h3.2L12 5.8v12.4l-4.3-3.8H4.5z"/><path d="M15.6 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/>',
  soundOff: '<path d="M4.5 9.6h3.2L12 5.8v12.4l-4.3-3.8H4.5z"/><path d="M16 9.8l4.4 4.4M20.4 9.8L16 14.2"/>',
  reset: '<path d="M5 12a7 7 0 1 0 2.1-5"/><path d="M5 4.6V8.4h3.8"/>',
  dice: '<rect x="4.5" y="4.5" width="15" height="15" rx="3.6"/><g fill="currentColor" stroke="none"><circle cx="9" cy="9" r="1.2"/><circle cx="15" cy="15" r="1.2"/><circle cx="15" cy="9" r="1.2"/><circle cx="9" cy="15" r="1.2"/><circle cx="12" cy="12" r="1.2"/></g>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
  follow: '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7.5" opacity=".5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  grazer: '<path d="M5.5 18.5C5.5 11 10 6.2 18.5 5.5 18 13.6 13.4 18.5 5.5 18.5z"/><path d="M5.5 18.5l6.5-6.5"/>',
  predator: '<path d="M4.5 7h15l-3 3.2-1.6 7.3-2.9-5-2.9 5-1.6-7.3z"/>',
  chart: '<path d="M4 19.5h16"/><path d="M4 16l4.5-5 3.5 3 4-6 4 4"/>',
  species: '<circle cx="8" cy="9" r="3"/><circle cx="16.5" cy="8" r="2.2"/><circle cx="14" cy="16" r="3.4"/>',
  eye: '<path d="M2.8 12s3.3-6 9.2-6 9.2 6 9.2 6-3.3 6-9.2 6-9.2-6-9.2-6z"/><circle cx="12" cy="12" r="2.6"/>',
  dagger: '<path d="M12 3v18M7.5 8h9"/>',
  spark: '<path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9z"/>',
  split: '<path d="M12 20v-6M12 14l-5-5M12 14l5-5M7 9V5M17 9V5"/>',
  bloom: '<g fill="currentColor" stroke="none"><circle cx="12" cy="12" r="2.2"/><circle cx="7" cy="8" r="1.4"/><circle cx="17" cy="8.5" r="1.2"/><circle cx="16" cy="16.5" r="1.5"/><circle cx="7.6" cy="16" r="1.1"/></g>',
  wave: '<path d="M3 12c2.2-3 4.2-3 6 0s3.8 3 6 0 4-3 6 0"/>',
  tree: '<circle cx="12" cy="5" r="2"/><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="18.5" r="2"/><circle cx="12" cy="18.5" r="2"/><path d="M12 7v9.5M12 11.5H6v5M12 11.5h6v5"/>',
  sliders: '<path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
  book: '<path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H19v14H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 8h6M9 11h4"/>',
  guide: '<path d="M3.5 6l5-2 7 2 5-2v14l-5 2-7-2-5 2z"/><path d="M8.5 4v14M15.5 6v14"/>',
  bolt: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  film: '<rect x="3.5" y="6" width="12.5" height="12" rx="2"/><path d="M16 10.5l4.5-2.5v8L16 13.5"/>',
  save: '<path d="M12 4v10M7.5 9.5L12 14l4.5-4.5"/><path d="M5 16v2.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V16"/>',
  load: '<path d="M12 14V4M7.5 8.5L12 4l4.5 4.5"/><path d="M5 16v2.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V16"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5v3.8h3.8"/><path d="M12 8v4.2l2.8 1.8"/>',
  flask: '<path d="M9.5 3.5h5M10.5 3.5v5.2L5.4 17.6A2 2 0 0 0 7.1 20.5h9.8a2 2 0 0 0 1.7-2.9l-5.1-8.9V3.5"/><path d="M7.6 14.5h8.8"/>',
  lens: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/><path d="M7.8 10.5a2.7 2.7 0 0 1 2.7-2.7"/>',
  camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.4-2h6.2l1.4 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.8" r="3.3"/>',
  trophy: '<path d="M8 4.5h8v4.5a4 4 0 0 1-8 0z"/><path d="M8 6.5H5.5a2.5 2.5 0 0 0 2.6 3.4M16 6.5h2.5a2.5 2.5 0 0 1-2.6 3.4"/><path d="M12 13v3.5M8.5 19.5h7M9.5 19.5l.6-3h3.8l.6 3"/>',
  season: '<circle cx="12" cy="12" r="7.5"/><path d="M12 4.5v7.5l5 3"/><path d="M12 4.5a7.5 7.5 0 0 1 7.5 7.5" stroke-width="2.6" opacity=".55"/>',
  vent: '<path d="M7.5 20.5l2.2-6h4.6l2.2 6"/><path d="M10.4 11c-1.6-2 1.4-3.2-.2-5.6M13.8 11c-1.6-2 1.4-3.2-.2-5.6"/>',
  reef: '<path d="M3.5 19.5c.8-4.2 3-6.6 5.6-6.9 1-2.6 3-4 5.2-3.6 2.8.5 4.7 3.6 6.2 10.5z"/>',
  keyboard: '<rect x="3" y="6.5" width="18" height="11" rx="2.2"/><path d="M7 10h.01M10.3 10h.01M13.6 10h.01M17 10h.01M8 14h8"/>',
};

export function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
}

export function iconEl(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = icon(name, cls);
  return t.content.firstChild;
}

/** Seconds -> "m:ss" or "h:mm:ss". */
export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function fmtNum(n, digits = 0) {
  if (n == null || !isFinite(n)) return '—';
  if (Math.abs(n) >= 10000) return (n / 1000).toFixed(1) + 'k';
  return digits ? n.toFixed(digits) : String(Math.round(n));
}

/** Turn user text into a 32-bit unsigned seed (numbers pass through). */
export function toSeed(text) {
  const s = String(text ?? '').trim();
  if (/^\d+$/.test(s)) return Number(s) >>> 0;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function randomSeed() {
  return (Math.random() * 1e9) | 0;
}

export const speciesColor = (hue, a = 1) => `hsla(${hue}, 70%, 60%, ${a})`;
