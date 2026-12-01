// Lumen Deep — Photo mode.
//
//   createPhotoMode({ renderer, canvas, getWorld, getState, setPaused, notify })
//     -> { enter(), exit(), toggle(), capture(), onExit(cb), get active }
//
// Entering pauses the sim (restoring the previous paused state on exit), pins render quality to 2,
// hides the HUD and every side panel / modal (body.ld-photo-on), suppresses the selection + hover
// rings, and shows a floating toolbar (z 1060: above tour 1050, below toasts 1100) with framing
// presets (a letterbox mask shows the crop), colour filters (previewed live as a CSS filter on the
// canvas), Caption / Grain toggles, Capture and Exit. Pan/zoom keep working: every overlay except
// the toolbar is pointer-events:none.
//
// Capture renders one frame at 2x the CSS viewport (capped at 4096 px wide) by briefly raising the
// devicePixelRatio the renderer reads, copies the crop to an offscreen canvas, applies the filter
// (ctx.filter, with a per-pixel fallback), vignette / grain / caption / watermark, and downloads
// `lumen-deep-<seed>-t<tick>.png`.
//
// Keys while active (window capture listener, no modifiers): Esc exits, Enter / P capture, every
// other single-character key except K (main binds K to toggle photo mode) is swallowed so sim
// shortcuts don't fire.
//
// Selection: while active, renderer.setSelected / setHover are wrapped so clicks don't draw rings;
// the last requested selection is re-applied on exit. onExit(cb) callbacks run after that.

import { tideOf } from '../timeline/timeline.js';

const ASPECTS = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
];

// css: live preview + ctx.filter. tint: soft-light wash. vignette: extra edge darkening (0..1).
// matrix: fallback when ctx.filter is unsupported — [sat, contrast, brightness, r, g, b multipliers].
const FILTERS = [
  { id: 'none', label: 'None', css: 'none', tint: null, vignette: 0, matrix: null },
  { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.38) brightness(1.06)', tint: null, vignette: 0.35,
    matrix: { sat: 0, contrast: 1.38, bright: 1.06, mul: [1, 1, 1] } },
  { id: 'abyss', label: 'Abyss', css: 'saturate(1.2) hue-rotate(14deg) contrast(1.12) brightness(0.88)', tint: 'rgba(20, 50, 160, 0.38)', vignette: 0.7,
    matrix: { sat: 1.2, contrast: 1.12, bright: 0.88, mul: [0.78, 0.92, 1.18] } },
  { id: 'ember', label: 'Ember', css: 'sepia(0.42) saturate(1.45) hue-rotate(-14deg) contrast(1.06) brightness(1.04)', tint: 'rgba(255, 130, 50, 0.32)', vignette: 0.3,
    matrix: { sat: 1.2, contrast: 1.06, bright: 1.04, mul: [1.22, 0.98, 0.72] } },
];

const SERIF = "'Cormorant Garamond', 'Cormorant', Georgia, 'Times New Roman', serif";
const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;1,500&display=swap';
const MAX_W = 4096;

const CSS = `
/* photo mode: hide HUD, panels, modals, cinema, tour, challenge toasts — descendants of body only */
body.ld-photo-on .hud,
body.ld-photo-on :is([class*="ld-ctl"], [class*="ld-chron"], [class*="ld-tl-"], [class*="ld-lens"],
  [class*="ld-chal-"], [class*="ld-tree-"], [class*="ld-guide-"], [class*="ld-lab-"], [class*="ld-tour-"],
  [class*="ld-cine-"]) {
  visibility: hidden !important; opacity: 0 !important; pointer-events: none !important;
}
.ld-photo-layer { position: fixed; inset: 0; pointer-events: none; z-index: 1055; }
.ld-photo-layer[hidden] { display: none; }
.ld-photo-frame { position: absolute; box-shadow: 0 0 0 200vmax rgba(1, 4, 10, 0.74); outline: 1px solid rgba(220, 245, 255, 0.28);
  transition: left .35s var(--ease, ease), top .35s var(--ease, ease), width .35s var(--ease, ease), height .35s var(--ease, ease); }
.ld-photo-frame.free { box-shadow: none; outline-color: transparent; }
.ld-photo-frame i { position: absolute; background: rgba(220, 245, 255, 0.11); }
.ld-photo-frame.free i { display: none; }
.ld-photo-frame i:nth-child(1) { left: 33.333%; top: 0; bottom: 0; width: 1px; }
.ld-photo-frame i:nth-child(2) { left: 66.666%; top: 0; bottom: 0; width: 1px; }
.ld-photo-frame i:nth-child(3) { top: 33.333%; left: 0; right: 0; height: 1px; }
.ld-photo-frame i:nth-child(4) { top: 66.666%; left: 0; right: 0; height: 1px; }
/* direct children of body (not inside .ld-photo-layer) so mix-blend-mode blends with the canvas, not an isolated group */
.ld-photo-tint, .ld-photo-vig, .ld-photo-grain { position: fixed; z-index: 1054; pointer-events: none; opacity: 0; transition: opacity .3s; }
.ld-photo-tint[hidden], .ld-photo-vig[hidden], .ld-photo-grain[hidden] { display: none; }
.ld-photo-tint { mix-blend-mode: soft-light; }
.ld-photo-vig { background: radial-gradient(ellipse at 50% 50%, transparent 48%, rgba(0, 2, 8, 0.95) 120%); }
.ld-photo-grain { mix-blend-mode: overlay; background-size: 256px 256px; }
.ld-photo-grain.on { opacity: 0.16; }
.ld-photo-cap { position: absolute; color: #eef8ff; font-family: ${SERIF}; text-shadow: 0 1px 12px rgba(0, 0, 0, 0.7);
  opacity: 0; transition: opacity .3s; line-height: 1.15; }
.ld-photo-cap.on { opacity: 1; }
.ld-photo-cap b { display: block; font-style: italic; font-weight: 500; font-size: clamp(20px, 3.2vmin, 34px); letter-spacing: .01em; }
.ld-photo-cap span { display: block; font-size: clamp(12px, 1.6vmin, 16px); letter-spacing: .14em; text-transform: uppercase; opacity: .78; margin-top: 4px; }
.ld-photo-flash { position: fixed; inset: 0; background: #fff; opacity: 0; pointer-events: none; z-index: 1065; }
.ld-photo-flash.go { animation: ld-photo-flash .55s ease-out; }
@keyframes ld-photo-flash { 0% { opacity: .85; } 100% { opacity: 0; } }

.ld-photo-bar { position: fixed; z-index: 1060; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom, 0px)); transform: translate(-50%, 0);
  display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; max-width: calc(100vw - 24px);
  background: var(--ld-panel-bg, linear-gradient(180deg, rgba(14, 32, 58, .82), rgba(5, 13, 30, .88)));
  border: var(--ld-panel-border, 1px solid rgba(130, 222, 255, .13)); border-radius: 18px;
  box-shadow: var(--ld-panel-shadow, 0 18px 50px -18px rgba(0, 0, 0, .75));
  -webkit-backdrop-filter: var(--ld-panel-blur, blur(18px) saturate(150%)); backdrop-filter: var(--ld-panel-blur, blur(18px) saturate(150%));
  font: 500 12.5px/1 var(--font, ui-sans-serif, system-ui, sans-serif); color: var(--ink, #def1fb);
  transition: opacity .3s var(--ease, ease), transform .3s var(--ease, ease); }
.ld-photo-bar[hidden] { display: none; }
.ld-photo-bar:focus { outline: none; }
/* keep app toasts clear of the toolbar */
body.ld-photo-on .toast { bottom: calc(96px + env(safe-area-inset-bottom, 0px)) !important; }
.ld-photo-bar.enter { opacity: 0; transform: translate(-50%, 14px); }
.ld-photo-bar.busy { pointer-events: none; }
.ld-photo-grp { display: flex; align-items: center; gap: 6px; }
.ld-photo-k { font-size: 10px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--ink-3, #64819a); margin-right: 2px; }
.ld-photo-seg { display: flex; padding: 2px; border-radius: 10px; background: rgba(2, 8, 20, .55); border: 1px solid var(--hair, rgba(130, 222, 255, .08)); }
.ld-photo-btn { appearance: none; border: 0; background: transparent; color: var(--ink-2, #9db8cb); font: inherit; height: 30px; padding: 0 10px;
  border-radius: 8px; cursor: pointer; white-space: nowrap; transition: background .15s, color .15s; }
.ld-photo-btn:hover { color: var(--ink, #def1fb); background: rgba(130, 222, 255, .07); }
.ld-photo-btn[aria-pressed="true"] { color: #031421; background: var(--accent, #66e8ff); }
.ld-photo-btn:focus-visible, .ld-photo-shoot:focus-visible, .ld-photo-x:focus-visible { outline: 2px solid var(--accent, #66e8ff); outline-offset: 2px; }
.ld-photo-tog { border: 1px solid var(--line, rgba(130, 222, 255, .13)); }
.ld-photo-tog[aria-pressed="true"] { color: var(--accent, #66e8ff); background: var(--accent-soft, rgba(102, 232, 255, .14)); border-color: var(--line-2, rgba(130, 222, 255, .26)); }
.ld-photo-sep { width: 1px; align-self: stretch; margin: 4px 0; background: var(--line, rgba(130, 222, 255, .13)); }
.ld-photo-shoot { appearance: none; border: 0; cursor: pointer; display: flex; align-items: center; gap: 8px; height: 42px; padding: 0 18px 0 8px;
  border-radius: 13px; font: 600 13.5px/1 var(--font, sans-serif); letter-spacing: .02em; color: #031421;
  background: linear-gradient(180deg, #8ff0ff, #45d9c4); box-shadow: 0 6px 22px -8px rgba(102, 232, 255, .7), inset 0 1px 0 rgba(255, 255, 255, .5);
  transition: transform .12s, filter .15s; }
.ld-photo-shoot:hover { filter: brightness(1.08); }
.ld-photo-shoot:active { transform: scale(.97); }
.ld-photo-shoot .dot { width: 26px; height: 26px; border-radius: 50%; border: 2px solid rgba(3, 20, 33, .75); display: grid; place-items: center; }
.ld-photo-shoot .dot::after { content: ''; width: 14px; height: 14px; border-radius: 50%; background: rgba(3, 20, 33, .8); }
.ld-photo-shoot kbd, .ld-photo-x kbd { font: 500 10px var(--mono, monospace); opacity: .6; }
.ld-photo-x { appearance: none; cursor: pointer; height: 42px; min-width: 42px; padding: 0 12px; border-radius: 13px; display: flex; align-items: center; gap: 6px;
  background: rgba(2, 8, 20, .5); color: var(--ink-2, #9db8cb); border: 1px solid var(--line, rgba(130, 222, 255, .13)); font: inherit; }
.ld-photo-x:hover { color: var(--ink, #def1fb); border-color: var(--line-2, rgba(130, 222, 255, .26)); }
.ld-photo-x span { font-size: 18px; line-height: 1; }
.ld-photo-hint { position: fixed; z-index: 1060; top: calc(16px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%);
  font: 600 10.5px/1 var(--font, sans-serif); letter-spacing: .2em; text-transform: uppercase; color: rgba(222, 241, 251, .62);
  padding: 8px 14px; border-radius: 999px; background: rgba(2, 8, 20, .45); border: 1px solid var(--hair, rgba(130, 222, 255, .08));
  pointer-events: none; white-space: nowrap; transition: opacity .6s; }
.ld-photo-hint[hidden] { display: none; }
.ld-photo-hint.fade { opacity: 0; }

@media (max-width: 1099px) {
  .ld-photo-bar { flex-wrap: wrap; justify-content: center; padding: 10px; row-gap: 8px; width: max-content; }
  .ld-photo-sep { display: none; }
  body.ld-photo-on .toast { bottom: calc(150px + env(safe-area-inset-bottom, 0px)) !important; }
}
@media (max-width: 699px) {
  .ld-photo-bar { width: calc(100vw - 20px); bottom: calc(10px + env(safe-area-inset-bottom, 0px)); gap: 8px; border-radius: 16px; }
  .ld-photo-grp { width: 100%; justify-content: space-between; }
  .ld-photo-grp.tog { width: auto; }
  .ld-photo-seg { flex: 1; }
  .ld-photo-btn { flex: 1; padding: 0 6px; height: 34px; }
  .ld-photo-tog { flex: 0 0 auto; padding: 0 12px; }
  .ld-photo-k { width: 44px; }
  .ld-photo-grp.act { width: auto; flex: 1; justify-content: flex-end; }
  .ld-photo-shoot { flex: 1; justify-content: center; }
  .ld-photo-shoot kbd, .ld-photo-x kbd { display: none; }
  body.ld-photo-on .toast { bottom: calc(196px + env(safe-area-inset-bottom, 0px)) !important; }
}
@media (prefers-reduced-motion: reduce) {
  .ld-photo-frame, .ld-photo-bar, .ld-photo-tint, .ld-photo-vig, .ld-photo-grain, .ld-photo-cap, .ld-photo-hint { transition: none; }
  .ld-photo-flash { background: #000; }
  .ld-photo-flash.go { animation-duration: .3s; }
  @keyframes ld-photo-flash { 0% { opacity: .35; } 100% { opacity: 0; } }
}
`;

function h(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else n.setAttribute(k, v);
  }
  for (const c of kids) n.append(c);
  return n;
}

let noiseTile = null;
function getNoiseTile() {
  if (noiseTile) return noiseTile;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const img = g.createImageData(256, 256);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 128 + (Math.random() + Math.random() - 1) * 90;   // soft triangular noise around mid-grey
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  noiseTile = c;
  return c;
}

let ctxFilterOk = null;
function supportsCtxFilter() {
  if (ctxFilterOk != null) return ctxFilterOk;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 2;
    const g = c.getContext('2d');
    if (!('filter' in g)) return (ctxFilterOk = false);
    g.fillStyle = '#f00';
    g.filter = 'grayscale(1)';
    g.fillRect(0, 0, 2, 2);
    const p = g.getImageData(0, 0, 1, 1).data;
    ctxFilterOk = Math.abs(p[0] - p[1]) < 8;   // red became grey => the filter really ran
  } catch { ctxFilterOk = false; }
  return ctxFilterOk;
}

function applyMatrix(g, w, h, m) {
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  const { sat, contrast, bright, mul } = m;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], gg = d[i + 1], b = d[i + 2];
    const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    r = l + (r - l) * sat; gg = l + (gg - l) * sat; b = l + (b - l) * sat;
    r = ((r * bright - 128) * contrast + 128) * mul[0];
    gg = ((gg * bright - 128) * contrast + 128) * mul[1];
    b = ((b * bright - 128) * contrast + 128) * mul[2];
    d[i] = r; d[i + 1] = gg; d[i + 2] = b;   // Uint8ClampedArray clamps
  }
  g.putImageData(img, 0, 0);
}

export function createPhotoMode({ renderer, canvas, getWorld, getState = () => ({}), setPaused = () => {}, notify = () => {} } = {}) {
  if (!document.getElementById('ld-photo-style')) {
    document.head.append(h('style', { id: 'ld-photo-style', text: CSS }));
  }
  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- DOM ----------
  const frame = h('div', { class: 'ld-photo-frame free' }, [h('i'), h('i'), h('i'), h('i')]);
  const tint = h('div', { class: 'ld-photo-tint' });
  const vig = h('div', { class: 'ld-photo-vig' });
  const grain = h('div', { class: 'ld-photo-grain' });
  const capName = h('b');
  const capMeta = h('span');
  const cap = h('div', { class: 'ld-photo-cap', 'aria-hidden': 'true' }, [capName, capMeta]);
  const layer = h('div', { class: 'ld-photo-layer', hidden: '' }, [frame, cap]);
  const fx = [tint, vig, grain];
  for (const n of fx) n.hidden = true;
  const flash = h('div', { class: 'ld-photo-flash' });
  const hint = h('div', { class: 'ld-photo-hint', hidden: '' , text: 'Photo mode · drag to frame · scroll to zoom' });

  const segBtns = (items, onPick, label) => {
    const seg = h('div', { class: 'ld-photo-seg', role: 'group', 'aria-label': label });
    const btns = items.map((it) => {
      const b = h('button', { class: 'ld-photo-btn', type: 'button', 'aria-pressed': 'false', text: it.label, 'data-id': it.id });
      b.addEventListener('click', (e) => { onPick(it.id); if (e.detail > 0) b.blur(); });
      seg.append(b);
      return b;
    });
    return { seg, btns };
  };
  const aspectSeg = segBtns(ASPECTS, (id) => setAspect(id), 'Framing');
  const filterSeg = segBtns(FILTERS, (id) => setFilter(id), 'Filter');
  const capBtn = h('button', { class: 'ld-photo-btn ld-photo-tog', type: 'button', 'aria-pressed': 'false', text: 'Caption' });
  const grainBtn = h('button', { class: 'ld-photo-btn ld-photo-tog', type: 'button', 'aria-pressed': 'false', text: 'Grain' });
  const shootBtn = h('button', { class: 'ld-photo-shoot', type: 'button', 'aria-label': 'Capture photo (Enter)',
    html: '<span class="dot" aria-hidden="true"></span><span class="lbl">Capture</span><kbd>↵</kbd>' });
  const exitBtn = h('button', { class: 'ld-photo-x', type: 'button', 'aria-label': 'Exit photo mode (Esc)', title: 'Exit photo mode · Esc',
    html: '<span aria-hidden="true">×</span><kbd>Esc</kbd>' });
  capBtn.addEventListener('click', (e) => { opts.caption = !opts.caption; sync(); if (e.detail > 0) capBtn.blur(); });
  grainBtn.addEventListener('click', (e) => { opts.grain = !opts.grain; sync(); if (e.detail > 0) grainBtn.blur(); });
  shootBtn.addEventListener('click', () => capture());
  exitBtn.addEventListener('click', () => exit());

  const bar = h('div', { class: 'ld-photo-bar', role: 'toolbar', 'aria-label': 'Photo mode', tabindex: '-1', hidden: '' }, [
    h('div', { class: 'ld-photo-grp' }, [h('span', { class: 'ld-photo-k', text: 'Frame' }), aspectSeg.seg]),
    h('div', { class: 'ld-photo-sep' }),
    h('div', { class: 'ld-photo-grp' }, [h('span', { class: 'ld-photo-k', text: 'Look' }), filterSeg.seg]),
    h('div', { class: 'ld-photo-sep' }),
    h('div', { class: 'ld-photo-grp tog' }, [capBtn, grainBtn]),
    h('div', { class: 'ld-photo-sep' }),
    h('div', { class: 'ld-photo-grp act' }, [shootBtn, exitBtn]),
  ]);
  document.body.append(tint, vig, grain, layer, bar, flash, hint);

  // ---------- state ----------
  const opts = { aspect: 'free', filter: 'none', caption: true, grain: false };
  let active = false, busy = false;
  let prevPaused = false, prevFilter = '';
  let wantSelected = null;
  let origSetSelected = null, origSetHover = null;
  let capTimer = 0, hintTimer = 0;
  let lastFocus = null;
  const exitCbs = [];

  function viewSize() {
    return { w: canvas.clientWidth || window.innerWidth, h: canvas.clientHeight || window.innerHeight };
  }
  function cropRect(W, H) {
    const a = ASPECTS.find((x) => x.id === opts.aspect);
    if (!a || !a.ratio) return { x: 0, y: 0, w: W, h: H };
    let w = W, hh = W / a.ratio;
    if (hh > H) { hh = H; w = H * a.ratio; }
    return { x: (W - w) / 2, y: (H - hh) / 2, w, h: hh };
  }
  const filterDef = () => FILTERS.find((f) => f.id === opts.filter) || FILTERS[0];

  function sync() {
    for (const b of aspectSeg.btns) b.setAttribute('aria-pressed', String(b.dataset.id === opts.aspect));
    for (const b of filterSeg.btns) b.setAttribute('aria-pressed', String(b.dataset.id === opts.filter));
    capBtn.setAttribute('aria-pressed', String(opts.caption));
    grainBtn.setAttribute('aria-pressed', String(opts.grain));
    const f = filterDef();
    if (active) canvas.style.filter = f.css === 'none' ? prevFilter : f.css;
    tint.style.background = f.tint || 'transparent';
    tint.style.opacity = f.tint ? '1' : '0';
    vig.style.opacity = String(f.vignette);
    grain.classList.toggle('on', opts.grain);
    if (opts.grain && !grain.style.backgroundImage) grain.style.backgroundImage = `url(${getNoiseTile().toDataURL()})`;
    cap.classList.toggle('on', opts.caption);
    layout();
    updateCaption();
  }

  function layout() {
    const { w, h: H } = viewSize();
    const r = cropRect(w, H);
    frame.classList.toggle('free', opts.aspect === 'free');
    Object.assign(frame.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    // vignette/tint/grain cover the crop only, like the exported image
    for (const n of [tint, vig, grain]) Object.assign(n.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', right: 'auto', bottom: 'auto' });
    // caption sits bottom-left inside the crop, clear of the toolbar when the crop reaches the bottom
    const barH = bar.hidden ? 0 : bar.getBoundingClientRect().height + 24;
    const pad = Math.max(18, Math.min(r.w, r.h) * 0.045);
    const bottomGap = Math.max(pad, (r.y + r.h > H - barH) ? (r.y + r.h) - (H - barH) + 10 : pad);
    Object.assign(cap.style, { left: (r.x + pad) + 'px', bottom: (H - (r.y + r.h) + bottomGap) + 'px' });
  }

  function captionInfo(r) {
    const world = getWorld && getWorld();
    if (!world) return { name: '', meta: '' };
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    let best = null, bd = Infinity;
    for (const c of world.creatures || []) {
      const p = renderer.worldToScreen(c.x, c.y);
      if (p.x < r.x || p.y < r.y || p.x > r.x + r.w || p.y > r.y + r.h) continue;
      const d = (p.x - cx) ** 2 + (p.y - cy) ** 2;
      if (d < bd) { bd = d; best = c; }
    }
    const sp = best && world.species && world.species.get(best.speciesId);
    return {
      name: sp ? sp.name : 'The open abyss',
      meta: `Tide ${tideOf(world.tick || 0)} · seed ${world.seed}`,
    };
  }
  function updateCaption() {
    if (!active || !opts.caption) return;
    const { w, h: H } = viewSize();
    const info = captionInfo(cropRect(w, H));
    if (capName.textContent !== info.name) capName.textContent = info.name;
    if (capMeta.textContent !== info.meta) capMeta.textContent = info.meta;
  }

  // ---------- enter / exit ----------
  function ensureFont() {
    if (document.getElementById('ld-photo-font')) return;
    document.head.append(h('link', { id: 'ld-photo-font', rel: 'stylesheet', href: FONT_HREF }));
  }

  function enter() {
    if (active) return;
    active = true;
    ensureFont();
    const st = getState() || {};
    prevPaused = !!st.paused;
    setPaused(true);
    renderer.setQuality(2);
    prevFilter = canvas.style.filter || '';
    // suppress selection/hover rings; remember what the app asks for meanwhile
    wantSelected = st.selectedId ?? null;
    origSetSelected = renderer.setSelected;
    origSetHover = renderer.setHover;
    origSetSelected.call(renderer, null);
    origSetHover.call(renderer, null);
    renderer.setSelected = (id) => { wantSelected = id ?? null; };
    renderer.setHover = () => {};
    lastFocus = document.activeElement;
    document.body.classList.add('ld-photo-on');
    layer.hidden = false;
    for (const n of fx) n.hidden = false;
    bar.hidden = false;
    hint.hidden = false;
    hint.classList.remove('fade');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => hint.classList.add('fade'), 2600);
    if (!reduced()) {
      bar.classList.add('enter');
      requestAnimationFrame(() => requestAnimationFrame(() => bar.classList.remove('enter')));
    }
    sync();
    capTimer = setInterval(updateCaption, 350);
    window.addEventListener('resize', layout);
    try { bar.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  function exit() {
    if (!active) return;
    active = false;
    clearInterval(capTimer);
    clearTimeout(hintTimer);
    window.removeEventListener('resize', layout);
    document.body.classList.remove('ld-photo-on');
    layer.hidden = true;
    for (const n of fx) n.hidden = true;
    bar.hidden = true;
    hint.hidden = true;
    canvas.style.filter = prevFilter;
    renderer.setQuality(null);
    renderer.setSelected = origSetSelected;
    renderer.setHover = origSetHover;
    origSetSelected.call(renderer, wantSelected);
    setPaused(prevPaused);
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) { try { lastFocus.focus({ preventScroll: true }); } catch { /* ignore */ } }
    else if (bar.contains(document.activeElement)) document.activeElement.blur();
    for (const cb of exitCbs) { try { cb(); } catch (err) { console.error(err); } }
  }

  // ---------- capture ----------
  // Re-render one frame with a raised devicePixelRatio (the renderer reads it in resize(), called from
  // render()), copy the backing store, then restore and re-render at the normal size.
  function grabHiRes(scale) {
    const world = getWorld && getWorld();
    const live = window.devicePixelRatio || 1;
    if (!world || scale <= Math.min(live, 2) + 0.01) return null;
    const desc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    let snap = null;
    try {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => scale });
      renderer.render(world, 0);
      snap = document.createElement('canvas');
      snap.width = canvas.width; snap.height = canvas.height;
      snap.getContext('2d').drawImage(canvas, 0, 0);
    } catch { snap = null; }
    finally {
      if (desc) Object.defineProperty(window, 'devicePixelRatio', desc);
      else delete window.devicePixelRatio;
      try { renderer.render(world, 0); } catch { /* next frame redraws */ }
    }
    return snap;
  }

  async function loadSerif(px) {
    if (!document.fonts || !document.fonts.load) return;
    try {
      await Promise.race([
        Promise.all([document.fonts.load(`italic 500 ${px}px 'Cormorant Garamond'`), document.fonts.load(`500 ${px}px 'Cormorant Garamond'`)]),
        new Promise((r) => setTimeout(r, 1200)),
      ]);
    } catch { /* fall back to Georgia */ }
  }

  function spaced(g, text, x, y, spacing, align = 'left') {
    // letter-spaced text (ctx.letterSpacing where supported, manual otherwise)
    if ('letterSpacing' in g) {
      g.letterSpacing = spacing + 'px';
      g.textAlign = align;
      g.fillText(text, x, y);
      g.letterSpacing = '0px';
      return;
    }
    const chars = [...text];
    const width = chars.reduce((s, ch) => s + g.measureText(ch).width + spacing, -spacing);
    let cx = align === 'right' ? x - width : x;
    g.textAlign = 'left';
    for (const ch of chars) { g.fillText(ch, cx, y); cx += g.measureText(ch).width + spacing; }
  }

  async function capture() {
    if (!active || busy) return null;
    busy = true;
    bar.classList.add('busy');
    try {
      const world = getWorld && getWorld();
      const { w: vw, h: vh } = viewSize();
      const scale = Math.min(2, MAX_W / vw);
      const r = cropRect(vw, vh);
      const info = captionInfo(r);   // before re-render, in CSS px of the live view
      await loadSerif(40);
      const src = grabHiRes(scale) || canvas;
      const k = src.width / vw;   // backing px per CSS px
      const sx = Math.round(r.x * k), sy = Math.round(r.y * k);
      const ow = Math.max(1, Math.min(src.width - sx, Math.round(r.w * k)));
      const oh = Math.max(1, Math.min(src.height - sy, Math.round(r.h * k)));

      const out = document.createElement('canvas');
      out.width = ow; out.height = oh;
      const g = out.getContext('2d');
      const f = filterDef();
      if (f.css !== 'none' && supportsCtxFilter()) {
        g.filter = f.css;
        g.drawImage(src, sx, sy, ow, oh, 0, 0, ow, oh);
        g.filter = 'none';
      } else {
        g.drawImage(src, sx, sy, ow, oh, 0, 0, ow, oh);
        if (f.matrix) applyMatrix(g, ow, oh, f.matrix);
      }
      if (f.tint) {
        g.globalCompositeOperation = 'soft-light';
        g.fillStyle = f.tint;
        g.fillRect(0, 0, ow, oh);
        g.globalCompositeOperation = 'source-over';
      }
      if (f.vignette > 0) {
        const rad = Math.hypot(ow, oh) / 2;
        const vg = g.createRadialGradient(ow / 2, oh / 2, rad * 0.42, ow / 2, oh / 2, rad * 1.18);
        vg.addColorStop(0, 'rgba(0,2,8,0)');
        vg.addColorStop(1, `rgba(0,2,8,${0.95 * f.vignette})`);
        g.fillStyle = vg;
        g.fillRect(0, 0, ow, oh);
      }
      if (opts.grain) {
        g.save();
        g.globalCompositeOperation = 'overlay';
        g.globalAlpha = 0.16;
        const pat = g.createPattern(getNoiseTile(), 'repeat');
        const gs = Math.max(1, k * 0.75);
        g.scale(gs, gs);
        g.fillStyle = pat;
        g.fillRect(0, 0, ow / gs, oh / gs);
        g.restore();
      }

      const u = Math.min(ow, oh) / 100;   // 1% of the short side
      const pad = Math.max(12 * k, u * 4.5);
      g.textBaseline = 'alphabetic';
      if (opts.caption) {
        const nameSize = Math.max(13 * k, u * 4.2);
        const metaSize = Math.max(7.5 * k, u * 1.75);
        // soft shade behind the caption for legibility
        const shade = g.createLinearGradient(0, oh - pad * 4.5, 0, oh);
        shade.addColorStop(0, 'rgba(0,3,10,0)');
        shade.addColorStop(1, 'rgba(0,3,10,0.45)');
        g.fillStyle = shade;
        g.fillRect(0, oh - pad * 4.5, ow, pad * 4.5);
        g.shadowColor = 'rgba(0,0,0,0.65)';
        g.shadowBlur = nameSize * 0.5;
        g.fillStyle = 'rgba(238,248,255,0.96)';
        g.font = `italic 500 ${nameSize}px ${SERIF}`;
        g.textAlign = 'left';
        const metaY = oh - pad;
        const nameY = metaY - metaSize * 1.7;
        g.fillText(info.name, pad, nameY);
        g.font = `500 ${metaSize}px ${SERIF}`;
        g.fillStyle = 'rgba(238,248,255,0.78)';
        spaced(g, info.meta.toUpperCase(), pad, metaY, metaSize * 0.16);
        g.shadowBlur = 0;
        g.shadowColor = 'transparent';
      }
      // watermark
      const wmSize = Math.max(6.5 * k, u * 1.15);
      g.font = `600 ${wmSize}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
      g.fillStyle = 'rgba(222,241,251,0.5)';
      spaced(g, 'LUMEN DEEP', ow - pad * 0.8, oh - pad * 0.8, wmSize * 0.28, 'right');

      const blob = await new Promise((res) => out.toBlob(res, 'image/png'));
      if (!blob) throw new Error('encoding failed');
      const name = `lumen-deep-${world ? world.seed : 0}-t${world ? world.tick : 0}.png`;
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: name });
      a.style.display = 'none';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      flash.classList.remove('go');
      void flash.offsetWidth;
      flash.classList.add('go');
      notify(`Saved photo ${name} · ${ow}×${oh}`);
      return { name, width: ow, height: oh, size: blob.size, blob };
    } catch (err) {
      console.error(err);
      notify(`Photo failed: ${err.message || err}`);
      return null;
    } finally {
      busy = false;
      bar.classList.remove('busy');
    }
  }

  // ---------- keyboard ----------
  // Registered at creation so it precedes capture listeners that panels add later.
  window.addEventListener('keydown', (e) => {
    if (!active || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key;
    const swallow = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    const onBarButton = e.target instanceof HTMLElement && bar.contains(e.target) && e.target.tagName === 'BUTTON';
    if (key === 'Escape') { swallow(); exit(); return; }
    if (onBarButton && (key === ' ' || key === 'Enter')) {
      // the focused toolbar button keeps native activation; capture button = Enter captures anyway
      e.stopImmediatePropagation();
      return;
    }
    if (key === 'Enter' || key === 'p' || key === 'P') { swallow(); if (!e.repeat) capture(); return; }
    if (key === 'k' || key === 'K') return;   // main toggles photo mode
    if (key.length === 1) swallow();
  }, true);

  return {
    enter, exit,
    toggle() { if (active) exit(); else enter(); },
    capture,
    onExit(cb) { if (typeof cb === 'function') exitCbs.push(cb); },
    get active() { return active; },
    get options() { return { ...opts }; },
    setAspect, setFilter,
  };

  function setAspect(id) { if (ASPECTS.some((a) => a.id === id)) { opts.aspect = id; sync(); } }
  function setFilter(id) { if (FILTERS.some((f) => f.id === id)) { opts.filter = id; sync(); } }
}
