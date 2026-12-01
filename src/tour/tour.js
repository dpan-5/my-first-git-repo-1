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
    title: 'Welcome to the deep',
    text: 'Every glow is a living creature with a genome and a tiny brain. Here’s one of the liveliest — we’ve picked it out for you.',
    short: 'Every glow is a living creature with a genome and a tiny brain. Here’s a lively one.',
    target: 'creature',
  },
  {
    id: 'inspector',
    title: 'The Inspector',
    text: 'Its body, traits, energy and family tree live here. Click any creature to inspect it, or follow it with the camera.',
    short: 'Tap Inspect for its traits, energy and lineage — or tap any creature.',
    target: (phone) => pick(phone ? ['.hud .dock .tab[data-key="inspector"]', '.hud .dock'] : ['.panel-inspector:not(.is-empty)', '.panel-inspector', '.hud .dock']),
  },
  {
    id: 'speed',
    title: 'Time & food',
    text: 'Speed evolution up to 8× (keys 1–5, Space pauses). The Feed tool (F) lets you scatter plankton where you click.',
    short: 'Speed time up to 8×. Feed scatters plankton where you tap.',
    target: () => [q('.seg-speed'), q('[aria-label="Feed tool (F)"]')],
  },
  {
    id: 'env',
    title: 'Play god',
    text: 'Environment (E) holds the dials of the ocean — plankton, mutation, predators — and god powers: blooms, red tides, ice ages.',
    short: 'Env holds the ocean’s dials and god powers: blooms, red tides, ice ages.',
    target: () => q('[aria-label="Environment (E)"]'),
  },
  {
    id: 'chronicle',
    title: 'The Chronicle',
    text: 'A naturalist writes your world’s history as it happens — founders, new species, elegies for the extinct. Press J.',
    short: 'A naturalist writes your world’s history as it happens.',
    target: () => q('[aria-label="Chronicle (J)"]'),
  },
  {
    id: 'history',
    title: 'Deep time',
    text: 'The Tree of Life (T) maps every species that ever lived, the Field Guide (G) draws each one, and the Timeline (Y) lets you rewind and branch.',
    short: 'Tree of Life, Field Guide and Timeline: every species, drawn, and rewindable.',
    target: () => [q('[aria-label="Tree of Life (T)"]'), q('[aria-label="Field Guide (G)"]'), q('[aria-label^="Timeline"]')],
  },
  {
    id: 'cinema',
    title: 'Sit back',
    text: 'Press C for Cinema mode: a documentary director follows hunts, blooms and brand-new species. Enjoy the dive.',
    short: 'Tap Film for Cinema mode — a documentary director takes the camera.',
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
.ld-tour-root { position: fixed; inset: 0; z-index: 1050; pointer-events: none; font-family: var(--font, ui-sans-serif, system-ui, sans-serif); }
.ld-tour-vignette { position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity .6s ease;
  background: radial-gradient(130% 110% at 50% 50%, transparent 55%, rgba(0, 4, 12, .42) 100%); }
.ld-tour-root.is-on .ld-tour-vignette { opacity: 1; }
.ld-tour-ring { position: absolute; left: 0; top: 0; pointer-events: none; border-radius: 12px; opacity: 0;
  border: 1.5px solid var(--accent, #66e8ff);
  box-shadow: 0 0 0 4px rgba(102, 232, 255, .12), 0 0 22px 2px rgba(102, 232, 255, .35), inset 0 0 14px rgba(102, 232, 255, .18);
  transition: opacity .35s ease; will-change: transform, width, height; }
.ld-tour-ring.is-on { opacity: 1; animation: ld-tour-pulse 2.4s ease-in-out infinite; }
.ld-tour-ring.is-round { border-radius: 50%; }
@keyframes ld-tour-pulse { 0%, 100% { box-shadow: 0 0 0 4px rgba(102,232,255,.12), 0 0 22px 2px rgba(102,232,255,.35), inset 0 0 14px rgba(102,232,255,.18); }
  50% { box-shadow: 0 0 0 9px rgba(102,232,255,.04), 0 0 30px 6px rgba(102,232,255,.22), inset 0 0 14px rgba(102,232,255,.12); } }

.ld-tour-card { position: absolute; left: 0; top: 0; width: 304px; max-width: calc(100vw - 24px); pointer-events: auto;
  padding: 16px 16px 12px; border-radius: var(--r, 14px); color: var(--ink, #def1fb);
  background: var(--ld-panel-bg, linear-gradient(180deg, rgba(14, 32, 58, .86), rgba(5, 13, 30, .9)));
  border: var(--ld-panel-border, 1px solid rgba(130, 222, 255, .13));
  border-color: rgba(130, 222, 255, .28);
  box-shadow: var(--ld-panel-shadow, 0 18px 50px -18px rgba(0,0,0,.75)), 0 0 40px -12px rgba(102, 232, 255, .35);
  -webkit-backdrop-filter: var(--ld-panel-blur, blur(18px) saturate(150%)); backdrop-filter: var(--ld-panel-blur, blur(18px) saturate(150%));
  opacity: 0; transform: translateY(6px) scale(.98); transition: opacity .3s ease, transform .3s var(--ease, ease); }
.ld-tour-card.is-on { opacity: 1; transform: none; }
.ld-tour-card.is-swap { opacity: 0; transform: translateY(4px); transition-duration: .14s; }
.ld-tour-arrow { position: absolute; width: 14px; height: 14px; left: 0; top: 0; pointer-events: none;
  background: rgb(12, 28, 52); border: 1px solid rgba(130, 222, 255, .28); transform: rotate(45deg); }
.ld-tour-arrow[data-side="up"] { border-right: 0; border-bottom: 0; }
.ld-tour-arrow[data-side="down"] { border-left: 0; border-top: 0; background: rgb(6, 15, 33); }
.ld-tour-arrow[data-side="left"] { border-right: 0; border-top: 0; }
.ld-tour-arrow[data-side="right"] { border-left: 0; border-bottom: 0; }
.ld-tour-arrow[hidden] { display: none; }
.ld-tour-step { font: 600 10.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .16em; text-transform: uppercase; color: var(--accent-2, #45d9c4); margin: 0 0 7px; }
.ld-tour-title { margin: 0 0 6px; font-size: 16px; font-weight: 600; letter-spacing: .01em; }
.ld-tour-text { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--ink-2, #9db8cb); }
.ld-tour-foot { display: flex; align-items: center; gap: 8px; margin-top: 14px; }
.ld-tour-dots { display: flex; gap: 5px; flex: 1; }
.ld-tour-dot { width: 6px; height: 6px; border-radius: 50%; background: rgba(160, 210, 235, .22); transition: background .25s, width .25s; }
.ld-tour-dot.is-done { background: rgba(102, 232, 255, .45); }
.ld-tour-dot.is-cur { width: 16px; border-radius: 3px; background: var(--accent, #66e8ff); box-shadow: 0 0 8px rgba(102, 232, 255, .6); }
.ld-tour-btn { height: 32px; padding: 0 12px; border-radius: var(--r-sm, 9px); font: 500 12.5px/1 var(--font, system-ui, sans-serif);
  cursor: pointer; border: 1px solid transparent; background: transparent; color: var(--ink-3, #64819a); }
.ld-tour-btn:hover { color: var(--ink, #def1fb); }
.ld-tour-btn:focus-visible { outline: 2px solid var(--accent, #66e8ff); outline-offset: 2px; }
.ld-tour-next { color: #031420; font-weight: 600; background: linear-gradient(180deg, #7aeeff, #3fd3e6); border-color: rgba(160, 245, 255, .6);
  box-shadow: 0 0 18px -4px rgba(102, 232, 255, .7); }
.ld-tour-next:hover { color: #031420; filter: brightness(1.08); }
.ld-tour-kbd { font: 500 10px/1 var(--mono, ui-monospace, monospace); opacity: .6; margin-left: 6px; }
@media (max-width: 699px) {
  .ld-tour-card { width: auto; padding: 14px 14px 10px; }
  .ld-tour-title { font-size: 15px; }
  .ld-tour-text { font-size: 13.5px; }
  .ld-tour-btn { height: 40px; padding: 0 14px; }
  .ld-tour-kbd { display: none; }
}
@media (pointer: coarse) { .ld-tour-kbd { display: none; } }
@media (prefers-reduced-motion: reduce) {
  .ld-tour-ring.is-on { animation: none; }
  .ld-tour-card, .ld-tour-ring, .ld-tour-vignette, .ld-tour-dot { transition: none; }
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
    if (step.target === 'creature') {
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
      els.next.innerHTML = step.last ? 'Start diving' : 'Next<span class="ld-tour-kbd">→</span>';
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
    if (farewell) ui?.toast?.(phoneMq.matches ? 'Happy diving — the deep is yours' : 'Happy diving — press ? any time for shortcuts', 3200);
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

  function start() {
    clearTimeout(autoTimer);
    if (active) teardown();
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
    stop() { teardown(); },
    maybeAutoStart,
    get active() { return active; },
    get step() { return active ? STEPS[index].id : null; },
  };
}
