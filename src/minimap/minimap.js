// Lumen Deep — sonar-style minimap (world overview + camera viewport).
//
// createMinimap({ renderer, getWorld, getCanvas, getSelectedId? }) ->
//   { show(), hide(), toggle(), visible, update(world, dt), destroy() }
//
// main.js owns the frame loop and calls `minimap.update(world, dt)` once per frame; the minimap
// throttles its own redraw to ~8 fps (~4 fps under prefers-reduced-motion) so the call is cheap.
// Hidden by default on phones (<700px); main binds 'N' to toggle(). No keyboard handling here.
// Click / drag recentres the camera (unfollowing first); the wheel zooms (clamped 0.25..4).

const CSS = `
.ld-mini{position:fixed;z-index:10;right:var(--ld-gap,12px);bottom:calc(var(--ld-gap,12px) + var(--safe-b,0px));
  box-sizing:border-box;padding:0;background:var(--hull,#0D151D);border:1px solid var(--rule,#1F2C37);
  border-radius:var(--r-2,6px);overflow:hidden;cursor:crosshair;touch-action:none;user-select:none;-webkit-user-select:none;
  transition:opacity .16s var(--ease,cubic-bezier(.2,.7,.2,1)),transform .16s var(--ease,cubic-bezier(.2,.7,.2,1))}
.ld-mini[hidden]{display:none}
.ld-mini canvas{display:block}
.ld-mini-label{position:absolute;left:6px;top:3px;font:500 11px/1.2 var(--font-ui,"IBM Plex Sans Condensed",system-ui,sans-serif);
  color:var(--ink-3,#4E5C65);pointer-events:none;font-variant-numeric:tabular-nums}
.ld-mini:focus-visible{outline:1px solid var(--accent,#E3A857);outline-offset:1px}
/* Left of the right column (320px; 290px at <=960) so the stats/inspector stay clear. */
@media (min-width:700px){.ld-mini{right:calc(320px + var(--ld-gap,12px) * 2)}}
@media (min-width:700px) and (max-width:960px){.ld-mini{right:calc(290px + var(--ld-gap,12px) * 2)}}
/* Below ~990px there is no room beside the 460px event feed: lift above its 3-row band. */
@media (min-width:700px) and (max-width:989px){.ld-mini{bottom:calc(var(--ld-gap,12px) + 104px + var(--safe-b,0px))}}
@media (min-width:1200px){
  body.ld-ctl-open .ld-mini{bottom:calc(var(--ld-gap,12px) + 104px + var(--safe-b,0px))}
  body.ld-chron-open .ld-mini{right:calc(320px + 360px + var(--ld-gap,12px) * 3)}
}
@media (min-width:1200px) and (max-width:1279px){
  body.ld-chron-open .ld-mini{right:calc(360px + var(--ld-gap,12px) * 2)}
}
/* Compact: panels are mutually exclusive; step aside while Environment / Chronicle are open. */
@media (min-width:700px) and (max-width:1199px){
  body.ld-chron-open .ld-mini,body.ld-ctl-open .ld-mini{opacity:0;pointer-events:none}
}
body.ld-cinema-on .ld-mini,body.ld-photo-on .ld-mini{opacity:0;pointer-events:none}
/* Clear the bottom lens bar when it's open. */
@media (min-width:700px){body.ld-lens-open .ld-mini{transform:translateY(-56px)}}
@media (prefers-reduced-motion:reduce){.ld-mini{transition:none}}
`;

const ZOOM_MIN = 0.25, ZOOM_MAX = 4;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function injectStyles() {
  if (document.getElementById('ld-mini-styles')) return;
  const s = document.createElement('style');
  s.id = 'ld-mini-styles';
  s.textContent = CSS;
  document.head.appendChild(s);
}

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function createMinimap({ renderer, getWorld, getCanvas, getSelectedId = () => null } = {}) {
  injectStyles();
  const phone = matchMedia('(max-width: 699px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  const root = document.createElement('div');
  root.className = 'ld-mini';
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'Sonar overview of the world. Click or drag to move the view, scroll to zoom.');
  const cv = document.createElement('canvas');
  cv.className = 'ld-mini-canvas';
  const label = document.createElement('div');
  label.className = 'ld-mini-label';
  label.textContent = 'Sonar';
  root.append(cv, label);
  document.body.appendChild(root);
  const ctx = cv.getContext('2d');

  let visible = !phone.matches;
  root.hidden = !visible;
  let cssW = 0, cssH = 0, dpr = 0, worldW = 0, worldH = 0;
  let lastDraw = -Infinity;
  let colors = null;

  function readColors() {
    colors = {
      hull: cssVar('--hull', '#0D151D'),
      rule: cssVar('--rule', '#1F2C37'),
      rule2: cssVar('--rule-2', '#2A3A47'),
      ink3: cssVar('--ink-3', '#4E5C65'),
      accent: cssVar('--accent', '#E3A857'),
      abyss: cssVar('--abyss', '#060B11'),
    };
  }

  // Size the box to the world's aspect, inside ~200x125 (smaller on narrow tablets).
  function layout(world) {
    const maxW = innerWidth < 1200 ? 176 : 200, maxH = innerWidth < 1200 ? 110 : 125;
    const aspect = world.width / world.height;
    let w = maxW, h = w / aspect;
    if (h > maxH) { h = maxH; w = h * aspect; }
    w = Math.round(w); h = Math.round(h);
    const d = Math.min(window.devicePixelRatio || 1, 3);
    if (w === cssW && h === cssH && d === dpr && world.width === worldW && world.height === worldH) return;
    cssW = w; cssH = h; dpr = d; worldW = world.width; worldH = world.height;
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    cv.width = Math.round(w * d); cv.height = Math.round(h * d);
  }

  function draw(world) {
    if (!colors) readColors();
    layout(world);
    const sx = cssW / world.width, sy = cssH / world.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = colors.hull;
    ctx.fillRect(0, 0, cssW, cssH);

    // Sonar range rings + crosshair (instrument texture, hairline only).
    ctx.strokeStyle = colors.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cssW / 2 + 0.5, 0); ctx.lineTo(cssW / 2 + 0.5, cssH);
    ctx.moveTo(0, cssH / 2 + 0.5); ctx.lineTo(cssW, cssH / 2 + 0.5);
    for (const f of [0.25, 0.5]) {
      ctx.moveTo(cssW / 2 + cssW * f, cssH / 2);
      ctx.ellipse(cssW / 2, cssH / 2, cssW * f, cssH * f, 0, 0, Math.PI * 2);
    }
    ctx.stroke();

    // Rocks: filled dark shapes.
    ctx.fillStyle = colors.abyss;
    ctx.strokeStyle = colors.rule2;
    for (const o of world.rocks || []) {
      ctx.beginPath();
      if (o.pts && o.pts.length > 2) {
        ctx.moveTo(o.pts[0][0] * sx, o.pts[0][1] * sy);
        for (let i = 1; i < o.pts.length; i++) ctx.lineTo(o.pts[i][0] * sx, o.pts[i][1] * sy);
        ctx.closePath();
      } else {
        ctx.ellipse(o.x * sx, o.y * sy, Math.max(1, o.r * sx), Math.max(1, o.r * sy), 0, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();
    }

    // Vents: small sodium dots.
    ctx.fillStyle = colors.accent;
    for (const v of world.vents || []) {
      ctx.beginPath();
      ctx.arc(v.x * sx, v.y * sy, 1.75, 0, Math.PI * 2);
      ctx.fill();
    }

    // Creatures: 1-2px dots in their own hue; predators (diet > .5) a touch larger.
    const selId = getSelectedId?.();
    let sel = null;
    for (const c of world.creatures || []) {
      if (c._alive === false) continue;
      if (c.id === selId) sel = c;
      const pred = c.diet > 0.5;
      const s = pred ? 2.2 : 1.4;
      ctx.fillStyle = `hsl(${Math.round(c.hue)},80%,${pred ? 62 : 66}%)`;
      ctx.fillRect(c.x * sx - s / 2, c.y * sy - s / 2, s, s);
    }
    if (sel) {
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(sel.x * sx, sel.y * sy, 4.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Camera viewport: sodium rectangle from the main canvas corners.
    const view = getCanvas?.();
    if (view && renderer?.screenToWorld) {
      const r = view.getBoundingClientRect();
      const a = renderer.screenToWorld(0, 0);
      const b = renderer.screenToWorld(r.width, r.height);
      let x0 = clamp(a.x * sx, 0, cssW), y0 = clamp(a.y * sy, 0, cssH);
      let x1 = clamp(b.x * sx, 0, cssW), y1 = clamp(b.y * sy, 0, cssH);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.max(1, Math.round(x1 - x0) - 1), Math.max(1, Math.round(y1 - y0) - 1));
    }

    // World bounds.
    ctx.strokeStyle = colors.rule2;
    ctx.strokeRect(0.5, 0.5, cssW - 1, cssH - 1);
  }

  // ---------- interaction ----------
  function moveTo(e) {
    const world = getWorld?.();
    if (!world || !renderer) return;
    const r = cv.getBoundingClientRect();
    const fx = clamp((e.clientX - r.left) / r.width, 0, 1), fy = clamp((e.clientY - r.top) / r.height, 0, 1);
    renderer.follow?.(null);
    renderer.camera.x = fx * world.width;
    renderer.camera.y = fy * world.height;
    lastDraw = -Infinity;   // reflect immediately
    draw(world);
  }
  let dragging = false;
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    dragging = true;
    try { root.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    moveTo(e);
  });
  root.addEventListener('pointermove', (e) => { if (dragging) { e.preventDefault(); moveTo(e); } });
  const end = (e) => { dragging = false; try { root.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ } };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  root.addEventListener('click', (e) => e.stopPropagation());
  root.addEventListener('wheel', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!renderer?.camera) return;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    renderer.camera.zoom = clamp(renderer.camera.zoom * Math.exp(-clamp(dy, -300, 300) * 0.0015), ZOOM_MIN, ZOOM_MAX);
    const world = getWorld?.();
    if (world) draw(world);
  }, { passive: false });

  const onPhone = () => { if (phone.matches && visible) api.hide(); };
  phone.addEventListener?.('change', onPhone);

  const api = {
    get visible() { return visible; },
    show() {
      visible = true; root.hidden = false; lastDraw = -Infinity;
      const w = getWorld?.(); if (w) draw(w);
    },
    hide() { visible = false; root.hidden = true; dragging = false; },
    toggle() { visible ? api.hide() : api.show(); return visible; },
    update(world = getWorld?.(), dt) {   // eslint-disable-line no-unused-vars
      if (!visible || !world) return;
      const now = performance.now();
      const interval = reduced.matches ? 250 : 125;
      if (now - lastDraw < interval) return;
      lastDraw = now;
      draw(world);
    },
    destroy() {
      phone.removeEventListener?.('change', onPhone);
      root.remove();
    },
    el: root,
  };
  return api;
}
