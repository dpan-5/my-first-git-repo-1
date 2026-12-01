// Lumen Deep — Timeline panel: a bottom-docked scrubber to rewind the ocean and jump between
// alternate histories. Self-contained: injects its own <style> (classes prefixed ld-tl-).
//
//   const panel = createTimelinePanel(containerEl, timeline, { onRestore(world) {}, onClose() {} });
//   panel.update(world);   // call every frame; redraws are throttled to ~2 Hz (immediate on hover)
//   panel.show(); panel.hide(); panel.toggle(); panel.visible; panel.destroy();
//
// Layout convention (style.css header): docks at the bottom between the left Environment panel and
// the right column, above the event feed (which it lifts via body.ld-tl-open); a bottom sheet on
// phones. Dispatches `ld:panel-open` ('timeline') on show and yields to other panels on compact
// screens. Escape closes it (capture phase, unmodified key only).

import { TIDE, tideOf } from './timeline.js';

const STYLE_ID = 'ld-tl-style';
const THROTTLE_MS = 500;
const LANE_GAP = 11;
const LANE_HUES = [42, 280, 330]; // abandoned branches: gold, violet, rose
const fmt = (n) => Math.round(n).toLocaleString('en-US');

const CSS = `
body{--ld-tl-h:150px}
.ld-tl{position:fixed;left:var(--ld-gap,12px);right:calc(var(--ld-gap,12px) * 2 + 320px);bottom:calc(var(--ld-gap,12px) + env(safe-area-inset-bottom,0px));
  height:var(--ld-tl-h);z-index:40;display:flex;flex-direction:column;color:var(--ink,#def1fb);font:13px/1.4 var(--font,'Space Grotesk',system-ui,sans-serif);
  background:var(--ld-panel-bg,linear-gradient(180deg,rgba(14,32,58,.80),rgba(5,13,30,.86)));
  border:var(--ld-panel-border,1px solid rgba(130,222,255,.13));border-radius:var(--r,14px);overflow:hidden;
  box-shadow:var(--ld-panel-shadow,0 18px 50px -18px rgba(0,0,0,.75));
  backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));-webkit-backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));
  opacity:0;visibility:hidden;transform:translateY(14px);pointer-events:none;
  transition:opacity .3s ease,transform .35s cubic-bezier(.2,.7,.2,1),left .35s cubic-bezier(.2,.7,.2,1),right .35s cubic-bezier(.2,.7,.2,1),visibility 0s .35s}
.ld-tl.ld-tl-open{opacity:1;visibility:visible;transform:none;pointer-events:auto;
  transition:opacity .3s ease,transform .35s cubic-bezier(.2,.7,.2,1),left .35s cubic-bezier(.2,.7,.2,1),right .35s cubic-bezier(.2,.7,.2,1)}
body.ld-ctl-open .ld-tl{left:calc(var(--ld-gap,12px) * 2 + 300px)}
body.ld-chron-open .ld-tl{right:calc(var(--ld-gap,12px) * 3 + 680px)}
@media (max-width:1279px){body.ld-chron-open .ld-tl{right:calc(var(--ld-gap,12px) * 2 + 360px)}}
@media (max-width:960px){.ld-tl{right:calc(var(--ld-gap,12px) * 2 + 290px)}}
body.ld-tl-open .hud>.feed{bottom:calc(var(--ld-gap,12px) * 2 + var(--ld-tl-h) + env(safe-area-inset-bottom,0px) + 4px)}
.ld-tl-head{position:relative;display:flex;align-items:center;gap:10px;flex:none;min-height:42px;padding:5px 6px 3px 14px}
.ld-tl-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--accent,#66e8ff);box-shadow:0 0 10px var(--accent,#66e8ff),0 0 2px #fff}
.ld-tl-titles{flex:1;min-width:0;display:flex;align-items:baseline;gap:12px}
.ld-tl-title{margin:0;flex:none;font:600 11.5px/1.2 var(--font,'Space Grotesk',system-ui,sans-serif);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-2,#9db8cb)}
.ld-tl-sub{min-width:0;font:10.5px/1.3 var(--mono,"JetBrains Mono",ui-monospace,monospace);letter-spacing:.04em;color:var(--ink-3,#64819a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ld-tl-sub b{font-weight:500;color:var(--ink-2,#9db8cb)}
.ld-tl-sub .ld-tl-fate{font-family:var(--font,'Space Grotesk',system-ui,sans-serif);font-style:italic;letter-spacing:.01em;color:rgba(160,225,240,.62)}
.ld-tl-sub.ld-tl-flash .ld-tl-fate{color:var(--accent,#66e8ff)}
.ld-tl-btn{flex:none;display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:var(--r-sm,9px);
  border:1px solid var(--line-2,rgba(130,222,255,.26));background:rgba(130,222,255,.06);color:var(--ink,#def1fb);font:500 12px/1 var(--font,'Space Grotesk',system-ui,sans-serif);
  cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,color .15s}
.ld-tl-btn span{font-size:15px;line-height:1;color:var(--accent,#66e8ff)}
.ld-tl-btn:hover:not(:disabled){background:rgba(130,222,255,.14);border-color:rgba(130,222,255,.45)}
.ld-tl-btn:disabled{opacity:.4;cursor:default}
.ld-tl-close{flex:none;width:var(--ld-close,32px);height:var(--ld-close,32px);border-radius:var(--r-sm,9px);border:1px solid var(--line-2,rgba(130,222,255,.26));
  background:rgba(130,222,255,.06);color:var(--ink-2,#9db8cb);font:18px/1 system-ui,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;
  transition:background .15s,border-color .15s,color .15s}
.ld-tl-close:hover{background:rgba(130,222,255,.14);border-color:rgba(130,222,255,.45);color:var(--ink,#def1fb)}
.ld-tl-btn:focus-visible,.ld-tl-close:focus-visible,.ld-tl-canvas:focus-visible{outline:2px solid rgba(102,232,255,.7);outline-offset:2px}
.ld-tl-body{position:relative;flex:1;min-height:0;margin:0 6px 6px}
.ld-tl-canvas{display:block;width:100%;height:100%;cursor:crosshair;border-radius:var(--r-sm,9px);touch-action:pan-y;outline:none}
.ld-tl-canvas:focus-visible{outline-offset:-2px}
.ld-tl-tip{position:absolute;bottom:calc(100% + 2px);left:0;transform:translateX(-50%);pointer-events:none;white-space:nowrap;z-index:2;
  padding:6px 10px;border-radius:8px;background:var(--glass-solid,rgba(7,16,36,.94));border:1px solid var(--line-2,rgba(130,222,255,.26));
  box-shadow:0 8px 24px -8px rgba(0,0,0,.7);font:12px/1.35 var(--font,'Space Grotesk',system-ui,sans-serif);color:var(--ink,#def1fb);opacity:0;transition:opacity .12s}
.ld-tl-tip.ld-tl-show{opacity:1}
.ld-tl-tip small{display:block;margin-top:2px;font:10px/1.3 var(--mono,"JetBrains Mono",ui-monospace,monospace);letter-spacing:.03em;color:var(--ink-3,#64819a)}
.ld-tl-tip i{font-style:normal;color:var(--accent,#66e8ff)}
.ld-tl-ripple{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;pointer-events:none;z-index:1;
  border:2px solid var(--accent,#66e8ff);box-shadow:0 0 14px var(--accent,#66e8ff);animation:ld-tl-ripple .9s cubic-bezier(.2,.7,.2,1) both}
.ld-tl-ripple+.ld-tl-ripple{animation-delay:.12s}
@keyframes ld-tl-ripple{0%{transform:scale(.4);opacity:1}100%{transform:scale(7);opacity:0}}
.ld-tl.ld-tl-pulse{animation:ld-tl-pulse .8s ease-out}
@keyframes ld-tl-pulse{0%{box-shadow:0 0 0 1px rgba(102,232,255,.55),0 0 40px -6px rgba(102,232,255,.6)}100%{box-shadow:var(--ld-panel-shadow,0 18px 50px -18px rgba(0,0,0,.75))}}
@media (max-width:699px){
  body{--ld-tl-h:208px}
  .ld-tl,body.ld-ctl-open .ld-tl,body.ld-chron-open .ld-tl{left:0;right:0;bottom:0;height:calc(var(--ld-tl-h) + env(safe-area-inset-bottom,0px));
    border-radius:16px 16px 0 0;border-bottom:0;transform:translateY(24px);padding-bottom:env(safe-area-inset-bottom,0px)}
  .ld-tl.ld-tl-open{transform:none}
  .ld-tl-head{flex-wrap:wrap;padding:16px 8px 6px 14px;row-gap:4px}
  .ld-tl-head::before{content:"";position:absolute;left:50%;top:6px;width:36px;height:4px;margin-left:-18px;border-radius:2px;background:rgba(160,220,240,.25)}
  .ld-tl-titles{display:contents}
  .ld-tl-title{flex:1}
  .ld-tl-sub{order:10;flex:1 1 100%;padding-left:17px}
  .ld-tl-btn{height:40px}
  .ld-tl-body{margin:0 8px 8px}
  body.ld-tl-open .hud>.dock,body.ld-tl-open .hud>.feed{opacity:0;transform:translateY(16px);pointer-events:none!important}
  body.ld-tl-open .hud .dock *{pointer-events:none!important}
}
@media (prefers-reduced-motion:reduce){.ld-tl,.ld-tl-ripple,.ld-tl.ld-tl-pulse{transition:none;animation:none}}
`;

function injectStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = CSS;
  document.head.appendChild(st);
}

export function createTimelinePanel(container, timeline, { onRestore, onClose } = {}) {
  injectStyle();
  const root = document.createElement('section');
  root.className = 'ld-tl';
  root.setAttribute('aria-label', 'Timeline');
  root.innerHTML = `
    <header class="ld-tl-head">
      <span class="ld-tl-dot" aria-hidden="true"></span>
      <div class="ld-tl-titles">
        <h2 class="ld-tl-title">Timeline</h2>
        <div class="ld-tl-sub" aria-live="polite"></div>
      </div>
      <button class="ld-tl-btn ld-tl-rewind" type="button" title="Restore the snapshot from about one tide ago"><span aria-hidden="true">&#x27F2;</span>Rewind 1 tide</button>
      <button class="ld-tl-close" type="button" aria-label="Close timeline" title="Close (Y)">&times;</button>
    </header>
    <div class="ld-tl-body">
      <canvas class="ld-tl-canvas" tabindex="0" role="slider" aria-label="Snapshots: arrow keys to choose, Enter to rewind" aria-valuemin="0"></canvas>
      <div class="ld-tl-tip" role="status"></div>
    </div>`;
  root.inert = true;
  container.appendChild(root);

  const sub = root.querySelector('.ld-tl-sub');
  const rewindBtn = root.querySelector('.ld-tl-rewind');
  const body = root.querySelector('.ld-tl-body');
  const canvas = root.querySelector('.ld-tl-canvas');
  const tip = root.querySelector('.ld-tl-tip');
  const ctx = canvas.getContext('2d');

  let visible = false;
  let world = null;
  let lastDraw = -Infinity;
  let lastVersion = -1;
  let points = [];        // hit targets from the last draw
  let hover = null;       // hovered point
  let focusIdx = -1;      // keyboard selection (index into active points)
  let flashUntil = 0;
  let flashText = '';
  let cssW = 0, cssH = 0;

  const COMPACT = typeof matchMedia === 'function' ? matchMedia('(max-width: 1199px)') : { matches: false };
  const PHONE = typeof matchMedia === 'function' ? matchMedia('(max-width: 699px)') : { matches: false };
  const onPanelOpen = (e) => {
    if (!visible || e.detail === 'timeline' || !COMPACT.matches) return;
    if (e.detail === 'inspector' && !PHONE.matches) return; // inspector only claims the right-hand slot
    api.hide();
  };
  window.addEventListener('ld:panel-open', onPanelOpen);

  const onKey = (e) => {
    if (!visible || e.key !== 'Escape' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    api.hide();
    onClose?.();
  };
  window.addEventListener('keydown', onKey, true);

  root.querySelector('.ld-tl-close').addEventListener('click', () => { api.hide(); onClose?.(); });
  rewindBtn.addEventListener('click', () => {
    if (!world) return;
    const target = world.tick - TIDE;
    const snaps = timeline.snapshots;
    let s = snaps[0];
    for (const x of snaps) if (x.tick <= target) s = x;
    if (!s) return;
    const p = points.find((q) => q.active && q.tick === s.tick);
    doRestore(() => timeline.restore(target), p, `Rewound to Tide ${tideOf(s.tick)}`);
  });

  // ---------------------------------------------------------------- restore + feedback
  function doRestore(fn, p, label) {
    const w = fn();
    if (!w) return;
    world = w;
    if (p) ripple(p.x, p.lane ? p.ly : p.y);
    root.classList.remove('ld-tl-pulse');
    void root.offsetWidth;
    root.classList.add('ld-tl-pulse');
    flashText = label;
    flashUntil = performance.now() + 2600;
    hideTip();
    hover = null;
    onRestore?.(w);
    draw(true);
  }

  function ripple(x, y) {
    for (let i = 0; i < 2; i++) {
      const r = document.createElement('span');
      r.className = 'ld-tl-ripple';
      r.style.left = `${x}px`;
      r.style.top = `${y}px`;
      body.appendChild(r);
      setTimeout(() => r.remove(), 1200);
    }
  }

  // ---------------------------------------------------------------- drawing
  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cssW = Math.max(1, Math.round(r.width));
    cssH = Math.max(1, Math.round(r.height));
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function updateSub() {
    const snaps = timeline.snapshots;
    const br = timeline.branches;
    const flash = performance.now() < flashUntil;
    sub.classList.toggle('ld-tl-flash', flash);
    const parts = [];
    if (flash) parts.push(`<b>${flashText}</b>`);
    else {
      parts.push(`<b>Branch ${timeline.branch}</b>`);
      if (br.length > 1) parts.push(`${br.length - 1} other ${br.length > 2 ? 'branches' : 'branch'}`);
      parts.push(`${snaps.length} snapshot${snaps.length === 1 ? '' : 's'}`);
    }
    parts.push('<span class="ld-tl-fate">Fate is fixed until you intervene</span>');
    const html = parts.join(' · ');
    if (sub.innerHTML !== html) sub.innerHTML = html;
    const canRewind = !!world && snaps.length > 0;
    rewindBtn.disabled = !canRewind;
  }

  function draw(force) {
    if (!visible) return;
    resize();
    updateSub();
    const W = cssW, H = cssH;
    ctx.clearRect(0, 0, W, H);
    const active = timeline.snapshots;
    const branches = timeline.branches.filter((b) => !b.active);
    points = [];
    if (!active.length) {
      ctx.fillStyle = 'rgba(160,210,230,.5)';
      ctx.font = 'italic 12.5px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('The first snapshot settles soon…', W / 2, H / 2);
      return;
    }
    const others = branches.map((b, i) => {
      const snaps = timeline.branchSnapshots(b.id) || [];
      return { ...b, hue: LANE_HUES[i % LANE_HUES.length], pts: snaps.filter((s) => s.tick > (b.forkTick ?? 0)) };
    });

    const nowTick = world ? world.tick : active[active.length - 1].tick;
    const nowPop = world ? world.creatures.length : active[active.length - 1].population;
    const t0 = active[0].tick;
    let t1 = Math.max(nowTick, active[active.length - 1].tick);
    for (const b of others) t1 = Math.max(t1, b.lastTick);
    if (t1 - t0 < timeline.every) t1 = t0 + timeline.every;
    let pMax = nowPop, pMin = nowPop;
    for (const s of active) { pMax = Math.max(pMax, s.population); pMin = Math.min(pMin, s.population); }
    for (const b of others) for (const s of b.pts) { pMax = Math.max(pMax, s.population); pMin = Math.min(pMin, s.population); }
    // Sparkline range: hug the data (with headroom) so swings read, but never exaggerate tiny ones.
    const span = Math.max(pMax - pMin, pMax * 0.25, 8);
    const pLo = Math.max(0, pMin - span * 0.35);
    const pHi = pLo + (pMax - pLo) * 1.1 + 1;

    const padL = 14, padR = others.length ? 30 : 16;
    const axisH = 14;
    const laneTop = H - axisH - 6 - others.length * LANE_GAP;
    const sparkTop = 8, sparkBot = laneTop - 9;
    const X = (t) => padL + ((t - t0) / (t1 - t0)) * (W - padL - padR);
    const Y = (p) => sparkBot - ((p - pLo) / (pHi - pLo)) * (sparkBot - sparkTop);
    const accent = '102,232,255';

    // tide grid + labels
    const pxPerTide = (TIDE / (t1 - t0)) * (W - padL - padR);
    const step = Math.max(1, Math.ceil(56 / Math.max(1, pxPerTide)));
    const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((n) => n >= step) || step;
    ctx.font = '9.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (let tide = Math.ceil(t0 / TIDE); tide * TIDE <= t1; tide++) {
      const x = X(tide * TIDE);
      const major = tide % nice === 0;
      ctx.strokeStyle = major ? 'rgba(130,222,255,.10)' : 'rgba(130,222,255,.04)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, sparkTop); ctx.lineTo(Math.round(x) + 0.5, H - axisH); ctx.stroke();
      if (major && pxPerTide * nice >= 40) {
        ctx.fillStyle = 'rgba(140,175,198,.55)';
        ctx.fillText(`T${tide + 1}`, Math.min(W - 12, Math.max(12, x)), H - 3);
      }
    }

    // abandoned branches: dim population curves forking off the active one
    const activeAt = (t) => {
      let a = active[0], b = null;
      for (const s of active) { if (s.tick <= t) a = s; else { b = s; break; } }
      if (!b || b.tick === a.tick) return a.population;
      return a.population + (b.population - a.population) * ((t - a.tick) / (b.tick - a.tick));
    };
    for (const b of others) {
      if (!b.pts.length) continue;
      const fx = X(b.forkTick ?? t0), fy = Y(activeAt(b.forkTick ?? t0));
      ctx.strokeStyle = `hsla(${b.hue},80%,70%,.38)`;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(fx, fy);
      for (const s of b.pts) ctx.lineTo(X(s.tick), Y(s.population));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // active lineage: area + line
    const grad = ctx.createLinearGradient(0, sparkTop, 0, sparkBot);
    grad.addColorStop(0, `rgba(${accent},.30)`);
    grad.addColorStop(1, `rgba(${accent},0)`);
    ctx.beginPath();
    ctx.moveTo(X(active[0].tick), sparkBot);
    for (const s of active) ctx.lineTo(X(s.tick), Y(s.population));
    ctx.lineTo(X(nowTick), Y(nowPop));
    ctx.lineTo(X(nowTick), sparkBot);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    active.forEach((s, i) => (i ? ctx.lineTo(X(s.tick), Y(s.population)) : ctx.moveTo(X(s.tick), Y(s.population))));
    ctx.strokeStyle = `rgba(${accent},.95)`;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.shadowColor = `rgba(${accent},.6)`;
    ctx.shadowBlur = 6;
    ctx.stroke();
    ctx.shadowBlur = 0;
    // live segment: last snapshot -> now
    const lastS = active[active.length - 1];
    if (nowTick > lastS.tick) {
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = `rgba(${accent},.6)`;
      ctx.beginPath(); ctx.moveTo(X(lastS.tick), Y(lastS.population)); ctx.lineTo(X(nowTick), Y(nowPop)); ctx.stroke();
      ctx.setLineDash([]);
    }

    // lanes: active (bright) then abandoned (dim), forking from the active lane
    const laneY = (i) => laneTop + i * LANE_GAP;
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(${accent},.75)`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X(t0), laneY(0)); ctx.lineTo(X(Math.max(nowTick, lastS.tick)), laneY(0)); ctx.stroke();
    others.forEach((b, i) => {
      const y = laneY(i + 1);
      const fx = X(b.forkTick ?? t0);
      const ex = X(b.lastTick);
      const bend = Math.min(14, Math.max(6, (ex - fx) * 0.3));
      ctx.strokeStyle = `hsla(${b.hue},75%,68%,.42)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(fx, laneY(0));
      ctx.bezierCurveTo(fx + bend * 0.6, laneY(0), fx + bend * 0.4, y, fx + bend, y);
      ctx.lineTo(Math.max(fx + bend, ex), y);
      ctx.stroke();
      ctx.fillStyle = `hsla(${b.hue},75%,72%,.55)`;
      ctx.font = '9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const lx = Math.max(fx + bend, ex) + 6;
      ctx.fillText(`#${b.id}`, Math.min(lx, W - 18), y + 0.5);
      for (const s of b.pts) points.push({ ...s, x: X(s.tick), y: Y(s.population), ly: y, laneIdx: i + 1, branchId: b.id, hue: b.hue, active: false });
    });
    ctx.textBaseline = 'alphabetic';

    // active snapshot markers (tick markers on lane 0 + dots on the curve)
    for (const s of active) {
      const x = X(s.tick);
      points.push({ ...s, x, y: Y(s.population), ly: laneY(0), laneIdx: 0, branchId: timeline.branch, active: true });
    }
    for (const p of points) {
      const dim = !p.active;
      ctx.fillStyle = dim ? `hsla(${p.hue},80%,72%,.55)` : `rgba(${accent},1)`;
      ctx.beginPath(); ctx.arc(p.x, p.ly, dim ? 2 : 2.4, 0, Math.PI * 2); ctx.fill();
      if (!dim) {
        ctx.fillStyle = 'rgba(2,10,22,.9)';
        ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = `rgba(${accent},.9)`; ctx.lineWidth = 1.2; ctx.stroke();
      }
    }

    // playhead (current world tick)
    const px = X(nowTick);
    ctx.strokeStyle = 'rgba(230,250,255,.85)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(px) + 0.5, sparkTop - 2); ctx.lineTo(Math.round(px) + 0.5, laneY(0) + 4); ctx.stroke();
    ctx.fillStyle = '#eafcff';
    ctx.shadowColor = `rgba(${accent},.9)`; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(px, Y(nowPop), 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.moveTo(px - 4, sparkTop - 4); ctx.lineTo(px + 4, sparkTop - 4); ctx.lineTo(px, sparkTop + 1); ctx.closePath(); ctx.fill();

    // hover / keyboard focus highlight
    const hi = hover && points.find((p) => p.tick === hover.tick && p.branchId === hover.branchId);
    if (hi) {
      const col = hi.active ? `rgba(${accent},` : `hsla(${hi.hue},85%,72%,`;
      ctx.strokeStyle = col + '.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(hi.x) + 0.5, sparkTop); ctx.lineTo(Math.round(hi.x) + 0.5, hi.ly); ctx.stroke();
      ctx.strokeStyle = col + '1)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(hi.x, hi.ly, 5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(hi.x, hi.y, 5.5, 0, Math.PI * 2); ctx.stroke();
      showTip(hi);
    }
    canvas.setAttribute('aria-valuemax', String(Math.max(0, active.length - 1)));
    lastDraw = performance.now();
    lastVersion = timeline.version;
    void force;
  }

  // ---------------------------------------------------------------- hover / tooltip
  function showTip(p) {
    const lead = `Tide ${tideOf(p.tick)} · pop <i>${fmt(p.population)}</i> · ${fmt(p.species)} species`;
    const what = p.active ? (p.tick === timeline.snapshots.at(-1)?.tick && world && world.tick === p.tick ? 'you are here' : 'click to rewind here')
      : `branch #${p.branchId} · click to jump to this history`;
    const html = `${lead}<small>tick ${fmt(p.tick)} · ${what}</small>`;
    if (tip.innerHTML !== html) tip.innerHTML = html;
    const w = tip.offsetWidth;
    const bw = body.clientWidth;
    tip.style.left = `${Math.min(bw - w / 2 - 2, Math.max(w / 2 + 2, p.x))}px`;
    tip.classList.add('ld-tl-show');
    canvas.setAttribute('aria-valuetext', `Tide ${tideOf(p.tick)}, population ${p.population}, ${p.species} species${p.active ? '' : `, branch ${p.branchId}`}`);
  }
  function hideTip() { tip.classList.remove('ld-tl-show'); }

  function hit(e) {
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, bd = Infinity;
    const laneArea = points.length && my >= Math.min(...points.map((p) => p.ly)) - 6;
    for (const p of points) {
      const dy = laneArea ? Math.abs(p.ly - my) * 2 : Math.min(Math.abs(p.y - my), Math.abs(p.ly - my)) * 0.35;
      const d = Math.abs(p.x - mx) + dy + (p.active ? 0 : 3);
      if (d < bd) { bd = d; best = p; }
    }
    return best && Math.abs(best.x - mx) < 28 ? best : null;
  }

  canvas.addEventListener('pointermove', (e) => {
    const p = hit(e);
    if ((p && (!hover || hover.tick !== p.tick || hover.branchId !== p.branchId)) || (!p && hover)) {
      hover = p ? { tick: p.tick, branchId: p.branchId } : null;
      if (!p) hideTip();
      draw(true);
    }
  });
  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    hover = null; hideTip(); draw(true);
  });
  canvas.addEventListener('click', (e) => {
    const p = hit(e);
    if (!p) return;
    pick(p);
  });

  function pick(p) {
    if (p.active) doRestore(() => timeline.restore(p.tick), p, `Rewound to Tide ${tideOf(p.tick)}`);
    else doRestore(() => timeline.restoreBranch(p.branchId, p.tick), p, `Jumped to branch #${p.branchId} · Tide ${tideOf(p.tick)}`);
  }

  canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const act = points.filter((p) => p.active);
    if (!act.length) return;
    if (focusIdx < 0 || focusIdx >= act.length) focusIdx = act.length - 1;
    let handled = true;
    if (e.key === 'ArrowLeft') focusIdx = Math.max(0, focusIdx - 1);
    else if (e.key === 'ArrowRight') focusIdx = Math.min(act.length - 1, focusIdx + 1);
    else if (e.key === 'Home') focusIdx = 0;
    else if (e.key === 'End') focusIdx = act.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') { pick(act[focusIdx]); focusIdx = -1; }
    else handled = false;
    if (!handled) return;
    e.preventDefault();
    e.stopPropagation();
    if (focusIdx >= 0) {
      const p = act[focusIdx];
      hover = { tick: p.tick, branchId: p.branchId };
      canvas.setAttribute('aria-valuenow', String(focusIdx));
      draw(true);
    }
  });
  canvas.addEventListener('blur', () => { focusIdx = -1; hover = null; hideTip(); draw(true); });

  let ro = null;
  if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => { if (visible) draw(true); }); ro.observe(canvas); }

  const api = {
    get visible() { return visible; },
    show() {
      if (visible) return;
      visible = true;
      root.inert = false;
      root.classList.add('ld-tl-open');
      document.body.classList.add('ld-tl-open');
      window.dispatchEvent(new CustomEvent('ld:panel-open', { detail: 'timeline' }));
      draw(true);
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.inert = true;
      root.classList.remove('ld-tl-open');
      document.body.classList.remove('ld-tl-open');
      hover = null;
      hideTip();
    },
    toggle() { if (visible) api.hide(); else api.show(); },
    update(w) {
      if (w) world = w;
      if (!visible) return;
      const t = performance.now();
      if (t - lastDraw >= THROTTLE_MS || timeline.version !== lastVersion) draw(false);
    },
    destroy() {
      api.hide();
      window.removeEventListener('ld:panel-open', onPanelOpen);
      window.removeEventListener('keydown', onKey, true);
      ro?.disconnect();
      root.remove();
    },
  };
  return api;
}
