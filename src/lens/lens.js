// Lumen Deep — Lens picker: scientific overlays that recolour the ocean (see renderer.setLens).
// Self-contained: injects its own <style> (classes prefixed ld-lens-).
//
//   const lenses = createLensPicker(document.body, { renderer, getWorld: () => state.world });
//   lenses.update(world);   // every frame; DOM work throttled to ~4 Hz
//   lenses.show(); lenses.hide(); lenses.toggle(); lenses.visible;
//   lenses.cycle(dir = 1);  // next / previous lens (shows the picker); lenses.set(name|null); lenses.lens
//
// Layout (style.css header conventions): a floating glass pill docked bottom-centre between the left
// Environment panel and the 320px right column; it lifts the event feed above itself via
// body.ld-lens-open (and stacks above the Timeline when that is open). On phones it is a
// horizontally scrollable chip row just above the collapsed bottom sheet, and steps away while a
// sheet is open. Hidden in cinema mode. The lens itself stays applied when the picker is hidden.

const STYLE_ID = 'ld-lens-style';
const THROTTLE_MS = 250;

const I = (d) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const LENSES = [
  { name: null, label: 'Species', title: 'Species colours (default)', icon: I('<circle cx="5" cy="6" r="2.6"/><circle cx="11" cy="6" r="2.6"/><circle cx="8" cy="11.2" r="2.6"/>') },
  { name: 'diet', label: 'Diet', title: 'Diet: grazer ↔ predator', icon: I('<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none"/>') },
  { name: 'speed', label: 'Speed', title: 'Top speed', icon: I('<path d="M3 4l4 4-4 4M8.5 4l4 4-4 4"/>') },
  { name: 'size', label: 'Size', title: 'Body size', icon: I('<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.6"/>') },
  { name: 'sense', label: 'Sense', title: 'Sensing radius', icon: I('<circle cx="4" cy="8" r="1.3" fill="currentColor"/><path d="M7 5a4 4 0 0 1 0 6M9.8 3a7 7 0 0 1 0 10"/>') },
  { name: 'generation', label: 'Gen', title: 'Generation (oldest ↔ newest lineages)', icon: I('<path d="M8 13V8M8 8L4 4M8 8l4-4"/><circle cx="4" cy="3.5" r="1.2"/><circle cx="12" cy="3.5" r="1.2"/>') },
  { name: 'age', label: 'Age', title: 'Age as a fraction of lifespan', icon: I('<path d="M4.5 2.5h7M4.5 13.5h7M5 2.5c0 3 6 4 6 5.5S5 10.5 5 13.5M11 2.5c0 3-6 4-6 5.5s6 2.5 6 5.5"/>') },
  { name: 'energy', label: 'Energy', title: 'Energy reserves', icon: I('<path d="M9 1.8L3.8 9h4l-1 5.2L12.2 7h-4z"/>') },
  { name: 'kin', label: 'Kin', title: "Highlight the selected creature's species", icon: I('<circle cx="5.5" cy="8" r="3"/><circle cx="10.5" cy="8" r="3"/>') },
  { name: 'density', label: 'Density', title: 'Population density heatmap', icon: I('<circle cx="4" cy="4" r=".9" fill="currentColor"/><circle cx="8" cy="4" r=".9" fill="currentColor"/><circle cx="12" cy="4" r=".9" fill="currentColor"/><circle cx="4" cy="8" r=".9" fill="currentColor"/><circle cx="8" cy="8" r="2" fill="currentColor"/><circle cx="12" cy="8" r=".9" fill="currentColor"/><circle cx="4" cy="12" r=".9" fill="currentColor"/><circle cx="8" cy="12" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/>') },
  { name: 'territory', label: 'Territory', title: 'Dominant species per region', icon: I('<path d="M2.5 4l3.5-1.5 4 1.5 3.5-1.5v9.5L10 13.5l-4-1.5-3.5 1.5z"/><path d="M6 2.5v9.5M10 4v9.5"/>') },
];

const CSS = `
body{--ld-lens-h:44px}
.ld-lens{position:fixed;z-index:10;left:var(--ld-gap,12px);right:calc(var(--ld-gap,12px) * 2 + 320px);
  bottom:calc(var(--ld-gap,12px) + env(safe-area-inset-bottom,0px));display:flex;justify-content:center;pointer-events:none;
  transition:left .35s cubic-bezier(.2,.7,.2,1),right .35s cubic-bezier(.2,.7,.2,1),bottom .35s cubic-bezier(.2,.7,.2,1)}
.ld-lens-pill{pointer-events:auto;max-width:100%;display:flex;flex-direction:column;gap:5px;padding:5px;color:var(--ink,#def1fb);
  font:12px/1.2 var(--font,'Space Grotesk',system-ui,sans-serif);
  background:var(--ld-panel-bg,linear-gradient(180deg,rgba(14,32,58,.80),rgba(5,13,30,.86)));
  border:var(--ld-panel-border,1px solid rgba(130,222,255,.13));border-radius:22px;
  box-shadow:var(--ld-panel-shadow,0 18px 50px -18px rgba(0,0,0,.75));
  backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));-webkit-backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));
  opacity:0;visibility:hidden;transform:translateY(12px) scale(.98);
  transition:opacity .25s ease,transform .3s cubic-bezier(.2,.7,.2,1),visibility 0s .3s}
.ld-lens.ld-lens-open .ld-lens-pill{opacity:1;visibility:visible;transform:none;transition:opacity .25s ease,transform .3s cubic-bezier(.2,.7,.2,1)}
.ld-lens-legend{display:flex;align-items:center;gap:9px;min-height:22px;padding:2px 10px 0 12px;font-size:11px;color:var(--ink-2,#9db8cb);white-space:nowrap}
.ld-lens-legend[hidden]{display:none}
.ld-lens-name{flex:none;font:600 10.5px/1 var(--font,'Space Grotesk',system-ui,sans-serif);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-2,#9db8cb)}
.ld-lens-lo,.ld-lens-hi{flex:none;font:10.5px/1 var(--mono,"JetBrains Mono",ui-monospace,monospace);color:var(--ink-2,#9db8cb)}
.ld-lens-lo b,.ld-lens-hi b{font-weight:500;color:var(--ink,#def1fb)}
.ld-lens-bar{flex:1;min-width:90px;max-width:260px;height:8px;border-radius:4px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08),0 0 12px -2px rgba(102,232,255,.25)}
.ld-lens-note{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--ink-2,#9db8cb)}
.ld-lens-note em{font-style:italic;color:hsl(var(--h,190),80%,74%)}
.ld-lens-sw{display:inline-block;width:9px;height:9px;border-radius:50%;margin:0 4px 0 8px;vertical-align:-1px;background:hsl(var(--h,190),85%,55%);box-shadow:0 0 8px hsl(var(--h,190),90%,55%)}
.ld-lens-sw:first-child{margin-left:0}
.ld-lens-row{display:flex;align-items:center;gap:2px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain}
.ld-lens-row::-webkit-scrollbar{display:none}
.ld-lens-chip{flex:none;display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px 0 9px;border:1px solid transparent;border-radius:15px;
  background:transparent;color:var(--ink-3,#64819a);font:500 12px/1 var(--font,'Space Grotesk',system-ui,sans-serif);cursor:pointer;white-space:nowrap;
  transition:background .15s,color .15s,border-color .15s}
.ld-lens-chip svg{flex:none;opacity:.9}
.ld-lens-chip:hover{color:var(--ink,#def1fb);background:rgba(130,222,255,.07)}
.ld-lens-chip[aria-pressed="true"]{color:var(--ink,#def1fb);background:rgba(102,232,255,.13);border-color:rgba(102,232,255,.38);box-shadow:0 0 14px -4px rgba(102,232,255,.55)}
.ld-lens-chip[aria-pressed="true"] svg{color:var(--accent,#66e8ff)}
.ld-lens-chip:focus-visible,.ld-lens-x:focus-visible{outline:2px solid rgba(102,232,255,.7);outline-offset:1px}
.ld-lens-sep{flex:none;width:1px;height:18px;margin:0 4px;background:var(--line,rgba(130,222,255,.13))}
.ld-lens-x{flex:none;width:30px;height:30px;margin-left:2px;border-radius:15px;border:0;background:transparent;color:var(--ink-3,#64819a);
  font:17px/1 system-ui,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.ld-lens-x:hover{color:var(--ink,#def1fb);background:rgba(130,222,255,.08)}

/* make room: the feed rises above the picker; picker rises above the Timeline */
body.ld-lens-open .hud>.feed{bottom:calc(var(--ld-gap,12px) * 2 + var(--ld-lens-h) + env(safe-area-inset-bottom,0px) + 4px)}
body.ld-tl-open .ld-lens{bottom:calc(var(--ld-gap,12px) * 2 + var(--ld-tl-h,150px) + env(safe-area-inset-bottom,0px))}
body.ld-tl-open.ld-lens-open .hud>.feed{bottom:calc(var(--ld-gap,12px) * 3 + var(--ld-tl-h,150px) + var(--ld-lens-h) + env(safe-area-inset-bottom,0px) + 4px)}
body.ld-ctl-open .ld-lens{left:calc(var(--ld-gap,12px) * 2 + 300px)}
body.ld-chron-open .ld-lens{right:calc(var(--ld-gap,12px) * 3 + 680px)}
body.ld-cinema-on .ld-lens{opacity:0;pointer-events:none}
body.ld-cinema-on .ld-lens *{pointer-events:none!important}
@media (max-width:1279px){body.ld-chron-open .ld-lens{right:calc(var(--ld-gap,12px) * 2 + 360px)}}
@media (max-width:1180px){.ld-lens-chip:not([aria-pressed="true"]) .ld-lens-lbl{display:none}.ld-lens-chip:not([aria-pressed="true"]){padding:0 8px}}
@media (max-width:960px){.ld-lens{right:calc(var(--ld-gap,12px) * 2 + 290px)}}
@media (max-width:1023px){body.ld-ctl-open .ld-lens{opacity:0;pointer-events:none}body.ld-ctl-open .ld-lens *{pointer-events:none!important}}
@media (max-width:699px){
  .ld-lens,body.ld-ctl-open .ld-lens,body.ld-chron-open .ld-lens,body.ld-tl-open .ld-lens{left:var(--ld-gap,12px);right:var(--ld-gap,12px);
    bottom:calc(var(--ld-gap,12px) + 80px + env(safe-area-inset-bottom,0px));justify-content:stretch}
  .ld-lens-pill{width:100%;border-radius:18px;padding:4px}
  .ld-lens-chip,.ld-lens-chip:not([aria-pressed="true"]){height:34px;padding:0 11px 0 9px}
  .ld-lens-chip:not([aria-pressed="true"]) .ld-lens-lbl{display:inline}
  .ld-lens-x{width:34px;height:34px}
  .ld-lens-legend{padding:2px 8px 0 10px}
  .ld-lens-name{display:none}
  .ld-lens-bar{max-width:none}
  body.ld-lens-open .hud>.feed,body.ld-tl-open.ld-lens-open .hud>.feed{bottom:calc(var(--ld-gap,12px) * 2 + 80px + var(--ld-lens-h) + env(safe-area-inset-bottom,0px))}
  body:has(.dock.sheet-open) .ld-lens,body.ld-ctl-open .ld-lens,body.ld-chron-open .ld-lens,body.ld-tl-open .ld-lens{opacity:0;pointer-events:none}
  body:has(.dock.sheet-open) .ld-lens *,body.ld-ctl-open .ld-lens *,body.ld-chron-open .ld-lens *,body.ld-tl-open .ld-lens *{pointer-events:none!important}
}
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function fmtVal(name, v) {
  if (v == null || !Number.isFinite(v)) return '';
  if (name === 'generation') return `gen ${Math.round(v)}`;
  if (name === 'size') return `r ${v.toFixed(1)}`;
  return String(Math.round(v));
}

export function createLensPicker(container, { renderer, getWorld } = {}) {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'ld-lens';
  root.innerHTML = `
    <div class="ld-lens-pill" role="toolbar" aria-label="Lenses">
      <div class="ld-lens-legend" hidden aria-live="polite"></div>
      <div class="ld-lens-row">
        ${LENSES.map((l, i) => `${i === 1 || i === 8 ? '<span class="ld-lens-sep"></span>' : ''}<button type="button" class="ld-lens-chip" data-i="${i}" title="${esc(l.title)}" aria-pressed="false">${l.icon}<span class="ld-lens-lbl">${l.label}</span></button>`).join('')}
        <button type="button" class="ld-lens-x" title="Hide lenses (V)" aria-label="Hide lenses">×</button>
      </div>
    </div>`;
  (container || document.body).appendChild(root);
  const legend = root.querySelector('.ld-lens-legend');
  const chips = [...root.querySelectorAll('.ld-lens-chip')];
  const row = root.querySelector('.ld-lens-row');

  let visible = false, lastDraw = 0, legendKey = '';

  const curIdx = () => Math.max(0, LENSES.findIndex((l) => l.name === (renderer?.lens ?? null)));

  function set(name) {
    renderer?.setLens?.(name || null);
    sync(true);
  }
  function sync(force) {
    const idx = curIdx();
    chips.forEach((c, i) => c.setAttribute('aria-pressed', i === idx ? 'true' : 'false'));
    if (force) {
      legendKey = '';
      drawLegend();
      center();
    }
  }
  // scroll the chip row so the active chip sits in the middle (phones / narrow screens)
  function center() {
    const chip = chips[curIdx()];
    if (!chip || row.scrollWidth <= row.clientWidth) return;
    const cr = chip.getBoundingClientRect(), rr = row.getBoundingClientRect();
    const left = row.scrollLeft + (cr.left - rr.left) - (rr.width - cr.width) / 2;
    row.scrollLeft = Math.max(0, left);
  }

  function drawLegend() {
    const info = renderer?.lensInfo;
    const name = renderer?.lens ?? null;
    if (!info || !name) {
      if (!legend.hidden) { legend.hidden = true; measure(); }
      return;
    }
    let html;
    const world = getWorld?.();
    if (info.kind === 'kin') {
      const sp = info.species != null ? world?.species?.get?.(info.species) : null;
      html = sp
        ? `<span class="ld-lens-name">Kin</span><span class="ld-lens-note" style="--h:${Math.round(sp.hue ?? 190)}"><span class="ld-lens-sw"></span><em>${esc(sp.name || 'Unnamed')}</em> · ${sp.count ?? 0} alive · others dimmed</span>`
        : `<span class="ld-lens-name">Kin</span><span class="ld-lens-note">Select a creature to trace its kin</span>`;
    } else if (name === 'territory') {
      const top = [];
      if (world?.species) for (const s of world.species.values()) if (s.count > 0 && s.extinctTick == null) top.push(s);
      top.sort((a, b) => b.count - a.count);
      const sw = top.slice(0, 4).map((s) => `<span class="ld-lens-sw" style="--h:${Math.round(s.hue ?? 190)}" title="${esc(s.name)}"></span>${esc((s.name || '').split(' ')[0])}`).join('');
      html = `<span class="ld-lens-name">Territory</span><span class="ld-lens-note">${sw || 'Dominant species per region'}</span>`;
    } else {
      const lo = info.kind === 'field' ? info.lo : [info.lo === 'gen' ? '' : info.lo, fmtVal(name, info.min)].filter(Boolean).join(' · ');
      const hi = info.kind === 'field' ? info.hi : [fmtVal(name, info.max), info.hi === 'gen' ? '' : info.hi].filter(Boolean).join(' · ');
      const plain = ['diet', 'age', 'energy'].includes(name);
      html = `<span class="ld-lens-name">${esc(info.label)}</span>`
        + `<span class="ld-lens-lo"><b>${esc(plain ? info.lo : lo)}</b></span>`
        + `<span class="ld-lens-bar" style="background:${info.gradient}"></span>`
        + `<span class="ld-lens-hi"><b>${esc(plain ? info.hi : hi)}</b></span>`;
    }
    if (html !== legendKey) { legendKey = html; legend.innerHTML = html; }
    if (legend.hidden) { legend.hidden = false; measure(); }
  }

  function measure() {
    if (!visible) return;
    const h = root.firstElementChild.offsetHeight;
    if (h) document.body.style.setProperty('--ld-lens-h', `${h}px`);
  }

  root.addEventListener('click', (e) => {
    const chip = e.target.closest('.ld-lens-chip');
    if (chip) { set(LENSES[+chip.dataset.i].name); return; }
    if (e.target.closest('.ld-lens-x')) api.hide();
  });
  // keep the canvas from treating chip taps as world taps / drags
  root.addEventListener('pointerdown', (e) => e.stopPropagation());
  root.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && row.scrollWidth > row.clientWidth) { row.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });

  const api = {
    show() {
      if (visible) return;
      visible = true;
      root.classList.add('ld-lens-open');
      document.body.classList.add('ld-lens-open');
      sync(true);
      measure();
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.classList.remove('ld-lens-open');
      document.body.classList.remove('ld-lens-open');
    },
    toggle() { if (visible) api.hide(); else api.show(); },
    get visible() { return visible; },
    /** Current lens name (null = species colours). */
    get lens() { return renderer?.lens ?? null; },
    set(name) { set(name); },
    /** Step to the next (dir=1) / previous (dir=-1) lens; shows the picker so the legend is readable. */
    cycle(dir = 1) {
      const n = LENSES.length;
      set(LENSES[(curIdx() + (dir < 0 ? -1 : 1) + n) % n].name);
      api.show();
      return renderer?.lens ?? null;
    },
    update() {
      if (!visible) return;
      const now = performance.now();
      if (now - lastDraw < THROTTLE_MS) return;
      lastDraw = now;
      sync(false);
      drawLegend();
    },
    destroy() { api.hide(); root.remove(); },
  };
  window.addEventListener('resize', () => { measure(); requestAnimationFrame(() => center()); });
  // the dock animates its left/right when panels open or the layout changes: re-centre once settled
  root.addEventListener('transitionend', (e) => { if (e.target === root) { center(); measure(); } });
  return api;
}
