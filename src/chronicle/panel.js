// Lumen Deep — Chronicle panel: a field journal at the bottom of the sea.
// Self-contained: injects its own <style> (classes prefixed ld-chron-) and a Google Fonts <link>.
//
//   const panel = createChroniclePanel(containerEl, chronicle, { onSelectSpecies(id) {}, onClose() {} });
//   panel.update(world);   // call every frame; DOM work is throttled to ~2 Hz
//   panel.show(); panel.hide(); panel.toggle(); panel.visible; panel.unread; panel.destroy();
//
// Entry text comes from chronicle.js and is already HTML-escaped; species names arrive as
// <i data-species="ID">…</i> and become clickable here.

import { TIDE } from './chronicle.js';

const STYLE_ID = 'ld-chron-style';
const FONT_ID = 'ld-chron-font';
const THROTTLE_MS = 500;
const MAX_NODES = 200;

const CSS = `
.ld-chron{position:fixed;top:var(--ld-top,80px);right:var(--ld-gap,12px);bottom:var(--ld-gap,12px);width:360px;max-width:calc(100vw - 24px);z-index:40;
  display:flex;flex-direction:column;color:#d8ecf2;font:13px/1.45 var(--font,'Space Grotesk',system-ui,sans-serif);
  background:var(--ld-panel-bg,linear-gradient(180deg,rgba(14,32,58,.80),rgba(5,13,30,.86)));
  border:var(--ld-panel-border,1px solid rgba(130,222,255,.13));border-radius:var(--r,14px);overflow:hidden;
  box-shadow:var(--ld-panel-shadow,0 18px 50px -18px rgba(0,0,0,.75));
  backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));-webkit-backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));
  opacity:0;visibility:hidden;transform:translateX(16px);pointer-events:none;
  transition:opacity .3s ease,transform .35s cubic-bezier(.2,.7,.2,1),visibility 0s .35s}
.ld-chron.ld-chron-open{opacity:1;visibility:visible;transform:none;pointer-events:auto;transition:opacity .3s ease,transform .35s cubic-bezier(.2,.7,.2,1)}
.ld-chron-head{position:relative;display:flex;align-items:center;gap:10px;min-height:var(--ld-head-h,48px);padding:8px 8px 8px 16px;
  border-bottom:1px solid rgba(130,222,255,.10)}
.ld-chron-dot0{flex:none;width:7px;height:7px;border-radius:50%;background:#f2e7c9;box-shadow:0 0 10px rgba(255,220,150,.7)}
.ld-chron-titles{flex:1;min-width:0}
.ld-chron-title{margin:0;font:600 11.5px/1.2 var(--font,'Space Grotesk',system-ui,sans-serif);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-2,#9db8cb)}
.ld-chron-sub{margin-top:3px;font:10.5px/1.3 var(--mono,"JetBrains Mono",ui-monospace,monospace);letter-spacing:.04em;color:var(--ink-3,#64819a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ld-chron-close{flex:none;width:var(--ld-close,32px);height:var(--ld-close,32px);border-radius:var(--r-sm,9px);border:1px solid var(--line-2,rgba(130,222,255,.26));
  background:rgba(130,222,255,.06);color:var(--ink-2,#9db8cb);font:18px/1 system-ui,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;
  transition:background .15s,border-color .15s,color .15s}
.ld-chron-close:hover{background:rgba(130,222,255,.14);border-color:rgba(130,222,255,.45);color:#def1fb}
.ld-chron-close:focus-visible{outline:2px solid rgba(102,232,255,.7);outline-offset:2px}
.ld-chron-list{font:13.5px/1.55 Georgia,"Times New Roman",serif;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:6px 0 18px;
  scrollbar-width:thin;scrollbar-color:rgba(130,222,255,.2) transparent;
  mask-image:linear-gradient(180deg,#000 0,#000 calc(100% - 28px),transparent);-webkit-mask-image:linear-gradient(180deg,#000 0,#000 calc(100% - 28px),transparent)}
.ld-chron-empty{padding:28px 22px;color:rgba(170,205,220,.55);font-style:italic}
.ld-chron-entry{position:relative;padding:12px 20px 12px 38px;border-bottom:1px solid rgba(130,222,255,.06)}
.ld-chron-entry::before{content:"";position:absolute;left:23px;top:0;bottom:0;width:1px;background:linear-gradient(180deg,rgba(130,222,255,.10),rgba(130,222,255,.03))}
.ld-chron-dot{position:absolute;left:18px;top:17px;width:11px;height:11px;border-radius:50%;
  background:var(--h);box-shadow:0 0 10px var(--h),0 0 2px var(--h);opacity:.9}
.ld-chron-date{font:10.5px/1.2 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:rgba(150,195,212,.6)}
.ld-chron-etitle{margin:3px 0 1px;font-family:"Cormorant Garamond",Georgia,serif;font-style:italic;font-weight:600;font-size:18px;line-height:1.15;color:#f2e7c9}
.ld-chron-text{margin:3px 0 0;color:#cfe3ea}
.ld-chron-text i[data-species]{font-style:italic;color:#9fefff;cursor:pointer;border-bottom:1px dotted rgba(140,235,255,.4);transition:color .15s,border-color .15s}
.ld-chron-text i[data-species]:hover{color:#e6fcff;border-bottom-color:rgba(200,250,255,.9);text-shadow:0 0 8px rgba(120,230,255,.5)}
.ld-chron-text i[data-species]:focus-visible{outline:1px solid rgba(140,235,255,.7);outline-offset:1px}
.ld-chron-k-extinction .ld-chron-text,.ld-chron-k-mass-extinction .ld-chron-text,.ld-chron-k-fleeting .ld-chron-text{color:#bfd0d8}
.ld-chron-k-fleeting .ld-chron-text{font-size:12.5px;opacity:.85}
.ld-chron-new{animation:ld-chron-in .9s ease both}
.ld-chron-new .ld-chron-dot{animation:ld-chron-pulse 1.8s ease-out 1}
@keyframes ld-chron-in{from{opacity:0;transform:translateY(-6px);background:rgba(120,230,255,.08)}to{opacity:1;transform:none;background:transparent}}
@keyframes ld-chron-pulse{0%{box-shadow:0 0 0 0 var(--h),0 0 10px var(--h)}100%{box-shadow:0 0 0 10px transparent,0 0 10px var(--h)}}
@media (max-width:699px){
  .ld-chron{top:auto;left:0;right:0;bottom:0;width:auto;max-width:none;height:min(72vh,620px);max-height:calc(100% - var(--ld-top,150px));
    border-radius:16px 16px 0 0;border-bottom:none;transform:translateY(24px);padding-bottom:env(safe-area-inset-bottom,0px)}
  .ld-chron.ld-chron-open{transform:none}
  .ld-chron-head{padding-top:16px}
  .ld-chron-head::before{content:"";position:absolute;left:50%;top:6px;width:36px;height:4px;margin-left:-18px;border-radius:2px;background:rgba(160,220,240,.25)}
  .ld-chron-text i[data-species]{padding:2px 0}
}
@media (prefers-reduced-motion:reduce){.ld-chron,.ld-chron-new,.ld-chron-new .ld-chron-dot{transition:none;animation:none}}
`;

function injectAssets() {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  if (!document.getElementById(FONT_ID)) {
    const link = document.createElement('link');
    link.id = FONT_ID;
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@1,500;1,600&display=swap';
    document.head.appendChild(link);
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
      <span class="ld-chron-dot0" aria-hidden="true"></span>
      <div class="ld-chron-titles">
        <h2 class="ld-chron-title">The Chronicle</h2>
        <div class="ld-chron-sub">A natural history of this sea</div>
      </div>
      <button class="ld-chron-close" type="button" aria-label="Close chronicle" title="Close (J)">&times;</button>
    </header>
    <div class="ld-chron-list" role="log" aria-live="polite">
      <div class="ld-chron-empty">The journal is open; the first lamp is being lowered…</div>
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
        const t = `Field notes · Tide ${Math.floor(world.tick / TIDE) + 1} · ${chronicle.entries.length} entries`;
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
