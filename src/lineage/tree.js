// Lumen Deep — Tree of Life view.
// Self-contained: builds its own modal overlay + <style>, renders the phylogeny on a canvas.
//
//   const tree = createTreeView(document.body, { onSelectSpecies(id) {} , onClose() {} });
//   tree.update(world);        // call every frame or so; re-layout is throttled (~2x/sec)
//   tree.setSelected(id|null); tree.show(); tree.hide(); tree.toggle(); tree.visible; tree.destroy();

const STYLE_ID = 'ld-tree-style';
const LAYOUT_INTERVAL = 500; // ms between re-layouts
const COLLAPSE_START = 180; // start collapsing tiny extinct lineages above this many species
const COLLAPSE_TARGET = 400; // keep raising the threshold until visible species <= this
const COLLAPSE_LEVELS = [3, 6, 12, 25, 50];

const CSS = `
.ld-tree-root{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;
  padding:max(12px,3vh) max(12px,3vw);background:rgba(1,6,12,.55);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);
  opacity:0;visibility:hidden;pointer-events:none;transition:opacity .25s ease,visibility 0s .25s;font:13px/1.35 var(--font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);color:#cfeff0}
.ld-tree-root.ld-tree-open{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .25s ease}
.ld-tree-panel{position:relative;display:flex;flex-direction:column;width:100%;height:100%;max-width:1600px;min-height:0;
  background:var(--ld-panel-bg,linear-gradient(180deg,rgba(14,32,58,.80),rgba(5,13,30,.86)));border:var(--ld-panel-border,1px solid rgba(130,222,255,.13));border-radius:var(--r,14px);
  backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));-webkit-backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));
  box-shadow:var(--ld-panel-shadow,0 20px 80px rgba(0,0,0,.6));
  overflow:hidden;transform:translateY(8px) scale(.985);transition:transform .25s ease}
.ld-tree-open .ld-tree-panel{transform:none}
.ld-tree-panel:focus{outline:none}
.ld-tree-header{display:flex;align-items:center;gap:14px;min-height:var(--ld-head-h,48px);padding:8px 8px 8px 16px;border-bottom:1px solid rgba(130,222,255,.10)}
.ld-tree-title{margin:0;display:flex;align-items:center;gap:10px;font-size:11.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink-2,#9db8cb);white-space:nowrap}
.ld-tree-title::before{content:"";width:7px;height:7px;border-radius:50%;background:#7ff7e6;box-shadow:0 0 10px rgba(110,250,230,.8)}
.ld-tree-stats{flex:1;min-width:0;color:rgba(170,225,225,.7);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.ld-tree-stats b{color:#dffdfa;font-weight:600}
.ld-tree-btn{appearance:none;border:1px solid var(--line-2,rgba(130,222,255,.26));background:rgba(130,222,255,.06);color:var(--ink-2,#9db8cb);border-radius:var(--r-sm,9px);
  height:var(--ld-close,32px);min-width:var(--ld-close,32px);padding:0 12px;font:inherit;font-size:12px;cursor:pointer;transition:background .15s,border-color .15s,color .15s}
.ld-tree-btn:hover{background:rgba(130,222,255,.14);border-color:rgba(130,222,255,.45);color:#def1fb}
.ld-tree-btn:focus-visible{outline:2px solid rgba(102,232,255,.7);outline-offset:2px}
.ld-tree-close{width:var(--ld-close,32px);font:18px/1 system-ui,sans-serif;padding:0}
.ld-tree-stage{position:relative;flex:1;min-height:0;overflow:hidden}
.ld-tree-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab}
.ld-tree-canvas.ld-tree-dragging{cursor:grabbing}
.ld-tree-canvas.ld-tree-pointing{cursor:pointer}
.ld-tree-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:rgba(160,220,220,.55);font-style:italic;pointer-events:none}
.ld-tree-tip{position:absolute;left:0;top:0;z-index:2;pointer-events:none;min-width:150px;max-width:240px;padding:8px 10px;border-radius:9px;
  background:rgba(4,18,28,.92);border:1px solid rgba(90,230,220,.3);box-shadow:0 6px 24px rgba(0,0,0,.5),0 0 18px rgba(60,220,210,.12);
  font-size:12px;opacity:0;transition:opacity .12s;white-space:nowrap}
.ld-tree-tip.ld-tree-show{opacity:1}
.ld-tree-tip-name{font-style:italic;font-size:14px;font-weight:500;margin-bottom:4px;white-space:normal}
.ld-tree-tip-row{display:flex;justify-content:space-between;gap:12px;color:rgba(180,225,225,.75);font-variant-numeric:tabular-nums}
.ld-tree-tip-row span:last-child{color:#e4fffb}
.ld-tree-tip-diet{height:4px;margin-top:6px;border-radius:2px;background:linear-gradient(90deg,#5fe3a1,#f0c05a 50%,#ff5f6d);position:relative}
.ld-tree-tip-diet i{position:absolute;top:-3px;width:2px;height:10px;margin-left:-1px;background:#fff;border-radius:1px;box-shadow:0 0 4px #fff}
.ld-tree-tip-hint{margin-top:6px;color:rgba(140,210,210,.5);font-size:11px}
.ld-tree-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;padding:8px 18px 10px;border-top:1px solid rgba(90,230,220,.14);
  color:rgba(170,225,225,.7);font-size:11.5px}
.ld-tree-key{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.ld-tree-sw-live{width:9px;height:9px;border-radius:50%;background:#7ff7e6;box-shadow:0 0 8px 2px rgba(110,250,230,.7)}
.ld-tree-sw-dead{color:rgba(190,220,220,.55);font-size:13px;line-height:1}
.ld-tree-sw-thick{display:inline-flex;align-items:center;gap:3px}
.ld-tree-sw-thick i{display:block;width:14px;border-radius:3px;background:rgba(127,247,230,.8)}
.ld-tree-sw-hue{width:42px;height:6px;border-radius:3px;background:linear-gradient(90deg,hsl(0,70%,60%),hsl(60,70%,60%),hsl(120,70%,60%),hsl(180,70%,60%),hsl(240,70%,60%),hsl(300,70%,60%),hsl(360,70%,60%))}
.ld-tree-help{margin-left:auto;color:rgba(140,210,210,.5);white-space:nowrap}
@media (max-width:640px){
  .ld-tree-root{padding:8px}
  .ld-tree-header{gap:8px;padding:10px 10px 8px 14px;flex-wrap:wrap}
  .ld-tree-title{font-size:13px}
  .ld-tree-stats{order:3;flex-basis:100%;font-size:11px}
  .ld-tree-actions{margin-left:auto}
  .ld-tree-legend{gap:4px 12px;padding:7px 12px 9px;font-size:11px}
  .ld-tree-help{margin-left:0;flex-basis:100%;white-space:normal}
  .ld-tree-key-hue{display:none}
}
@media (prefers-reduced-motion:reduce){.ld-tree-root,.ld-tree-panel{transition:none}}
`;

let styleRefs = 0;
function injectStyle() {
  styleRefs++;
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}
function releaseStyle() {
  if (--styleRefs <= 0) {
    styleRefs = 0;
    document.getElementById(STYLE_ID)?.remove();
  }
}

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function fmtTick(t) {
  t = Math.round(t);
  if (Math.abs(t) >= 1e6) return (t / 1e6).toFixed(t % 1e6 === 0 ? 0 : 1) + 'M';
  if (Math.abs(t) >= 1e3) return (t / 1e3).toFixed(t % 1e3 === 0 ? 0 : 1) + 'k';
  return String(t);
}

function dietLabel(d) {
  if (d == null || !isFinite(d)) return 'unknown';
  if (d < 0.25) return 'grazer';
  if (d < 0.45) return 'omnivore (grazing)';
  if (d < 0.6) return 'omnivore';
  if (d < 0.8) return 'omnivore (hunting)';
  return 'predator';
}

function niceStep(span, targetCount) {
  const raw = span / Math.max(1, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createTreeView(container, { onSelectSpecies, onClose } = {}) {
  injectStyle();

  // ---------- DOM ----------
  const root = el('div', 'ld-tree-root');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Tree of Life');
  root.setAttribute('aria-hidden', 'true');
  root.inert = true;
  const panel = el('div', 'ld-tree-panel');
  panel.tabIndex = -1;
  const header = el('div', 'ld-tree-header');
  const title = el('h2', 'ld-tree-title', 'Tree of Life');
  const stats = el('div', 'ld-tree-stats');
  const actions = el('div', 'ld-tree-actions');
  const fitBtn = el('button', 'ld-tree-btn', 'Fit');
  fitBtn.type = 'button';
  fitBtn.title = 'Fit whole history (double-click)';
  fitBtn.setAttribute('aria-label', 'Fit whole history');
  const closeBtn = el('button', 'ld-tree-btn ld-tree-close', '&times;');
  closeBtn.type = 'button';
  closeBtn.title = 'Close (Esc)';
  closeBtn.setAttribute('aria-label', 'Close tree of life');
  actions.style.display = 'flex';
  actions.style.gap = '8px';
  actions.append(fitBtn, closeBtn);
  header.append(title, stats, actions);

  const stage = el('div', 'ld-tree-stage');
  const canvas = el('canvas', 'ld-tree-canvas');
  const tip = el('div', 'ld-tree-tip');
  const empty = el('div', 'ld-tree-empty', 'No species yet — the abyss is waiting.');
  stage.append(canvas, tip, empty);

  const legend = el(
    'div',
    'ld-tree-legend',
    `<span class="ld-tree-key"><span class="ld-tree-sw-live"></span>living</span>` +
      `<span class="ld-tree-key"><span class="ld-tree-sw-dead">&dagger;</span>extinct</span>` +
      `<span class="ld-tree-key"><span class="ld-tree-sw-thick"><i style="height:1px"></i><i style="height:3px"></i><i style="height:6px"></i></span>&radic;peak population</span>` +
      `<span class="ld-tree-key ld-tree-key-hue"><span class="ld-tree-sw-hue"></span>species hue</span>` +
      `<span class="ld-tree-help">wheel / pinch: zoom time &middot; drag: pan &middot; click: select</span>`
  );
  panel.append(header, stage, legend);
  root.append(panel);
  container.appendChild(root);

  const ctx = canvas.getContext('2d');

  // ---------- state ----------
  let visible = false;
  let world = null;
  let dirty = true;
  let lastLayout = -Infinity;
  let selectedId = null;
  let hoverId = null;
  let raf = 0;
  let lastFrame = 0;
  let destroyed = false;

  const nodes = new Map(); // id -> layout node (persists across layouts for animation)
  let order = []; // visible nodes in row order
  let rowCount = 0;
  let tMin = 0; // earliest bornTick
  let nowTick = 0; // target "now"
  let nowShown = 0; // eased "now"
  let maxWeight = 1;
  let collapsedCount = 0;
  let collapseLevel = 0;

  // view: time window [t0,t1]; fitX means auto-follow full range.
  const view = { t0: 0, t1: 1, fitX: true, scrollY: 0 };
  let W = 0, H = 0, dpr = 1;

  // ---------- layout ----------
  function relayout() {
    lastLayout = performance.now();
    dirty = false;
    const map = world && world.species;
    nowTick = world ? world.tick || 0 : 0;
    if (!map || map.size === 0) {
      order = [];
      rowCount = 0;
      nodes.clear();
      updateStats(0, 0, 0);
      empty.style.display = 'flex';
      return;
    }
    empty.style.display = 'none';

    // children lists
    const kids = new Map();
    const roots = [];
    tMin = Infinity;
    for (const sp of map.values()) {
      if (sp.bornTick < tMin) tMin = sp.bornTick;
      const pid = sp.parentId;
      if (pid != null && map.has(pid) && pid !== sp.id) {
        let a = kids.get(pid);
        if (!a) kids.set(pid, (a = []));
        a.push(sp);
      } else roots.push(sp);
    }
    if (!isFinite(tMin)) tMin = 0;
    if (nowTick <= tMin) nowTick = tMin + 1;

    // collapse tiny extinct lineages if the tree is big
    let hidden = null;
    collapseLevel = 0;
    if (map.size > COLLAPSE_START) {
      for (const lvl of COLLAPSE_LEVELS) {
        hidden = new Set();
        const prunable = (sp) => {
          let all = sp.extinctTick != null && (sp.peak || 0) < lvl;
          const ks = kids.get(sp.id);
          if (ks) for (const k of ks) if (!prunable(k)) all = false;
          if (all) hidden.add(sp.id);
          return all;
        };
        for (const r of roots) prunable(r);
        collapseLevel = lvl;
        if (map.size - hidden.size <= COLLAPSE_TARGET) break;
      }
    }
    collapsedCount = hidden ? hidden.size : 0;

    // DFS ordering: children alternate below/above parent, latest-born nearest -> no crossings
    const rows = [];
    const place = (sp) => {
      const ks = (kids.get(sp.id) || []).filter((k) => !hidden || !hidden.has(k.id));
      ks.sort((a, b) => b.bornTick - a.bornTick || b.id - a.id);
      const above = [], below = [];
      ks.forEach((k, i) => (i % 2 === 0 ? below : above).push(k));
      for (let i = above.length - 1; i >= 0; i--) place(above[i]);
      rows.push(sp);
      for (const k of below) place(k);
    };
    const vroots = roots.filter((r) => !hidden || !hidden.has(r.id));
    vroots.sort((a, b) => a.bornTick - b.bornTick || a.id - b.id);
    for (const r of vroots) place(r);

    // sync persistent nodes
    const seen = new Set();
    maxWeight = 1;
    let living = 0;
    order = rows.map((sp, i) => {
      seen.add(sp.id);
      let n = nodes.get(sp.id);
      if (!n) {
        const p = sp.parentId != null ? nodes.get(sp.parentId) : null;
        n = { id: sp.id, y: p ? p.y : i, a: 0 };
        nodes.set(sp.id, n);
      }
      n.row = i;
      n.name = sp.name || `Species ${sp.id}`;
      n.hue = sp.hue ?? 180;
      n.parentId = sp.parentId != null && map.has(sp.parentId) ? sp.parentId : null;
      n.born = sp.bornTick;
      n.extinct = sp.extinctTick;
      n.count = sp.count || 0;
      n.peak = Math.max(sp.peak || 0, n.count);
      n.diet = sp.diet;
      n.alive = sp.extinctTick == null;
      n.kids = (kids.get(sp.id) || []).length;
      if (n.alive) living++;
      if (n.peak > maxWeight) maxWeight = n.peak;
      return n;
    });
    for (const id of nodes.keys()) if (!seen.has(id)) nodes.delete(id);
    rowCount = order.length;
    updateStats(map.size, living, map.size - living);
  }

  function updateStats(total, living, extinct) {
    let s = `<b>${total}</b> species &middot; <b>${living}</b> living &middot; <b>${extinct}</b> extinct`;
    if (collapsedCount) s += ` &middot; ${collapsedCount} minor (peak&lt;${collapseLevel}) hidden`;
    s += ` &middot; t=${fmtTick(nowTick)}`;
    stats.innerHTML = s;
  }

  // ---------- geometry ----------
  const PAD_L = 18, AXIS_H = 24, PAD_T = 14;
  const labelRoom = () => (rowH() >= 8.5 ? clamp(W * 0.2, 100, 170) : clamp(W * 0.06, 36, 60));
  const plotL = () => PAD_L;
  const plotR = () => W - labelRoom();
  const rowH = () => {
    const avail = H - AXIS_H - PAD_T * 2;
    return clamp(avail / Math.max(1, rowCount), 4, 26);
  };
  const contentH = () => rowCount * rowH();
  function baseY() {
    const avail = H - AXIS_H - PAD_T * 2;
    const ch = contentH();
    if (ch <= avail) return PAD_T + (avail - ch) / 2;
    return PAD_T - view.scrollY;
  }
  function clampScroll() {
    const avail = H - AXIS_H - PAD_T * 2;
    view.scrollY = clamp(view.scrollY, 0, Math.max(0, contentH() - avail));
  }
  const tx = (t) => plotL() + ((t - view.t0) / (view.t1 - view.t0)) * (plotR() - plotL());
  const xt = (x) => view.t0 + ((x - plotL()) / (plotR() - plotL())) * (view.t1 - view.t0);
  const rowY = (r) => baseY() + (r + 0.5) * rowH();

  function fullRange() {
    const span = Math.max(30, nowShown - tMin);
    return [tMin - span * 0.01, tMin + span * 1.0];
  }
  function fit() {
    view.fitX = true;
    view.scrollY = 0;
    [view.t0, view.t1] = fullRange();
  }
  function clampView() {
    const [f0, f1] = fullRange();
    const full = f1 - f0;
    let span = clamp(view.t1 - view.t0, Math.min(40, full), full);
    let t0 = clamp(view.t0, f0, f1 - span);
    view.t0 = t0;
    view.t1 = t0 + span;
    if (span >= full - 1e-6) view.fitX = true;
  }

  function resize() {
    const r = stage.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    clampScroll();
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { resize(); }) : null;
  ro?.observe(stage);

  // ---------- drawing ----------
  function lineageSet(id) {
    const s = new Set();
    if (id == null) return s;
    let n = nodes.get(id);
    while (n && !s.has(n.id)) {
      s.add(n.id);
      n = n.parentId != null ? nodes.get(n.parentId) : null;
    }
    return s;
  }

  function frame(now) {
    raf = 0;
    if (!visible || destroyed) return;
    const dt = Math.min(0.1, (now - (lastFrame || now)) / 1000);
    lastFrame = now;
    if (dirty && now - lastLayout >= LAYOUT_INTERVAL) relayout();

    // ease
    const k = 1 - Math.exp(-dt * 7);
    for (const n of order) {
      n.y += (n.row - n.y) * k;
      n.a += (1 - n.a) * k;
    }
    nowShown += (nowTick - nowShown) * (nowShown === 0 ? 1 : k);
    if (view.fitX) [view.t0, view.t1] = fullRange();
    else clampView();
    clampScroll();
    draw(now / 1000);
    raf = requestAnimationFrame(frame);
  }

  function draw(time) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!rowCount) return;
    const rh = rowH();
    const L = plotL(), R = plotR();
    const axisY = H - AXIS_H;

    // time grid
    const span = view.t1 - view.t0;
    const step = niceStep(span, Math.max(2, Math.floor((R - L) / 110)));
    ctx.font = '10.5px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (let t = Math.ceil(view.t0 / step) * step; t <= view.t1; t += step) {
      const x = Math.round(tx(t)) + 0.5;
      if (x < L - 1 || x > R + 1) continue;
      ctx.strokeStyle = 'rgba(90,230,220,0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, axisY);
      ctx.stroke();
      if (Math.abs(x - tx(nowShown)) < 34) continue;
      ctx.fillStyle = 'rgba(150,215,215,0.5)';
      ctx.fillText(fmtTick(t), x, axisY + AXIS_H / 2);
    }
    ctx.strokeStyle = 'rgba(90,230,220,0.22)';
    ctx.beginPath();
    ctx.moveTo(0, axisY + 0.5);
    ctx.lineTo(W, axisY + 0.5);
    ctx.stroke();

    // "now" line
    const nowX = tx(nowShown);
    if (nowX >= L - 2 && nowX <= W) {
      const g = ctx.createLinearGradient(0, 0, 0, axisY);
      g.addColorStop(0, 'rgba(120,255,240,0)');
      g.addColorStop(0.5, 'rgba(120,255,240,0.28)');
      g.addColorStop(1, 'rgba(120,255,240,0.05)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.lineDashOffset = -time * 12;
      ctx.beginPath();
      ctx.moveTo(Math.round(nowX) + 0.5, 0);
      ctx.lineTo(Math.round(nowX) + 0.5, axisY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(160,255,245,0.75)';
      ctx.textAlign = 'left';
      ctx.fillText('now', Math.min(nowX + 4, W - 24), axisY + AXIS_H / 2);
    }

    // clip plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, axisY);
    ctx.clip();

    const focusId = hoverId ?? selectedId;
    const focus = lineageSet(focusId);
    const selLine = lineageSet(selectedId);
    const hasFocus = focus.size > 0;
    const by = baseY();
    const yOf = (n) => by + (n.y + 0.5) * rh;
    const maxW = clamp(rh * 0.7, 1.5, 9);
    const wOf = (n) => clamp((Math.sqrt(n.peak) / Math.sqrt(maxWeight)) * maxW, 1, maxW);
    const top = -rh, bottom = axisY + rh;

    // pass 1: connectors + branches
    ctx.lineCap = 'round';
    for (const n of order) {
      const y = yOf(n);
      const end = n.alive ? nowShown : n.extinct;
      const x0 = tx(n.born), x1 = tx(end);
      const p = n.parentId != null ? nodes.get(n.parentId) : null;
      const py = p ? yOf(p) : y;
      if (Math.max(y, py) < top || Math.min(y, py) > bottom) continue;
      if (x1 < -10 || x0 > W + 10) continue;
      const inFocus = focus.has(n.id);
      const dim = hasFocus && !inFocus && !selLine.has(n.id) ? 0.45 : 1;
      const baseA = (n.alive ? 1 : 0.42) * n.a * dim;
      const col = (l, a) => `hsla(${n.hue},70%,${l}%,${a})`;

      if (p) {
        ctx.strokeStyle = col(60, (inFocus ? 0.85 : 0.45) * n.a * dim);
        ctx.lineWidth = inFocus ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(x0, py);
        ctx.lineTo(x0, y);
        ctx.stroke();
      }
      const w = wOf(n);
      if (n.alive || inFocus) {
        ctx.shadowColor = col(60, 0.8);
        ctx.shadowBlur = inFocus ? 12 : 6;
      }
      ctx.strokeStyle = col(inFocus ? 70 : 60, inFocus ? Math.max(baseA, 0.95) : baseA);
      ctx.lineWidth = w + (inFocus ? 1 : 0);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(Math.max(x0 + 0.5, x1), y);
      ctx.stroke();
      ctx.shadowBlur = 0;
      // origin node
      if (p) {
        ctx.fillStyle = col(70, 0.8 * n.a * dim);
        ctx.beginPath();
        ctx.arc(x0, py, Math.min(2.2, 0.8 + rh * 0.08), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // pass 2: tips + labels
    const labelFont = `italic ${clamp(rh * 0.62, 9.5, 12.5)}px Georgia, "Iowan Old Style", serif`;
    const showAllLabels = rh >= 12;
    const showLiveLabels = rh >= 8.5;
    for (const n of order) {
      const y = yOf(n);
      if (y < top || y > bottom) continue;
      const end = n.alive ? nowShown : n.extinct;
      const x1 = tx(end);
      if (x1 < -40 || x1 > W + 40) continue;
      const inFocus = focus.has(n.id);
      const isSel = n.id === selectedId;
      const dim = hasFocus && !inFocus && !selLine.has(n.id) ? 0.45 : 1;
      let lx = x1 + 6;
      if (n.alive) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 2.4 + n.id * 1.7);
        const r = clamp(1.6 + Math.sqrt(n.count) * 0.55, 2, Math.max(2.5, rh * 0.45 + 1.5));
        const glow = ctx.createRadialGradient(x1, y, 0, x1, y, r * 3.2);
        glow.addColorStop(0, `hsla(${n.hue},90%,75%,${(0.55 + 0.25 * pulse) * n.a * dim})`);
        glow.addColorStop(1, `hsla(${n.hue},90%,60%,0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x1, y, r * 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `hsla(${n.hue},80%,${82 + 10 * pulse}%,${n.a * dim})`;
        ctx.beginPath();
        ctx.arc(x1, y, r, 0, Math.PI * 2);
        ctx.fill();
        lx = x1 + r + 5;
      } else {
        ctx.fillStyle = `hsla(${n.hue},25%,75%,${(inFocus ? 0.9 : 0.5) * n.a * dim})`;
        ctx.font = `${clamp(rh * 0.7, 8, 12)}px system-ui, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('†', x1 + 2, y + 0.5);
        lx = x1 + 10;
      }
      if (isSel) {
        ctx.strokeStyle = 'rgba(220,255,250,0.9)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x1, y, Math.max(5, rh * 0.45 + 3), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (inFocus || isSel || showAllLabels || (showLiveLabels && n.alive)) {
        ctx.font = labelFont;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const a = (n.alive ? 0.92 : 0.5) * n.a * dim;
        ctx.fillStyle = `hsla(${n.hue},65%,${inFocus || isSel ? 85 : 72}%,${inFocus || isSel ? 1 : a})`;
        ctx.fillText(fitText(n.name, W - 6 - lx), lx, y + 0.5);
      }
    }
    ctx.restore();

    // vertical scroll hint
    const avail = H - AXIS_H - PAD_T * 2;
    const ch = contentH();
    if (ch > avail + 1) {
      const trackH = axisY - 12;
      const thumbH = Math.max(24, (avail / ch) * trackH);
      const ty = 6 + (view.scrollY / (ch - avail)) * (trackH - thumbH);
      ctx.fillStyle = 'rgba(90,230,220,0.25)';
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(W - 5, ty, 3, thumbH, 2) : ctx.rect(W - 5, ty, 3, thumbH);
      ctx.fill();
    }
  }

  const fitCache = new Map();
  function fitText(s, maxW) {
    if (maxW <= 12) return '';
    const key = ctx.font + '|' + s;
    let full = fitCache.get(key);
    if (full == null) {
      if (fitCache.size > 4000) fitCache.clear();
      fitCache.set(key, (full = ctx.measureText(s).width));
    }
    if (full <= maxW) return s;
    let lo = 0, hi = s.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(s.slice(0, mid) + '\u2026').width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return lo ? s.slice(0, lo) + '\u2026' : '';
  }

  // ---------- hit testing & tooltip ----------
  function hitTest(px, py) {
    if (!rowCount || py > H - AXIS_H) return null;
    const rh = rowH();
    const by = baseY();
    let best = null, bestD = Infinity;
    const tol = Math.max(6, rh * 0.5);
    for (const n of order) {
      const y = by + (n.y + 0.5) * rh;
      const dy = Math.abs(py - y);
      if (dy > tol) continue;
      const x0 = tx(n.born), x1 = tx(n.alive ? nowShown : n.extinct);
      // extend hit area over the label/tip a bit
      const dx = px < x0 - 4 ? x0 - px : px > x1 + (n.alive ? 14 : 12) ? px - x1 : 0;
      if (dx > 0) continue;
      if (dy < bestD) {
        bestD = dy;
        best = n;
      }
    }
    return best;
  }

  function showTip(n, px, py) {
    if (!n) {
      tip.classList.remove('ld-tree-show');
      return;
    }
    const life = (n.alive ? nowTick : n.extinct) - n.born;
    const diet = n.diet != null && isFinite(n.diet) ? clamp(n.diet, 0, 1) : null;
    tip.innerHTML =
      `<div class="ld-tree-tip-name" style="color:hsl(${n.hue},70%,72%)">${escapeHtml(n.name)}</div>` +
      `<div class="ld-tree-tip-row"><span>born</span><span>t ${fmtTick(n.born)}</span></div>` +
      `<div class="ld-tree-tip-row"><span>${n.alive ? 'status' : 'extinct'}</span><span>${n.alive ? `living &middot; ${n.count}` : 't ' + fmtTick(n.extinct)}</span></div>` +
      `<div class="ld-tree-tip-row"><span>lifespan</span><span>${fmtTick(life)} ticks</span></div>` +
      `<div class="ld-tree-tip-row"><span>peak</span><span>${n.peak}</span></div>` +
      `<div class="ld-tree-tip-row"><span>diet</span><span>${dietLabel(diet)}</span></div>` +
      (diet != null ? `<div class="ld-tree-tip-diet"><i style="left:${(diet * 100).toFixed(1)}%"></i></div>` : '') +
      (n.kids ? `<div class="ld-tree-tip-hint">${n.kids} daughter species</div>` : '');
    tip.classList.add('ld-tree-show');
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = px + 14, y = py + 14;
    if (x + tw > W - 6) x = px - tw - 14;
    if (y + th > H - 6) y = py - th - 14;
    tip.style.transform = `translate(${Math.round(clamp(x, 6, W - tw - 6))}px,${Math.round(clamp(y, 6, H - th - 6))}px)`;
  }

  // ---------- interaction ----------
  const pointers = new Map();
  let drag = null; // { x, y, t0, t1, scrollY, moved }
  let pinch = null;

  const localPos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  function zoomAt(px, factor) {
    const t = xt(px);
    const [f0, f1] = fullRange();
    const span = clamp((view.t1 - view.t0) * factor, Math.min(40, f1 - f0), f1 - f0);
    const frac = (px - plotL()) / (plotR() - plotL());
    view.t0 = t - frac * span;
    view.t1 = view.t0 + span;
    view.fitX = false;
    clampView();
  }
  function panBy(dxPx) {
    const dt = (dxPx / (plotR() - plotL())) * (view.t1 - view.t0);
    view.t0 -= dt;
    view.t1 -= dt;
    view.fitX = false;
    clampView();
  }

  function onWheel(e) {
    e.preventDefault();
    const [px, py] = localPos(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? H : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.shiftKey && !e.ctrlKey) {
      // shift+wheel: vertical scroll of rows
      view.scrollY += dy || dx;
      clampScroll();
    } else if (!e.ctrlKey && Math.abs(dx) > Math.abs(dy)) {
      panBy(-dx);
    } else {
      zoomAt(px, Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015)));
    }
    hover(px, py);
  }

  function hover(px, py) {
    const n = hitTest(px, py);
    const id = n ? n.id : null;
    if (id !== hoverId) hoverId = id;
    canvas.classList.toggle('ld-tree-pointing', !!n && !drag);
    showTip(n, px, py);
  }

  function onPointerDown(e) {
    canvas.setPointerCapture?.(e.pointerId);
    const [x, y] = localPos(e);
    pointers.set(e.pointerId, { x, y });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.abs(a.x - b.x) || 1, cx: (a.x + b.x) / 2, t0: view.t0, t1: view.t1 };
      drag = null;
    } else if (pointers.size === 1) {
      drag = { x, y, t0: view.t0, t1: view.t1, scrollY: view.scrollY, moved: false, type: e.pointerType };
    }
  }
  function onPointerMove(e) {
    const [x, y] = localPos(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x, y });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.abs(a.x - b.x) || 1;
      view.t0 = pinch.t0;
      view.t1 = pinch.t1;
      zoomAt(pinch.cx, pinch.d / d);
      return;
    }
    if (drag) {
      const dx = x - drag.x, dy = y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        canvas.classList.add('ld-tree-dragging');
        showTip(null);
      }
      if (drag.moved) {
        view.t0 = drag.t0;
        view.t1 = drag.t1;
        if (Math.abs(dx) > 0.5) panBy(dx);
        view.scrollY = drag.scrollY - dy;
        clampScroll();
      }
      return;
    }
    if (e.pointerType === 'mouse') hover(x, y);
  }
  function onPointerUp(e) {
    const [x, y] = localPos(e);
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      drag = null;
      return;
    }
    if (drag && !drag.moved && e.type === 'pointerup') {
      const n = hitTest(x, y);
      if (n) {
        setSelected(n.id);
        onSelectSpecies?.(n.id);
      }
      if (e.pointerType !== 'mouse') {
        hoverId = n ? n.id : null;
        showTip(n, x, y);
      }
    }
    drag = null;
    canvas.classList.remove('ld-tree-dragging');
  }
  function onLeave() {
    if (drag) return;
    hoverId = null;
    showTip(null);
    canvas.classList.remove('ld-tree-pointing');
  }
  function onKey(e) {
    if (!visible) return;
    if (e.key === 'Tab') {
      // loose focus trap: keep Tab inside the dialog
      const f = [...root.querySelectorAll('button')];
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (!root.contains(document.activeElement) || (e.shiftKey ? i <= 0 : i === f.length - 1)) {
        e.preventDefault();
        f[e.shiftKey ? f.length - 1 : 0].focus();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.stopImmediatePropagation();
      e.preventDefault();
      hide();
    }
  }

  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('dblclick', fit);
  fitBtn.addEventListener('click', fit);
  closeBtn.addEventListener('click', () => hide());
  root.addEventListener('pointerdown', (e) => {
    if (e.target === root) hide();
  });
  // keep keystrokes / wheel inside the modal from reaching the sim
  root.addEventListener('wheel', (e) => e.stopPropagation());
  window.addEventListener('keydown', onKey, true);
  // Layout convention (see style.css header): announce opening; on compact screens yield to other panels.
  const COMPACT = matchMedia('(max-width: 1199px)');
  const onPanelOpen = (e) => { if (e.detail !== 'tree' && e.detail !== 'inspector' && visible && COMPACT.matches) hide(); };
  window.addEventListener('ld:panel-open', onPanelOpen);
  let lastFocus = null;

  // ---------- public API ----------
  function update(w) {
    if (w) world = w;
    dirty = true;
    if (!visible) return;
    if (performance.now() - lastLayout >= LAYOUT_INTERVAL) relayout();
  }
  function setSelected(id) {
    selectedId = id ?? null;
  }
  function show() {
    if (visible || destroyed) return;
    visible = true;
    lastFocus = document.activeElement;
    root.classList.add('ld-tree-open');
    root.setAttribute('aria-hidden', 'false');
    root.inert = false;
    window.dispatchEvent(new CustomEvent('ld:panel-open', { detail: 'tree' }));
    resize();
    relayout();
    if (nowShown === 0 || nowShown > nowTick) nowShown = nowTick;
    // snap new nodes in place on open (no animated fly-in from stale positions)
    for (const n of order) if (n.a === 0) n.y = n.row;
    if (view.fitX) fit();
    lastFrame = 0;
    if (!raf) raf = requestAnimationFrame(frame);
    setTimeout(() => panel.focus({ preventScroll: true }), 0);
  }
  function hide() {
    if (!visible) return;
    visible = false;
    root.classList.remove('ld-tree-open');
    root.setAttribute('aria-hidden', 'true');
    root.inert = true;
    if (lastFocus && lastFocus.isConnected && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
    showTip(null);
    hoverId = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    onClose?.();
  }
  function toggle() {
    visible ? hide() : show();
  }
  function destroy() {
    if (destroyed) return;
    hide();
    destroyed = true;
    ro?.disconnect();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('ld:panel-open', onPanelOpen);
    root.remove();
    releaseStyle();
  }

  return {
    update,
    setSelected,
    show,
    hide,
    toggle,
    get visible() {
      return visible;
    },
    destroy,
  };
}
