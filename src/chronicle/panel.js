// Lumen Deep — Chronicle panel: a field journal at the bottom of the sea.
// Self-contained: injects its own <style> (classes prefixed ld-chron-); fonts load globally.
//
//   const panel = createChroniclePanel(containerEl, chronicle, { onSelectSpecies(id) {}, onClose() {} });
//   panel.update(world);   // call every frame; DOM work is throttled to ~2 Hz
//   panel.show(); panel.hide(); panel.toggle(); panel.visible; panel.unread; panel.destroy();
//
// Entry text comes from chronicle.js and is already HTML-escaped; species names arrive as
// <i data-species="ID">…</i> and become clickable here.

import { TIDE } from './chronicle.js';

const STYLE_ID = 'ld-chron-style';
const THROTTLE_MS = 500;
const MAX_NODES = 200;

const CSS = `
.ld-chron{position:fixed;top:var(--ld-top,80px);right:var(--ld-gap,12px);bottom:var(--ld-gap,12px);width:360px;max-width:calc(100vw - 24px);z-index:40;
  display:flex;flex-direction:column;color:var(--ink,#CDD5D8);font:14px/1.45 var(--font-ui,"IBM Plex Sans Condensed","IBM Plex Sans",system-ui,sans-serif);
  background:var(--hull,#0D151D);border:1px solid var(--rule,#1F2C37);border-radius:var(--r-2,6px);overflow:hidden;
  opacity:0;visibility:hidden;transform:translateX(8px);pointer-events:none;
  transition:opacity .16s cubic-bezier(.2,.7,.2,1),transform .16s cubic-bezier(.2,.7,.2,1),visibility 0s .16s}
.ld-chron.ld-chron-open{opacity:1;visibility:visible;transform:none;pointer-events:auto;transition:opacity .16s cubic-bezier(.2,.7,.2,1),transform .16s cubic-bezier(.2,.7,.2,1)}
.ld-chron-head{position:relative;display:flex;align-items:center;gap:10px;min-height:var(--ld-head-h,48px);padding:8px 8px 8px 16px;border-bottom:1px solid var(--rule,#1F2C37)}
.ld-chron-dot0{display:none}
.ld-chron-titles{flex:1;min-width:0;display:flex;align-items:baseline;gap:10px}
.ld-chron-title{margin:0;flex:none;font:600 15px/1.2 var(--font-ui,"IBM Plex Sans Condensed",system-ui,sans-serif);color:var(--ink,#CDD5D8)}
.ld-chron-sub{min-width:0;font-size:12.5px;line-height:1.3;font-variant-numeric:tabular-nums;color:var(--ink-2,#84929A);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ld-chron-close{flex:none;width:var(--ld-close,32px);height:var(--ld-close,32px);border-radius:var(--r-1,2px);border:0;background:transparent;color:var(--ink-2,#84929A);
  font:20px/1 var(--font-ui,system-ui,sans-serif);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;transition:background .12s,color .12s}
.ld-chron-close:hover{background:var(--hull-2,#131E28);color:var(--ink,#CDD5D8)}
.ld-chron-close:focus-visible{outline:2px solid var(--accent,#E3A857);outline-offset:1px}
.ld-chron-list{font:15px/1.55 var(--font-serif,"Spectral",Georgia,serif);flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 0 16px;
  scrollbar-width:thin;scrollbar-color:var(--rule-2,#2A3A47) transparent}
.ld-chron-empty{padding:24px 16px;color:var(--ink-2,#84929A);font-style:italic}
.ld-chron-entry{position:relative;padding:14px 16px 14px 20px;border-bottom:1px solid var(--rule,#1F2C37)}
.ld-chron-dot{position:absolute;left:8px;top:16px;bottom:16px;width:2px;border-radius:var(--r-1,2px);background:var(--h);opacity:.7}
.ld-chron-date{font:12.5px/1.2 var(--font-ui,"IBM Plex Sans Condensed",system-ui,sans-serif);font-variant-numeric:tabular-nums;color:var(--ink-2,#84929A)}
.ld-chron-etitle{margin:4px 0 0;font:italic 400 18px/1.25 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink,#CDD5D8)}
.ld-chron-text{margin:4px 0 0;color:var(--ink,#CDD5D8)}
.ld-chron-text i[data-species]{font-style:italic;color:var(--ink,#CDD5D8);cursor:pointer;text-decoration:underline;text-decoration-color:var(--rule-2,#2A3A47);text-decoration-thickness:1px;text-underline-offset:3px;transition:color .12s,text-decoration-color .12s}
.ld-chron-text i[data-species]:hover{color:var(--accent,#E3A857);text-decoration-color:var(--accent,#E3A857)}
.ld-chron-text i[data-species]:focus-visible{outline:2px solid var(--accent,#E3A857);outline-offset:1px}
.ld-chron-k-extinction .ld-chron-text,.ld-chron-k-mass-extinction .ld-chron-text,.ld-chron-k-fleeting .ld-chron-text{color:var(--ink-2,#84929A)}
.ld-chron-k-fleeting .ld-chron-text{font-size:14px}
.ld-chron-new{animation:ld-chron-in .24s ease both}
@keyframes ld-chron-in{from{opacity:0}to{opacity:1}}
@media (max-width:699px){
  .ld-chron{top:auto;left:0;right:0;bottom:0;width:auto;max-width:none;height:min(72vh,620px);max-height:calc(100% - var(--ld-top,150px));
    border-radius:var(--r-2,6px) var(--r-2,6px) 0 0;border-bottom:none;transform:translateY(16px);padding-bottom:env(safe-area-inset-bottom,0px)}
  .ld-chron.ld-chron-open{transform:none}
  .ld-chron-head{padding-top:14px}
  .ld-chron-head::before{content:"";position:absolute;left:50%;top:6px;width:32px;height:3px;margin-left:-16px;border-radius:2px;background:var(--rule-2,#2A3A47)}
  .ld-chron-text i[data-species]{padding:2px 0}
}
@media (prefers-reduced-motion:reduce){.ld-chron,.ld-chron-new{transition:none;animation:none}}
`;

function injectAssets() {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }
}

export function createChroniclePanel(container, chronicle, { onSelectSpecies, onClose } = {}) {
  injectAssets();
  const root = document.createElement('aside');
  root.className = 'ld-chron';
  root.setAttribute('aria-label', 'The Chronicle');
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = `
    <header class="ld-chron-head">
      <div class="ld-chron-titles">
        <h2 class="ld-chron-title">Chronicle</h2>
        <div class="ld-chron-sub">A natural history of this sea</div>
      </div>
      <button class="ld-chron-close" type="button" aria-label="Close chronicle" title="Close (J)">&times;</button>
    </header>
    <div class="ld-chron-list" role="log" aria-live="polite">
      <div class="ld-chron-empty">The journal is open. The first lamp is being lowered.</div>
    </div>`;
  root.inert = true;
  container.appendChild(root);
  const sub = root.querySelector('.ld-chron-sub');
  const listEl = root.querySelector('.ld-chron-list');
  const emptyEl = root.querySelector('.ld-chron-empty');

  let visible = false;
  // Layout convention (see style.css header): announce opening, yield to other panels on compact screens,
  // and mirror visibility as body.ld-chron-open so the HUD's right column can make room.
  const COMPACT = typeof matchMedia === 'function' ? matchMedia('(max-width: 1199px)') : { matches: false };
  if (typeof window !== 'undefined') window.addEventListener('ld:panel-open', (e) => {
    if (e.detail !== 'chronicle' && visible && COMPACT.matches) api.hide();
  });
  let lastRender = -Infinity;
  let lastVersion = -1;
  let lastEntry = null;          // newest entry object already rendered
  let unread = 0;
  let subText = '';

  root.querySelector('.ld-chron-close').addEventListener('click', () => {
    api.hide();
    onClose?.();
  });
  const pickSpecies = (target) => {
    const el = target.closest?.('i[data-species]');
    if (!el || !root.contains(el)) return false;
    const id = parseInt(el.dataset.species, 10);
    if (Number.isFinite(id)) onSelectSpecies?.(id);
    return true;
  };
  listEl.addEventListener('click', (e) => { if (pickSpecies(e.target)) e.preventDefault(); });
  listEl.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && pickSpecies(e.target)) { e.preventDefault(); e.stopPropagation(); }
  });

  function renderEntry(e, animate) {
    const el = document.createElement('article');
    el.className = `ld-chron-entry ld-chron-k-${e.kind}${animate ? ' ld-chron-new' : ''}`;
    el.style.setProperty('--h', `hsl(${e.hue} 85% 64%)`);
    const title = e.title ? `<h3 class="ld-chron-etitle">${e.title.replace(/[<>&]/g, '')}</h3>` : '';
    el.innerHTML = `<span class="ld-chron-dot" aria-hidden="true"></span><div class="ld-chron-date">${e.era}</div>${title}<p class="ld-chron-text">${e.text}</p>`;
    for (const i of el.querySelectorAll('i[data-species]')) { i.tabIndex = 0; i.setAttribute('role', 'button'); i.title = 'Find this species'; }
    return el;
  }

  function sync(world) {
    const entries = chronicle.entries;
    if (chronicle.version === lastVersion && (!entries.length || entries[entries.length - 1] === lastEntry)) return;
    lastVersion = chronicle.version;
    let start = lastEntry ? entries.lastIndexOf(lastEntry) + 1 : 0;
    if (lastEntry && start === 0) {
      // Reset (or our anchor was trimmed away): rebuild from scratch.
      for (const n of [...listEl.querySelectorAll('.ld-chron-entry')]) n.remove();
      unread = 0;
    }
    if (!entries.length) { lastEntry = null; emptyEl.style.display = ''; return; }
    emptyEl.style.display = 'none';
    const fresh = entries.slice(start);
    const animate = visible && lastEntry !== null;
    const frag = document.createDocumentFragment();
    for (let i = fresh.length - 1; i >= 0; i--) frag.appendChild(renderEntry(fresh[i], animate));
    listEl.insertBefore(frag, listEl.firstChild);
    if (!visible && lastEntry !== null) unread += fresh.length;
    lastEntry = entries[entries.length - 1];
    const nodes = listEl.querySelectorAll('.ld-chron-entry');
    for (let i = MAX_NODES; i < nodes.length; i++) nodes[i].remove();
  }

  const api = {
    update(world) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastRender < THROTTLE_MS) return;
      lastRender = now;
      sync(world);
      if (world) {
        const n = chronicle.entries.length;
        const t = `Tide ${Math.floor(world.tick / TIDE) + 1}, ${n} ${n === 1 ? 'entry' : 'entries'}`;
        if (t !== subText) { subText = t; sub.textContent = t; }
      }
    },
    show() {
      if (visible) return;
      visible = true; unread = 0;
      root.classList.add('ld-chron-open');
      root.setAttribute('aria-hidden', 'false');
      root.inert = false;
      document.body.classList.add('ld-chron-open');
      window.dispatchEvent(new CustomEvent('ld:panel-open', { detail: 'chronicle' }));
      lastRender = -Infinity;
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.classList.remove('ld-chron-open');
      root.setAttribute('aria-hidden', 'true');
      if (root.contains(document.activeElement)) document.activeElement.blur();
      root.inert = true;
      document.body.classList.remove('ld-chron-open');
    },
    toggle() { visible ? api.hide() : api.show(); return visible; },
    get visible() { return visible; },
    get unread() { return unread; },
    destroy() { document.body.classList.remove('ld-chron-open'); root.remove(); },
    el: root,
  };
  return api;
}
