// Lumen Deep — Challenges & Discoveries panel + unlock toaster.
// Self-contained: injects its own <style> (classes prefixed ld-chal-).
//
//   const panel = createChallengesPanel(containerEl, challenges, { onClose() {} });
//   panel.update(world);   // every frame is fine; DOM work throttled to ~2 Hz and only while visible
//   panel.show(); panel.hide(); panel.toggle(); panel.visible;
//
//   const toaster = createUnlockToaster(document.body, challenges);
//   toaster.update();      // every frame; drains challenges.drainUnlocked() and queues toasts

const STYLE_ID = 'ld-chal-style';
const THROTTLE_MS = 500;
const TIDE = 1800;

const CSS = `
.ld-chal-root{position:fixed;inset:0;z-index:1000;display:flex;align-items:flex-start;justify-content:center;
  padding:var(--ld-top,80px) var(--ld-gap,12px) var(--ld-gap,12px);color:var(--ink,#CDD5D8);font:14px/1.45 var(--font-ui,"IBM Plex Sans Condensed","IBM Plex Sans",system-ui,sans-serif);
  opacity:0;visibility:hidden;pointer-events:none;transition:opacity .18s ease,visibility 0s .18s}
.ld-chal-root.ld-chal-open{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .18s ease}
.ld-chal-scrim{position:absolute;inset:0;background:rgba(6,11,17,.6)}
.ld-chal-card{position:relative;width:min(860px,100%);max-height:100%;display:flex;flex-direction:column;overflow:hidden;
  background:var(--hull-2,#131E28);border:1px solid var(--rule-2,#2A3A47);border-radius:var(--r-3,10px);
  box-shadow:var(--shadow-modal,0 24px 64px rgba(0,0,0,.55));
  transform:scale(.98);transition:transform .18s cubic-bezier(.2,.7,.2,1)}
.ld-chal-open .ld-chal-card{transform:none}
.ld-chal-head{display:flex;align-items:center;gap:12px;min-height:56px;padding:12px 10px 10px 24px;border-bottom:1px solid var(--rule,#1F2C37)}
.ld-chal-mark{display:none}
.ld-chal-titles{flex:1;min-width:0;display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 14px}
.ld-chal-title{margin:0;font:italic 400 22px/1.2 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink,#CDD5D8)}
.ld-chal-sub{font-size:12.5px;line-height:1.3;font-variant-numeric:tabular-nums;color:var(--ink-2,#84929A);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ld-chal-close{flex:none;width:var(--ld-close,32px);height:var(--ld-close,32px);border-radius:var(--r-1,2px);border:0;background:transparent;color:var(--ink-2,#84929A);
  font:20px/1 var(--font-ui,system-ui,sans-serif);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;transition:background .12s,color .12s}
.ld-chal-close:hover{background:var(--hull,#0D151D);color:var(--ink,#CDD5D8)}
.ld-chal-close:focus-visible{outline:2px solid var(--accent,#E3A857);outline-offset:1px}
.ld-chal-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:8px 24px 24px;
  display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 40px;
  scrollbar-width:thin;scrollbar-color:var(--rule-2,#2A3A47) transparent}
.ld-chal-sec{min-width:0}
.ld-chal-sechead{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:16px 0 2px}
.ld-chal-sechead h3{margin:0;font:600 15px/1.2 var(--font-ui,"IBM Plex Sans Condensed",system-ui,sans-serif);color:var(--ink,#CDD5D8)}
.ld-chal-count{font-size:12.5px;font-variant-numeric:tabular-nums;color:var(--ink-2,#84929A)}
.ld-chal-count b{color:var(--ink,#CDD5D8);font-weight:500}
.ld-chal-note{margin:0 0 8px;font-size:12.5px;color:var(--ink-2,#84929A)}
.ld-chal-grid,.ld-chal-list{display:flex;flex-direction:column;border-top:1px solid var(--rule,#1F2C37)}
.ld-chal-tile{order:1;position:relative;display:block;padding:8px 4px 9px 22px;border-bottom:1px solid var(--rule,#1F2C37)}
.ld-chal-tile.ld-chal-done{order:0}
.ld-chal-tile.ld-chal-secret{order:2}
.ld-chal-tile.ld-chal-failed{order:3}
.ld-chal-tile::before{content:"";position:absolute;left:2px;top:9px;width:12px;font-size:13px;line-height:1.2;color:var(--accent,#E3A857)}
.ld-chal-tile.ld-chal-done::before{content:"✓"}
.ld-chal-tile.ld-chal-fresh{animation:ld-chal-fresh 1.2s ease-out 1}
@keyframes ld-chal-fresh{0%{background:rgba(227,168,87,.12)}100%{background:transparent}}
.ld-chal-badge{display:none}
.ld-chal-txt{min-width:0}
.ld-chal-name{font-weight:500;font-size:14px;line-height:1.25;color:var(--ink,#CDD5D8)}
.ld-chal-tile:not(.ld-chal-done) .ld-chal-name{color:var(--ink,#CDD5D8)}
.ld-chal-secret .ld-chal-name,.ld-chal-tile.ld-chal-secret:not(.ld-chal-done) .ld-chal-name{color:var(--ink-3,#4E5C65)}
.ld-chal-desc{margin-top:1px;font-size:12.5px;line-height:1.35;color:var(--ink-2,#84929A)}
.ld-chal-secret .ld-chal-desc{font-style:italic;color:var(--ink-3,#4E5C65)}
.ld-chal-meta{margin-top:2px;font-size:12.5px;font-variant-numeric:tabular-nums;color:var(--ink-2,#84929A)}
.ld-chal-bar{position:relative;height:2px;margin-top:6px;max-width:240px;border-radius:var(--r-1,2px);background:var(--rule-2,#2A3A47);overflow:hidden}
.ld-chal-bar i{position:absolute;left:0;top:0;bottom:0;width:0;background:var(--ink-2,#84929A);transition:width .4s cubic-bezier(.2,.7,.2,1)}
.ld-chal-secret .ld-chal-bar{display:none}
.ld-chal-meta.ld-chal-fail{color:var(--alarm,#D4634F);white-space:normal}
.ld-chal-tile.ld-chal-failed{opacity:.6}
.ld-chal-pct{float:right;margin-left:8px;font-size:12.5px;line-height:1.4;font-variant-numeric:tabular-nums;color:var(--ink-2,#84929A)}
.ld-chal-done .ld-chal-pct{display:none}
.ld-chal-foot{padding:10px 24px 12px;border-top:1px solid var(--rule,#1F2C37);font-size:12.5px;color:var(--ink-2,#84929A);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
.ld-chal-foot kbd{font:12px/1 var(--font-ui,system-ui,sans-serif);padding:2px 5px;border:1px solid var(--rule-2,#2A3A47);border-radius:var(--r-1,2px);color:var(--ink,#CDD5D8)}
@media (max-width:899px){
  .ld-chal-body{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:699px){
  .ld-chal-root{align-items:flex-end;padding:0}
  .ld-chal-card{width:100%;height:min(80vh,720px);max-height:calc(100% - var(--ld-top,120px));border-radius:var(--r-3,10px) var(--r-3,10px) 0 0;border-bottom:none;
    transform:translateY(16px);padding-bottom:env(safe-area-inset-bottom,0px)}
  .ld-chal-head{position:relative;padding:18px 8px 8px 16px}
  .ld-chal-head::before{content:"";position:absolute;left:50%;top:6px;width:32px;height:3px;margin-left:-16px;border-radius:2px;background:var(--rule-2,#2A3A47)}
  .ld-chal-title{font-size:20px}
  .ld-chal-body{padding:0 16px 20px}
  .ld-chal-foot{padding:10px 16px 12px}
  .ld-chal-foot kbd,.ld-chal-foot .ld-chal-keys{display:none}
}
@media (hover:none){.ld-chal-close{--ld-close:40px}}

/* ---- toasts: bottom-centre, above the lens strip / timeline, clear of the event feed */
.ld-chal-toasts{position:fixed;left:50%;bottom:calc(var(--ld-gap,12px) * 2 + var(--ld-lens-h,40px) + 32px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:1100;pointer-events:none;
  display:flex;flex-direction:column;align-items:center;width:min(380px,calc(100vw - 32px))}
body.ld-tl-open .ld-chal-toasts{bottom:calc(var(--ld-gap,12px) * 3 + var(--ld-tl-h,108px) + var(--ld-lens-h,40px) + 32px + env(safe-area-inset-bottom,0px))}
.ld-chal-toast{position:relative;display:flex;align-items:baseline;gap:10px;max-width:100%;padding:8px 14px 9px 12px;border-radius:var(--r-2,6px);
  color:var(--ink,#CDD5D8);font:14px/1.35 var(--font-ui,"IBM Plex Sans Condensed","IBM Plex Sans",system-ui,sans-serif);
  background:var(--hull-2,#131E28);border:1px solid var(--rule-2,#2A3A47);border-left:2px solid var(--accent,#E3A857);
  opacity:0;transform:translateY(6px);transition:opacity .16s ease,transform .16s cubic-bezier(.2,.7,.2,1)}
.ld-chal-toast.ld-chal-in{opacity:1;transform:none}
.ld-chal-toast.ld-chal-out{opacity:0;transform:none;transition:opacity .3s ease}
.ld-chal-toast .ld-chal-badge{display:none}
.ld-chal-kind{font-size:12.5px;color:var(--ink-2,#84929A)}
.ld-chal-ttitle{margin-top:1px;font-weight:600;font-size:14px;line-height:1.25;color:var(--ink,#CDD5D8)}
.ld-chal-tdesc{margin-top:1px;font-size:12.5px;color:var(--ink-2,#84929A)}
@media (max-width:699px){
  .ld-chal-toasts,body.ld-tl-open .ld-chal-toasts{bottom:calc(var(--ld-gap,12px) + 140px + env(safe-area-inset-bottom,0px))}
}
@media (prefers-reduced-motion:reduce){
  .ld-chal-root,.ld-chal-card,.ld-chal-toast,.ld-chal-bar i{transition:opacity .2s ease}
  .ld-chal-tile.ld-chal-fresh{animation:none!important}
}
`;

// 24x24 stroke glyphs drawn inside the hex badge.
const GLYPHS = {
  'first-split': 'M12 20v-7M12 13L7 6M12 13l5-7',
  apex: 'M5 7l7 12 7-12M9 7l3 5 3-5',
  dynasty: 'M12 4v16M8 7h8M7 12h10M8 17h8',
  'deep-time': 'M7 4h10M7 20h10M8 4c0 5 8 6 8 16M16 4c0 5-8 6-8 16',
  leviathan: 'M3 12c3-5 9-6 14-2l4-3v10l-4-3c-5 4-11 3-14-2zM8 11.5h.01',
  dart: 'M4 12h14M13 7l5 5-5 5M4 8h5M4 16h5',
  omnivore: 'M12 4a8 8 0 0 0 0 16M12 4a8 8 0 0 1 0 16M12 4v16',
  lantern: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1',
  'mass-extinction': 'M7 7l10 10M17 7L7 17',
  phoenix: 'M12 3c3 4 6 6 6 10a6 6 0 0 1-12 0c0-3 2-4 3-6 1 2 2 3 3 3 0-3-1-5 0-7z',
  hundred: 'M7 7h.01M12 7h.01M17 7h.01M7 12h.01M12 12h.01M17 12h.01M7 17h.01M12 17h.01M17 17h.01',
  monoculture: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
  garden: 'M12 20V9M12 14c-4 0-6-3-6-7 4 0 6 3 6 7zM12 11c4 0 6-3 6-7-4 0-6 3-6 7z',
  balance: 'M12 4v16M8 20h8M5 8h14M5 8l-2.5 6h5zM19 8l-2.5 6h5z',
  pacifist: 'M3 10c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0',
  'hands-off': 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M6 6l12 12',
  survivor: 'M12 3l7 3v6c0 5-3 8-7 9-4-1-7-4-7-9V6zM9 12l2 2 4-4',
  'arms-race': 'M4 9h13l-3-3M20 15H7l3 3',
  rebirth: 'M18.5 12a6.5 6.5 0 1 1-1.9-4.6M18.5 4.5v4h-4',
  secret: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5h.01',
};
const HEX = 'M12 1.2l9.35 5.4v10.8L12 22.8l-9.35-5.4V6.6z';

function badgeSvg(id) {
  const g = GLYPHS[id] || GLYPHS.secret;
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <path class="ld-chal-hex" d="${HEX}" stroke-width="1.1" stroke-opacity=".7"/>
    <path d="M12 3.4l7.45 4.3v8.6L12 20.6l-7.45-4.3V7.7z" stroke-width=".5" stroke-opacity=".35"/>
    <g transform="translate(12 12) scale(.5) translate(-12 -12)" stroke-width="2.6"><path d="${g}"/></g></svg>`;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tideOf = (tick) => Math.floor(tick / TIDE) + 1;

function injectStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = CSS;
  document.head.appendChild(st);
}

export function createChallengesPanel(container, challenges, { onClose } = {}) {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'ld-chal-root';
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = `
    <div class="ld-chal-scrim"></div>
    <section class="ld-chal-card" role="dialog" aria-modal="true" aria-labelledby="ld-chal-title">
      <header class="ld-chal-head">
        <svg class="ld-chal-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
          <path d="${HEX}"/><path d="M12 7l1.5 3.2 3.5.4-2.6 2.4.7 3.5L12 14.8 8.9 16.5l.7-3.5L7 10.6l3.5-.4z" fill="currentColor" fill-opacity=".25"/></svg>
        <div class="ld-chal-titles">
          <h2 class="ld-chal-title" id="ld-chal-title">Discoveries and challenges</h2>
          <div class="ld-chal-sub"></div>
        </div>
        <button class="ld-chal-close" type="button" aria-label="Close challenges" title="Close (A)">&times;</button>
      </header>
      <div class="ld-chal-body">
        <div class="ld-chal-sec">
          <div class="ld-chal-sechead"><h3>Discoveries</h3><span class="ld-chal-count" data-c="discovery"></span></div>
          <p class="ld-chal-note">Kept across every run.</p>
          <div class="ld-chal-grid" data-g="discovery"></div>
        </div>
        <div class="ld-chal-sec">
          <div class="ld-chal-sechead"><h3>Challenges</h3><span class="ld-chal-count" data-c="challenge"></span></div>
          <p class="ld-chal-note">Goals for this run only. Some ask you to hold back.</p>
          <div class="ld-chal-list" data-g="challenge"></div>
        </div>
      </div>
      <footer class="ld-chal-foot"><span>Challenges reset with each new sea.</span><span class="ld-chal-keys"><kbd>A</kbd> to toggle, <kbd>Esc</kbd> to close</span></footer>
    </section>`;
  root.inert = true;
  container.appendChild(root);
  const sub = root.querySelector('.ld-chal-sub');
  const nodes = new Map(); // id -> { el, sig }
  let visible = false;
  let lastRender = -Infinity;
  let lastWorld = null;
  const seenDone = new Set();
  let primed = false;

  const close = () => { api.hide(); onClose?.(); };
  root.querySelector('.ld-chal-close').addEventListener('click', close);
  root.querySelector('.ld-chal-scrim').addEventListener('click', close);

  const COMPACT = typeof matchMedia === 'function' ? matchMedia('(max-width: 1199px)') : { matches: false };
  window.addEventListener('ld:panel-open', (e) => {
    if (e.detail !== 'challenges' && visible && COMPACT.matches) api.hide();
  });
  window.addEventListener('keydown', (e) => {
    if (!visible || e.key !== 'Escape' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);

  function itemSig(it) {
    return `${it.done ? 1 : it.failed ? 2 : 0}|${Math.round(it.progress * 100)}|${it.doneAtTick}`;
  }

  function fill(el, it) {
    const secret = it.hidden && !it.done;
    el.className = `ld-chal-tile${it.category === 'challenge' ? ' ld-chal-row' : ''}${it.done ? ' ld-chal-done' : ''}${secret ? ' ld-chal-secret' : ''}${it.failed ? ' ld-chal-failed' : ''}`;
    if (it.done && primed && !seenDone.has(it.id)) el.classList.add('ld-chal-fresh');
    const pct = Math.round(it.progress * 100);
    const meta = it.failed ? `<div class="ld-chal-meta ld-chal-fail">${esc(it.failText || 'Failed this run.')}</div>`
      : it.done
      ? `<div class="ld-chal-meta">${it.category === 'challenge' ? 'Completed' : 'Discovered'}${it.doneAtTick != null ? ` in tide ${tideOf(it.doneAtTick)}` : ''}</div>`
      : `<div class="ld-chal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>`;
    const pctTag = it.category === 'challenge' ? `<span class="ld-chal-pct">${it.done ? '✓' : it.failed ? 'Failed' : pct + '%'}</span>` : '';
    el.innerHTML = `<div class="ld-chal-badge">${badgeSvg(secret ? 'secret' : it.id)}</div>
      <div class="ld-chal-txt">${pctTag}<div class="ld-chal-name">${secret ? 'Not yet found' : esc(it.title)}</div>
      <div class="ld-chal-desc">${esc(secret ? (it.hint || 'Not found yet.') : it.desc)}</div>${meta}</div>`;
    el.title = secret ? '' : `${it.title}: ${it.desc}`;
  }

  function render() {
    const list = challenges.list();
    const counts = { discovery: [0, 0], challenge: [0, 0] };
    for (const it of list) {
      counts[it.category][1]++;
      if (it.done) counts[it.category][0]++;
      let n = nodes.get(it.id);
      if (!n) {
        const el = document.createElement('div');
        root.querySelector(`[data-g="${it.category}"]`).appendChild(el);
        nodes.set(it.id, (n = { el, sig: '' }));
      }
      const sig = itemSig(it);
      if (sig !== n.sig) {
        // Animate width changes: update the bar in place when only progress moved.
        const bar = n.el.querySelector('.ld-chal-bar i');
        if (bar && !it.done && n.sig.startsWith('0|')) {
          const pct = Math.round(it.progress * 100);
          bar.style.width = pct + '%';
          bar.parentElement.setAttribute('aria-valuenow', String(pct));
          const p = n.el.querySelector('.ld-chal-pct'); if (p) p.textContent = pct + '%';
        } else fill(n.el, it);
        n.sig = sig;
      }
    }
    for (const it of list) if (it.done) seenDone.add(it.id);
    primed = true;
    for (const k of ['discovery', 'challenge']) {
      root.querySelector(`[data-c="${k}"]`).innerHTML = `<b>${counts[k][0]}</b> / ${counts[k][1]}`;
    }
    const tide = lastWorld ? `Tide ${tideOf(lastWorld.tick)}, ` : '';
    const t = `${tide}${counts.discovery[0]} discovered, ${counts.challenge[0]} completed`;
    if (sub.textContent !== t) sub.textContent = t;
  }

  const api = {
    update(world) {
      if (world) lastWorld = world;
      if (!visible) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastRender < THROTTLE_MS) return;
      lastRender = now;
      render();
    },
    show() {
      if (visible) return;
      visible = true;
      root.classList.add('ld-chal-open');
      root.setAttribute('aria-hidden', 'false');
      root.inert = false;
      document.body.classList.add('ld-chal-open');
      lastRender = -Infinity;
      render();
      window.dispatchEvent(new CustomEvent('ld:panel-open', { detail: 'challenges' }));
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.classList.remove('ld-chal-open');
      root.setAttribute('aria-hidden', 'true');
      if (root.contains(document.activeElement)) document.activeElement.blur();
      root.inert = true;
      document.body.classList.remove('ld-chal-open');
      for (const n of nodes.values()) n.el.classList.remove('ld-chal-fresh');
    },
    toggle() { visible ? api.hide() : api.show(); return visible; },
    get visible() { return visible; },
    destroy() { document.body.classList.remove('ld-chal-open'); root.remove(); },
    el: root,
  };
  return api;
}

export function createUnlockToaster(container, challenges, { duration = 4200 } = {}) {
  injectStyle();
  const host = document.createElement('div');
  host.className = 'ld-chal-toasts';
  host.setAttribute('role', 'status');
  host.setAttribute('aria-live', 'polite');
  container.appendChild(host);
  const queue = [];
  let showing = false;

  function next() {
    const u = queue.shift();
    if (!u) { showing = false; return; }
    showing = true;
    // Hurry along when a backlog builds up (e.g. several unlocks in one frame).
    const hold = queue.length >= 2 ? Math.max(1800, duration * 0.5) : duration;
    const el = document.createElement('div');
    const isC = u.category === 'challenge';
    el.className = `ld-chal-toast${isC ? ' ld-chal-c' : ''}`;
    el.innerHTML = `<div class="ld-chal-badge">${badgeSvg(u.id)}</div>
      <div><div class="ld-chal-kind">${isC ? 'Challenge complete' : 'New discovery'}</div>
      <div class="ld-chal-ttitle">${esc(u.title)}</div><div class="ld-chal-tdesc">${esc(u.desc)}</div></div>`;
    host.appendChild(el);
    void el.offsetWidth; // commit initial state so the slide-in transitions
    el.classList.add('ld-chal-in');
    setTimeout(() => {
      el.classList.add('ld-chal-out');
      setTimeout(() => { el.remove(); next(); }, 520);
    }, hold - 520);
  }

  return {
    update() {
      const fresh = challenges.drainUnlocked();
      if (fresh.length) queue.push(...fresh);
      if (!showing && queue.length) next();
    },
    get pending() { return queue.length + (showing ? 1 : 0); },
    destroy() { host.remove(); },
  };
}
