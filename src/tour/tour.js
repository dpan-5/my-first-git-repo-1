// Lumen Deep — gentle first-run tour (coach marks).
//
// const tour = createTour({ ui, renderer, getWorld, onSelect(creatureId) });
// tour.start()           begin at step 1 (restarts if already running)
// tour.stop()            end silently (no farewell)
// tour.active            true while a step is showing
// tour.maybeAutoStart()  once per browser (localStorage 'lumen-deep:toured'), ~2.5 s later;
//                        call it right after "Dive in" / resume.
//
// Pure DOM overlay: never dims or blocks the sim (only the card takes pointer events).
// Targets are looked up by aria-label / class each step; a missing or hidden target just
// centres the card. Keys while active: → / Enter = next, ← = back, Esc = skip
// (window capture listener, so the rest of the app never sees them).
// z-index 1050: above HUD, panels, cinema (950) and modals (1000), below toasts (1100).

const STORE_KEY = 'lumen-deep:toured';
const PHONE = '(max-width: 699px)';
const AUTO_DELAY = 2500;

const STEPS = [
  {
    id: 'welcome',
    title: 'Every light is a creature',
    text: 'Each one carries its own genome and a small neural brain. The ring marks one of the more active ones.',
    short: 'Each one carries its own genome and a small brain. The ring marks an active one.',
    target: 'creature',
  },
  {
    id: 'inspector',
    title: 'Inspector',
    text: 'Body, traits, energy and family tree of the selected creature. Click any creature to inspect it or follow it with the camera.',
    short: 'Inspect shows the selected creature’s traits, energy and lineage. Tap any creature to select it.',
    target: (phone) => pick(phone ? ['.hud .dock .tab[data-key="inspector"]', '.hud .dock'] : ['.panel-inspector:not(.is-empty)', '.panel-inspector', '.hud .dock']),
  },
  {
    id: 'speed',
    title: 'Time and food',
    text: 'Run time up to 8× with keys 1–5; Space pauses. The Feed tool (F) drops plankton where you click.',
    short: 'Run time up to 8×. Feed drops plankton where you tap.',
    target: () => [q('.seg-speed'), q('[aria-label="Feed tool (F)"]')],
  },
  {
    id: 'env',
    title: 'Environment',
    text: 'Environment (E) sets plankton, mutation and predation, and holds one-off interventions: blooms, red tides, ice ages.',
    short: 'Env sets the ocean’s conditions and holds interventions such as blooms and ice ages.',
    target: () => q('[aria-label="Environment (E)"]'),
  },
  {
    id: 'chronicle',
    title: 'Chronicle',
    text: 'A running natural history of this sea: founders, new species and extinctions. Press J to open it.',
    short: 'A running natural history of this sea.',
    target: () => q('[aria-label="Chronicle (J)"]'),
  },
  {
    id: 'history',
    title: 'History',
    text: 'The tree of life (T) maps every species so far, the field guide (G) draws each one, and the timeline (Y) rewinds and branches the run.',
    short: 'Tree of life, field guide and timeline: every species, drawn, with rewind.',
    target: () => [q('[aria-label="Tree of Life (T)"]'), q('[aria-label="Field Guide (G)"]'), q('[aria-label^="Timeline"]')],
  },
  {
    id: 'cinema',
    title: 'Cinema',
    text: 'Press C for cinema mode. The camera then follows hunts, blooms and new species on its own.',
    short: 'Film hands the camera to an automatic director.',
    target: () => q('[aria-label="Cinema mode (C)"]'),
    last: true,
  },
];

function q(sel) { try { return document.querySelector(sel); } catch { return null; } }
function pick(sels) { for (const s of sels) { const n = q(s); if (visibleRect(n)) return n; } return null; }

function visibleRect(node) {
  if (!node || !node.isConnected) return null;
  if (typeof node.checkVisibility === 'function' && !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  const r = node.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return null;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}

function union(rects) {
  const l = Math.min(...rects.map((r) => r.left)), t = Math.min(...rects.map((r) => r.top));
  const rr = Math.max(...rects.map((r) => r.right)), b = Math.max(...rects.map((r) => r.bottom));
  return { left: l, top: t, right: rr, bottom: b, width: rr - l, height: b - t };
}

const CSS = `
.ld-tour-root { position: fixed; inset: 0; z-index: 1050; pointer-events: none; font-family: var(--font-ui, "IBM Plex Sans Condensed", "IBM Plex Sans", system-ui, sans-serif); }
.ld-tour-vignette { display: none; }
.ld-tour-ring { position: absolute; left: 0; top: 0; pointer-events: none; border-radius: var(--r-2, 6px); opacity: 0;
  border: 1.5px solid var(--accent, #E3A857); transition: opacity .16s ease; will-change: transform, width, height; }
.ld-tour-ring.is-on { opacity: 1; }
.ld-tour-ring.is-round { border-radius: 50%; }

.ld-tour-card { position: absolute; left: 0; top: 0; width: 300px; max-width: calc(100vw - 24px); pointer-events: auto;
  padding: 16px 16px 12px; border-radius: var(--r-2, 6px); color: var(--ink, #CDD5D8);
  background: var(--hull-2, #131E28); border: 1px solid var(--rule-2, #2A3A47);
  box-shadow: var(--shadow-modal, 0 24px 64px rgba(0,0,0,.55));
  opacity: 0; transform: scale(.98); transition: opacity .18s ease, transform .18s cubic-bezier(.2,.7,.2,1); }
.ld-tour-card.is-on { opacity: 1; transform: none; }
.ld-tour-card.is-swap { opacity: 0; transform: none; transition-duration: .12s; }
.ld-tour-arrow { position: absolute; width: 12px; height: 12px; left: 0; top: 0; pointer-events: none;
  background: var(--hull-2, #131E28); border: 1px solid var(--rule-2, #2A3A47); transform: rotate(45deg); }
.ld-tour-arrow[data-side="up"] { border-right: 0; border-bottom: 0; }
.ld-tour-arrow[data-side="down"] { border-left: 0; border-top: 0; }
.ld-tour-arrow[data-side="left"] { border-right: 0; border-top: 0; }
.ld-tour-arrow[data-side="right"] { border-left: 0; border-bottom: 0; }
.ld-tour-arrow[hidden] { display: none; }
.ld-tour-step { font-size: 12.5px; line-height: 1; font-variant-numeric: tabular-nums; color: var(--ink-2, #84929A); margin: 0 0 8px; }
.ld-tour-title { margin: 0 0 6px; font-size: 17px; line-height: 1.25; font-weight: 600; color: var(--ink, #CDD5D8); }
.ld-tour-text { margin: 0; font-size: 14px; line-height: 1.5; color: var(--ink-2, #84929A); }
.ld-tour-foot { display: flex; align-items: center; gap: 8px; margin-top: 16px; }
.ld-tour-dots { display: flex; gap: 4px; flex: 1; }
.ld-tour-dot { width: 10px; height: 2px; border-radius: var(--r-1, 2px); background: var(--rule-2, #2A3A47); }
.ld-tour-dot.is-done { background: var(--ink-3, #4E5C65); }
.ld-tour-dot.is-cur { background: var(--accent, #E3A857); }
.ld-tour-btn { height: 30px; padding: 0 12px; border-radius: var(--r-1, 2px); font: 500 14px/1 var(--font-ui, system-ui, sans-serif);
  cursor: pointer; border: 1px solid transparent; background: transparent; color: var(--ink-2, #84929A); }
.ld-tour-btn:hover { color: var(--ink, #CDD5D8); }
.ld-tour-btn:focus-visible { outline: 2px solid var(--accent, #E3A857); outline-offset: 2px; }
.ld-tour-next { color: var(--accent-ink, #1A1206); font-weight: 600; background: var(--accent, #E3A857); border-color: var(--accent, #E3A857); }
.ld-tour-next:hover { color: var(--accent-ink, #1A1206); background: #EBB66B; }
.ld-tour-kbd { display: none; }
@media (max-width: 699px) {
  .ld-tour-card { width: auto; padding: 14px 14px 10px; }
  .ld-tour-title { font-size: 16px; }
  .ld-tour-btn { height: 40px; padding: 0 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .ld-tour-card, .ld-tour-ring { transition: none; }
}
`;

export function createTour({ ui, renderer, getWorld, onSelect } = {}) {
  const phoneMq = window.matchMedia ? window.matchMedia(PHONE) : { matches: false };
  const reduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  let root = null, card, arrow, rings = [], els = {};
  let index = -1, active = false, raf = 0, foldUntil = 0, autoTimer = 0, creatureId = null, lastSig = '';

  function ensureDom() {
    if (root) return;
    if (!document.getElementById('ld-tour-style')) {
      const st = document.createElement('style');
      st.id = 'ld-tour-style';
      st.textContent = CSS;
      document.head.append(st);
    }
    root = document.createElement('div');
    root.className = 'ld-tour-root';
    root.innerHTML = `
      <div class="ld-tour-vignette"></div>
      <div class="ld-tour-card" role="dialog" aria-live="polite" aria-labelledby="ld-tour-title">
        <div class="ld-tour-arrow" aria-hidden="true"></div>
        <p class="ld-tour-step"></p>
        <h2 class="ld-tour-title" id="ld-tour-title"></h2>
        <p class="ld-tour-text"></p>
        <div class="ld-tour-foot">
          <div class="ld-tour-dots" aria-hidden="true"></div>
          <button type="button" class="ld-tour-btn ld-tour-skip">Skip tour</button>
          <button type="button" class="ld-tour-btn ld-tour-next">Next</button>
        </div>
      </div>`;
    card = root.querySelector('.ld-tour-card');
    arrow = root.querySelector('.ld-tour-arrow');
    els = {
      step: root.querySelector('.ld-tour-step'), title: root.querySelector('.ld-tour-title'), text: root.querySelector('.ld-tour-text'),
      dots: root.querySelector('.ld-tour-dots'), next: root.querySelector('.ld-tour-next'), skip: root.querySelector('.ld-tour-skip'),
    };
    els.dots.innerHTML = STEPS.map(() => '<span class="ld-tour-dot"></span>').join('');
    els.next.addEventListener('click', next);
    els.skip.addEventListener('click', skip);
    // Clicks on the card must never reach the canvas / HUD under it.
    for (const t of ['pointerdown', 'pointerup', 'click', 'wheel']) card.addEventListener(t, (e) => e.stopPropagation());
  }

  function ringAt(i) {
    while (rings.length <= i) {
      const r = document.createElement('div');
      r.className = 'ld-tour-ring';
      root.insertBefore(r, card);
      rings.push(r);
    }
    return rings[i];
  }

  // ---- creature target (step 1)
  function liveliest() {
    const w = getWorld?.();
    let best = null;
    for (const c of w?.creatures || []) if (!best || c.energy > best.energy) best = c;
    return best;
  }
  function creatureRect() {
    const w = getWorld?.();
    let c = creatureId != null ? w?.creatures?.find((k) => k.id === creatureId) : null;
    if (!c) {                                            // eaten mid-tour: pick another
      c = liveliest();
      creatureId = c ? c.id : null;
      if (c) onSelect?.(c.id);
    }
    if (!c || !renderer?.worldToScreen) return null;
    const canvas = renderer.canvas || document.getElementById('view');
    const cr = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
    const p = renderer.worldToScreen(c.x, c.y);
    const zoom = renderer.camera?.zoom || 1;
    const rad = Math.max(16, Math.min(80, (c.radius || 6) * zoom * 1.9 + 8));
    const x = cr.left + p.x, y = cr.top + p.y;
    if (x < -rad || y < -rad || x > innerWidth + rad || y > innerHeight + rad) return null;
    return { left: x - rad, top: y - rad, right: x + rad, bottom: y + rad, width: rad * 2, height: rad * 2, round: true };
  }

  function targetRects(step) {
    if (step.target === 'creature') { const r = creatureRect(); return r ? [r] : []; }
    let t = null;
    try { t = step.target?.(phoneMq.matches); } catch { t = null; }
    const pad = 5;
    return (Array.isArray(t) ? t : [t]).map(visibleRect).filter(Boolean)
      .map((r) => ({ left: r.left - pad, top: r.top - pad, right: r.right + pad, bottom: r.bottom + pad, width: r.width + pad * 2, height: r.height + pad * 2 }));
  }

  // ---- layout
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // Slide the card sideways (keeping the arrow on the target) out from under toasts.
  const OBSTACLES = '.ld-chal-toast, .toast.show';
  function dodge(x, y, cw, ch, cx, W, M) {
    let obs = [];
    try { obs = [...document.querySelectorAll(OBSTACLES)].map(visibleRect).filter(Boolean); } catch { /* ignore */ }
    const hits = (px) => obs.some((o) => px < o.right + 8 && px + cw > o.left - 8 && y < o.bottom + 8 && y + ch > o.top - 8);
    if (!hits(x)) return x;
    const cands = [];
    for (const o of obs) cands.push(o.right + 10, o.left - 10 - cw);
    const ok = cands.map((px) => clamp(px, M, W - M - cw))
      .filter((px) => !hits(px) && cx >= px + 18 && cx <= px + cw - 18)
      .sort((a, b) => Math.abs(a - x) - Math.abs(b - x));
    return ok.length ? ok[0] : x;
  }
  function layout(force) {
    if (!active) return;
    const step = STEPS[index];
    const rects = targetRects(step);
    const phone = phoneMq.matches;
    const sig = rects.map((r) => `${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0}`).join(';') + `|${innerWidth}x${innerHeight}|${phone}|${card.offsetHeight}|${document.querySelectorAll(OBSTACLES).length}`;
    if (!force && sig === lastSig) return;
    lastSig = sig;

    rings.forEach((r, i) => { if (i >= rects.length) r.classList.remove('is-on'); });
    rects.forEach((r, i) => {
      const ring = ringAt(i);
      ring.style.transform = `translate(${r.left}px, ${r.top}px)`;
      ring.style.width = `${r.width}px`;
      ring.style.height = `${r.height}px`;
      ring.classList.toggle('is-round', !!r.round);
      ring.classList.add('is-on');
    });

    const W = innerWidth, H = innerHeight, M = 12, GAP = 14;
    const cw = card.offsetWidth, ch = card.offsetHeight;
    const tr = rects.length ? union(rects) : null;
    let x, y, side = null;

    if (phone) {
      // Docked full-width: above the bottom sheet, or under the top bar if that would cover the target.
      const dock = q('.hud .dock');
      const dr = visibleRect(dock);
      const bottomLimit = (dr ? dr.top : H) - 10;
      const topLimit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ld-top')) || 120;
      const left = 8;
      card.style.width = `${W - 16}px`;
      let yb = bottomLimit - ch;
      const coversTarget = tr && tr.bottom > yb - GAP && tr.top < bottomLimit;
      const targetIsBelow = tr && tr.top >= bottomLimit - 4;
      if (coversTarget && !targetIsBelow) {
        y = Math.max(topLimit, tr.bottom + GAP);
        if (y + ch > bottomLimit && tr.top - GAP - ch >= topLimit) y = tr.top - GAP - ch;
        if (y + ch > H - M) { y = topLimit; }
      } else y = Math.max(topLimit, yb);
      x = left;
      if (tr) side = (tr.top + tr.height / 2) < y ? 'up' : (tr.top + tr.height / 2) > y + ch ? 'down' : null;
    } else {
      card.style.width = '';
      if (!tr) {
        x = (W - cw) / 2; y = (H - ch) / 2;
      } else {
        const cx = tr.left + tr.width / 2, cy = tr.top + tr.height / 2;
        const fits = {
          below: tr.bottom + GAP + ch <= H - M,
          above: tr.top - GAP - ch >= M,
          right: tr.right + GAP + cw <= W - M,
          left: tr.left - GAP - cw >= M,
        };
        // Below for top-bar targets; beside (toward the middle) for panels, so the card never covers its neighbours.
        const order = tr.height > Math.min(140, H * 0.3)
          ? (cx > W / 2 ? ['left', 'right', 'below', 'above'] : ['right', 'left', 'below', 'above'])
          : ['below', 'above', 'right', 'left'];
        const where = order.find((k) => fits[k]);
        if (where === 'below' || where === 'above') {
          x = clamp(cx - cw / 2, M, W - M - cw);
          y = where === 'below' ? tr.bottom + GAP : tr.top - GAP - ch;
          side = where === 'below' ? 'up' : 'down';
          x = dodge(x, y, cw, ch, cx, W, M);
        } else if (where) {
          y = clamp(cy - ch / 2, M, H - M - ch);
          x = where === 'right' ? tr.right + GAP : tr.left - GAP - cw;
          side = where === 'right' ? 'left' : 'right';
        } else { x = (W - cw) / 2; y = (H - ch) / 2; }
      }
    }

    card.style.transform = '';
    card.style.left = `${Math.round(x)}px`;
    card.style.top = `${Math.round(y)}px`;

    if (side && tr) {
      const w = card.offsetWidth;
      const cx = tr.left + tr.width / 2, cy = tr.top + tr.height / 2;
      let ax, ay;
      if (side === 'up' || side === 'down') {
        ax = clamp(cx - x - 7, 16, w - 30);
        ay = side === 'up' ? -8 : ch - 7;
      } else {
        ay = clamp(cy - y - 7, 16, ch - 30);
        ax = side === 'left' ? -8 : w - 7;
      }
      arrow.hidden = false;
      arrow.dataset.side = side;
      arrow.style.left = `${Math.round(ax)}px`;
      arrow.style.top = `${Math.round(ay)}px`;
    } else arrow.hidden = true;
  }

  function loop() {
    raf = 0;
    if (!active) return;
    if (document.body.classList.contains('ld-cinema-on')) { finish(STEPS[index]?.last); return; }
    if (foldUntil && performance.now() < foldUntil) {
      const dock = q('.hud .dock.sheet-open');
      if (dock) { dock.querySelector('.sheet-grab')?.click(); foldUntil = 0; }
    } else foldUntil = 0;
    layout(false);
    raf = requestAnimationFrame(loop);
  }

  // ---- steps
  function show(i) {
    index = clamp(i, 0, STEPS.length - 1);
    const step = STEPS[index];
    const phone = phoneMq.matches;
    if (step.target === 'creature' && !selectedOnce) {
      // Only pick a creature the first time; never override the user's own (de)selection.
      selectedOnce = true;
      const c = liveliest();
      creatureId = c ? c.id : null;
      if (c) onSelect?.(c.id);
      // Phones: selecting pops the Inspector sheet open over the creature; fold it once.
      if (phone) foldUntil = performance.now() + 1200;
    }
    const paint = () => {
      els.step.textContent = `${index + 1} of ${STEPS.length}`;
      els.title.textContent = step.title;
      els.text.textContent = phone ? step.short : step.text;
      els.next.textContent = step.last ? 'Finish tour' : 'Next';
      els.skip.hidden = !!step.last;
      [...els.dots.children].forEach((d, k) => { d.classList.toggle('is-cur', k === index); d.classList.toggle('is-done', k < index); });
      layout(true);
      card.classList.remove('is-swap');
      card.classList.add('is-on');
    };
    if (card.classList.contains('is-on') && !reduced.matches) {
      card.classList.add('is-swap');
      setTimeout(() => { if (active) { paint(); requestAnimationFrame(() => layout(true)); } }, 140);
    } else { paint(); requestAnimationFrame(() => layout(true)); }
  }

  function next() { if (!active) return; if (STEPS[index].last) finish(true); else show(index + 1); }
  function back() { if (active && index > 0) show(index - 1); }
  function skip() { finish(false); }

  function finish(farewell) {
    markToured();
    teardown();
    if (farewell) ui?.toast?.(phoneMq.matches ? 'Tour finished' : 'Tour finished. Press ? for shortcuts', 3200);
  }

  function onKey(e) {
    if (!active || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    let handled = true;
    if (e.key === 'ArrowRight' || e.key === 'Enter') {
      // Enter on a focused non-tour button belongs to that button.
      if (e.key === 'Enter' && t instanceof HTMLButtonElement && !card.contains(t)) return;
      if (e.key === 'Enter' && t instanceof HTMLButtonElement && card.contains(t)) { handled = false; } // native click
      else next();
    } else if (e.key === 'ArrowLeft') back();
    else if (e.key === 'Escape') skip();
    else handled = false;
    if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  const onResize = () => { lastSig = ''; };

  function markToured() { try { localStorage.setItem(STORE_KEY, '1'); } catch { /* storage blocked */ } }
  function toured() { try { return localStorage.getItem(STORE_KEY) === '1'; } catch { return false; } }

  function teardown() {
    active = false;
    clearTimeout(autoTimer);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    if (!root) return;
    const r = root;
    r.classList.remove('is-on');
    card.classList.remove('is-on', 'is-swap');
    rings.forEach((x) => x.classList.remove('is-on'));
    setTimeout(() => { if (!active && r.isConnected) r.remove(); }, reduced.matches ? 0 : 400);
  }

  // Opening any panel ends the tour, so the card never covers the panel or eats its Esc.
  function onPanelOpen(e) { if (active && e.detail !== 'inspector') teardown(); }
  let selectedOnce = false;

  function start() {
    clearTimeout(autoTimer);
    if (active) teardown();
    selectedOnce = false;
    window.addEventListener('ld:panel-open', onPanelOpen);
    ensureDom();
    if (!root.isConnected) document.body.append(root);
    active = true;
    lastSig = '';
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    requestAnimationFrame(() => root.classList.add('is-on'));
    show(0);
    if (!raf) raf = requestAnimationFrame(loop);
  }

  function maybeAutoStart(delay = AUTO_DELAY) {
    if (toured() || active) return false;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      // Don't interrupt cinema; try again a little later.
      if (document.body.classList.contains('ld-cinema-on')) { maybeAutoStart(4000); return; }
      if (!toured()) start();
    }, delay);
    return true;
  }

  return {
    start,
    stop() { teardown(); window.removeEventListener('ld:panel-open', onPanelOpen); },
    maybeAutoStart,
    get active() { return active; },
    get step() { return active ? STEPS[index].id : null; },
  };
}
