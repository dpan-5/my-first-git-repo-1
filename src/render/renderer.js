// Lumen Deep — canvas renderer + camera.
// createRenderer(canvas) -> see SPEC.md "Renderer".

const HUE_BUCKETS = 36;
const SPRITE = 64;              // glow sprite size (px)
const MAX_PARTICLES = 800;
const MAX_RINGS = 80;
const ZOOM_MIN = 0.25, ZOOM_MAX = 4;
const TAU = Math.PI * 2;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const mod = (a, n) => ((a % n) + n) % n;
const hueIdx = (h) => mod(Math.round(((h || 0) / 360) * HUE_BUCKETS), HUE_BUCKETS);

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Radial glow sprite: bright core falling off to transparent.
// `extent` < 1 builds a tighter variant: the same profile out to `extent` of the radius, then a
// fade to fully transparent at the sprite edge (used for cheaper, smaller halos at reduced quality;
// drawn at extent * the normal size so the core keeps its scale).
function makeGlow(hue, sat, light, coreWhite, extent = 1) {
  const c = makeCanvas(SPRITE, SPRITE);
  const g = c.getContext('2d');
  const m = SPRITE / 2;
  const grd = g.createRadialGradient(m, m, 0, m, m, m);
  const e = 1 / extent;
  if (coreWhite) grd.addColorStop(0, `hsla(${hue},${sat}%,${Math.min(96, light + 30)}%,1)`);
  else grd.addColorStop(0, `hsla(${hue},${sat}%,${light + 10}%,0.9)`);
  grd.addColorStop(0.12 * e, `hsla(${hue},${sat}%,${light}%,0.7)`);
  grd.addColorStop(0.35 * e, `hsla(${hue},${sat}%,${light - 10}%,0.22)`);
  if (extent >= 1) grd.addColorStop(0.65, `hsla(${hue},${sat}%,${light - 20}%,0.06)`);
  else {
    // tight variants: compress the faint shoulder and ease it out to zero (no visible rim)
    const a = 0.35 * e;
    grd.addColorStop(a + (1 - a) * 0.45, `hsla(${hue},${sat}%,${light - 20}%,0.06)`);
    grd.addColorStop(a + (1 - a) * 0.78, `hsla(${hue},${sat}%,${light - 23}%,0.015)`);
  }
  grd.addColorStop(1, `hsla(${hue},${sat}%,${light - 25}%,0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, SPRITE, SPRITE);
  return c;
}

function buildSprites() {
  const glow = [], soft = [], ember = [];
  for (let i = 0; i < HUE_BUCKETS; i++) {
    const h = (i * 360) / HUE_BUCKETS;
    glow.push(makeGlow(h, 100, 58, true));
    soft.push(makeGlow(h, 90, 62, false));
  }
  for (let i = 0; i < 6; i++) ember.push(makeGlow(350 + i * 4, 80, 38, false));
  // neutral white speck for marine snow
  const snow = makeCanvas(16, 16);
  {
    const g = snow.getContext('2d');
    const grd = g.createRadialGradient(8, 8, 0, 8, 8, 8);
    grd.addColorStop(0, 'rgba(220,235,255,1)');
    grd.addColorStop(0.4, 'rgba(180,210,255,0.35)');
    grd.addColorStop(1, 'rgba(160,200,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 16, 16);
  }
  return { glow, soft, ember, snow };
}

// ---------------------------------------------------------------- colour string cache
// Building `hsl(...)` strings per creature per frame is a measurable cost (string building +
// CSS colour parsing). Hue/lightness are rounded to whole units (imperceptible) and cached.
// Transparency is applied through globalAlpha instead of hsla() so the cache stays small.
const colorCache = new Map();
function hsl(h, s, l) {
  h = Math.round(h) % 360; if (h < 0) h += 360;
  l = Math.round(l);
  const key = (h * 128 + s) * 256 + l;
  let v = colorCache.get(key);
  if (v === undefined) { v = `hsl(${h},${s}%,${l}%)`; colorCache.set(key, v); }
  return v;
}

// ---------------------------------------------------------------- lens palettes
// Scientific lenses recolour creatures by a scalar mapped onto a perceptually-uniform palette.
// Each palette is a 32-stop LUT; every stop caches its glow sprite (+ tight variants), and the
// handful of body colour strings drawBody needs, so a lens costs one array lookup per creature —
// the same per-bucket caching the default hue path uses.
const LENS_STOPS = 32;
// Anchors are evenly spaced; [lo, hi] crops the dark end so low values still read on the abyss.
const PALETTES = {
  // diverging: grazer teal -> muted slate -> predator crimson
  diet: { lo: 0, hi: 1, a: ['#19e0c8', '#25b8bf', '#3f8fae', '#69789a', '#8a6a92', '#b04e7a', '#dc355d', '#ff2346'] },
  viridis: { lo: 0.14, hi: 1, a: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'] },
  magma: { lo: 0.22, hi: 1, a: ['#000004', '#180f3d', '#440f76', '#721f81', '#9e2f7f', '#cd4071', '#f1605d', '#fd9668', '#feca8d', '#fcfdbf'] },
  plasma: { lo: 0.06, hi: 0.98, a: ['#0d0887', '#46039f', '#7201a8', '#9c179e', '#bd3786', '#d8576b', '#ed7953', '#fb9f3a', '#fdca26', '#f0f921'] },
  inferno: { lo: 0.22, hi: 0.97, a: ['#000004', '#1b0c41', '#4a0c6b', '#781c6d', '#a52c60', '#cf4446', '#ed6925', '#fb9b06', '#f7d13d', '#fcffa4'] },
  mako: { lo: 0.22, hi: 1, a: ['#0b0405', '#2b1c35', '#3e356b', '#3e5a99', '#3487a6', '#38aaac', '#60ceac', '#def5e5'] },
  // 'deep': indigo -> cobalt -> cyan -> lime (monotone lightness ramp, vivid on the abyss)
  deep: { lo: 0, hi: 1, a: ['#3b2a8c', '#2f55c0', '#1f8dcc', '#22bdbf', '#5fdb98', '#b9f07a', '#f4ffa8'] },
};
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mixRgb = (c, t, w) => `rgb(${Math.round(lerp(c[0], t, w))},${Math.round(lerp(c[1], t, w))},${Math.round(lerp(c[2], t, w))})`;
function samplePalette(def, t) {
  const a = def.a, u = clamp(lerp(def.lo, def.hi, t), 0, 1) * (a.length - 1);
  const i = Math.min(a.length - 2, Math.floor(u)), f = u - i;
  const p = hexRgb(a[i]), q = hexRgb(a[i + 1]);
  return [lerp(p[0], q[0], f), lerp(p[1], q[1], f), lerp(p[2], q[2], f)];
}

// Glow sprite in an explicit rgb colour; same radial profile as makeGlow(..., coreWhite=true).
function makeGlowRgb(c, extent = 1) {
  const cv = makeCanvas(SPRITE, SPRITE);
  const g = cv.getContext('2d');
  const m = SPRITE / 2;
  const grd = g.createRadialGradient(m, m, 0, m, m, m);
  const e = 1 / extent;
  const rgba = (k, w, a) => `rgba(${Math.round(lerp(c[0] * k, 255, w))},${Math.round(lerp(c[1] * k, 255, w))},${Math.round(lerp(c[2] * k, 255, w))},${a})`;
  grd.addColorStop(0, rgba(1, 0.6, 1));
  grd.addColorStop(0.12 * e, rgba(1, 0.08, 0.72));
  grd.addColorStop(0.35 * e, rgba(0.85, 0, 0.24));
  if (extent >= 1) grd.addColorStop(0.65, rgba(0.65, 0, 0.065));
  else {
    const a = 0.35 * e;
    grd.addColorStop(a + (1 - a) * 0.45, rgba(0.65, 0, 0.065));
    grd.addColorStop(a + (1 - a) * 0.78, rgba(0.6, 0, 0.016));
  }
  grd.addColorStop(1, rgba(0.55, 0, 0));
  g.fillStyle = grd;
  g.fillRect(0, 0, SPRITE, SPRITE);
  return cv;
}

const paletteCache = new Map();
function getPalette(name) {
  let p = paletteCache.get(name);
  if (p) return p;
  const def = PALETTES[name];
  const stops = [], glow = [], rgb = [];
  for (let i = 0; i < LENS_STOPS; i++) {
    const c = samplePalette(def, i / (LENS_STOPS - 1));
    rgb.push(c);
    const img = makeGlowRgb(c);
    glow.push(img);
    stops.push({
      i, img,
      fill: mixRgb([c[0] * 0.2, c[1] * 0.2, c[2] * 0.2], 0, 0),       // predator body fill (dark)
      fill2: mixRgb([c[0] * 0.34, c[1] * 0.34, c[2] * 0.34], 0, 0),   // grazer bell fill
      stroke: mixRgb(c, 255, 0.12),
      accent: mixRgb(c, 255, 0.32),
      bright: mixRgb(c, 255, 0.55),
    });
  }
  const css = `linear-gradient(90deg, ${rgb.filter((_, i) => i % 4 === 0 || i === LENS_STOPS - 1)
    .map((c) => `rgb(${c.map(Math.round).join(',')})`).join(', ')})`;
  p = { name, stops, glow, rgb, css, tight: new Map() };
  paletteCache.set(name, p);
  return p;
}
function paletteTight(p, extent) {
  let arr = p.tight.get(extent);
  if (!arr) { arr = p.rgb.map((c) => makeGlowRgb(c, extent)); p.tight.set(extent, arr); }
  return arr;
}

// Lens catalogue. kind: 'scalar' (palette by value), 'kin' (dim all but the selected species),
// 'field' (overlay under creatures; creatures keep their species hue), 'none' (default look).
// range: 'fixed' uses [min, max]; 'robust' uses the population's 3rd..97th percentile; 'full' = min..max.
const LENS_DEFS = {
  species:    { kind: 'none', label: 'Species' },
  diet:       { kind: 'scalar', label: 'Diet', palette: 'diet', range: 'fixed', min: 0, max: 1, lo: 'grazer', hi: 'predator', v: (c) => c.diet },
  speed:      { kind: 'scalar', label: 'Speed', palette: 'plasma', range: 'robust', lo: 'slow', hi: 'fast', v: (c) => c.speed },
  size:       { kind: 'scalar', label: 'Size', palette: 'deep', range: 'robust', lo: 'small', hi: 'large', v: (c) => c.radius },
  sense:      { kind: 'scalar', label: 'Sense', palette: 'mako', range: 'robust', lo: 'short-sighted', hi: 'keen', v: (c) => c.sense },
  generation: { kind: 'scalar', label: 'Generation', palette: 'magma', range: 'full', lo: 'gen', hi: 'gen', v: (c) => c.generation || 0 },
  age:        { kind: 'scalar', label: 'Age', palette: 'inferno', range: 'fixed', min: 0, max: 1, lo: 'newborn', hi: 'elder', v: (c) => (c.age || 0) / (c.maxAge || 5000) },
  energy:     { kind: 'scalar', label: 'Energy', palette: 'viridis', range: 'fixed', min: 0, max: 1, lo: 'starving', hi: 'well fed', v: (c) => (c.energy || 0) / (c.maxEnergy || 100) },
  kin:        { kind: 'kin', label: 'Kin' },
  density:    { kind: 'field', label: 'Density', palette: 'magma', lo: 'sparse', hi: 'crowded' },
  territory:  { kind: 'field', label: 'Territory', lo: '', hi: '' },
};
export const LENS_NAMES = Object.keys(LENS_DEFS);

const PRED = { L: 0, B: 0, Wd: 0, wig: 0 };        // scratch: no per-creature allocation
function drawPredatorBody(ctx, c, st, r) {
  const sleek = 1 + (c.diet - 0.5) * 0.8;            // more predatory -> longer
  const L = r * 1.5 * sleek, B = r * 1.35, Wd = r * 0.62 / Math.sqrt(sleek);
  const wig = Math.sin(st.phase) * (0.25 + c.thrust * 0.35);
  ctx.beginPath();
  ctx.moveTo(L, 0);
  ctx.quadraticCurveTo(L * 0.55, -Wd * 1.05, -r * 0.1, -Wd);
  ctx.quadraticCurveTo(-B * 0.7, -Wd * 0.6, -B, wig * r * 0.3);
  ctx.quadraticCurveTo(-B * 0.7, Wd * 0.6, -r * 0.1, Wd);
  ctx.quadraticCurveTo(L * 0.55, Wd * 1.05, L, 0);
  ctx.closePath();
  PRED.L = L; PRED.B = B; PRED.Wd = Wd; PRED.wig = wig;
  return PRED;
}

// Creature body in its local frame (origin at the creature, +x = heading); the caller has set the
// transform. `haloA` is the alpha left over from the halo pass (the original single-pass drawing
// let it leak into the tentacles/oral arms, which is part of the look). `fine` = draw small
// details (photophores, jaw, lure, eye, oral arms, canals); otherwise a cheaper silhouette.
// `lc` = lens colour stop (see getPalette) overriding the hue-derived colours, or null/undefined.
// Minimum body stroke width in the body's local units, set by the renderer before its body pass
// so outlines stay crisp (~1 CSS px) when creatures are drawn small. 0 for standalone figures.
let bodyMinLw = 0;
function drawBody(ctx, sprites, time, c, st, vit, haloA, fine, lc) {
  const r = c.radius;
  const pulse = c.pulse || 0;
  const hi = hueIdx(c.hue);
  const h = c.hue;
  const lw = Math.max(0.6, r * 0.12, bodyMinLw);
  ctx.lineWidth = lw;
  const lightBoost = pulse * 25;

  if (c.diet > 0.5) {
    // ---- predator: sleek dart with forked tail and jaw ----
    const { L, B, Wd, wig } = drawPredatorBody(ctx, c, st, r);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.8 * vit + 0.2;
    ctx.fillStyle = lc ? lc.fill : hsl(h, 70, 10 + lightBoost * 0.5);
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = vit;
    ctx.strokeStyle = lc ? (pulse > 0.4 ? lc.bright : lc.stroke) : hsl(h, 100, 58 + lightBoost);
    ctx.stroke();
    // tail fin (forked, wiggling)
    const tx = -B, ty = wig * r * 0.3;
    const fa = wig * 0.9;
    const fl = r * 0.95;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - Math.cos(fa - 0.6) * fl, ty - Math.sin(fa - 0.6) * fl);
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - Math.cos(fa + 0.6) * fl, ty - Math.sin(fa + 0.6) * fl);
    ctx.stroke();
    if (!fine) return;
    // lateral line of photophores
    ctx.fillStyle = lc ? lc.accent : hsl(h + 30, 100, 75);
    for (let k = 0; k < 4; k++) {
      const px = L * 0.35 - k * r * 0.42;
      ctx.globalAlpha = vit * (0.5 + 0.5 * Math.sin(time * 4 - k * 0.9 + c.id));
      ctx.fillRect(px - lw * 0.5, Wd * 0.35 - lw * 0.5, lw, lw);
      ctx.fillRect(px - lw * 0.5, -Wd * 0.35 - lw * 0.5, lw, lw);
    }
    // jaw hint: open V at the snout
    const open = 0.18 + pulse * 0.35 + 0.06 * Math.sin(time * 3 + c.id);
    ctx.globalAlpha = vit;
    ctx.strokeStyle = lc ? lc.bright : hsl(h, 100, 80);
    ctx.lineWidth = lw * 0.8;
    ctx.beginPath();
    ctx.moveTo(L * 0.98, 0);
    ctx.lineTo(L * 0.45, -Math.tan(open) * L * 0.5);
    ctx.moveTo(L * 0.98, 0);
    ctx.lineTo(L * 0.45, Math.tan(open) * L * 0.5 * 0.7);
    ctx.stroke();
    // eye / lure
    ctx.fillStyle = '#fff';
    ctx.globalAlpha = 0.9 * vit;
    ctx.beginPath();
    ctx.arc(L * 0.42, -Wd * 0.4, Math.max(0.5, r * 0.11), 0, TAU);
    ctx.fill();
    if (c.diet > 0.75) {
      // anglerfish lure
      const lx = L * 0.9 + Math.sin(time * 2 + c.id) * r * 0.2, ly = -Wd * 1.9;
      ctx.globalAlpha = 0.9 * vit * 0.6;
      ctx.strokeStyle = lc ? lc.stroke : hsl(h, 80, 60);
      ctx.lineWidth = lw * 0.5;
      ctx.beginPath();
      ctx.moveTo(L * 0.3, -Wd * 0.85);
      ctx.quadraticCurveTo(L * 0.7, -Wd * 2.2, lx, ly);
      ctx.stroke();
      const ls = r * (0.9 + pulse);
      ctx.globalAlpha = vit * (0.7 + 0.3 * Math.sin(time * 5 + c.id));
      ctx.drawImage(lc ? lc.img : sprites.glow[(hi + 3) % HUE_BUCKETS], lx - ls, ly - ls, ls * 2, ls * 2);
    }
  } else {
    // ---- grazer: pulsing jellyfish bell with trailing tentacles ----
    const contract = Math.sin(st.phase);
    const bw = r * (1 + 0.12 * contract);          // half-width of bell
    const bl = r * (0.95 - 0.12 * contract);       // bell depth along heading
    const back = -r * 0.25;
    // tentacles (fewer when drawn small)
    const nT = fine ? 4 + Math.round((1 - c.diet) * 3) : 3;
    const tl = r * (2.2 + (1 - c.diet) * 1.4);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = haloA * 0.55 * vit;
    ctx.strokeStyle = lc ? lc.stroke : hsl(h, 90, 62 + lightBoost);
    ctx.lineWidth = lw * 0.7;
    ctx.beginPath();
    const tph = time * (1.6 + c.thrust * 2) + c.id * 0.37;
    for (let k = 0; k < nT; k++) {
      const fy = ((k + 0.5) / nT - 0.5) * 2 * bw * 0.8;
      const ph = tph + k * 0.9;
      const s1 = Math.sin(ph) * r * 0.45, s2 = Math.sin(ph - 1.4) * r * 0.75;
      ctx.moveTo(back, fy);
      ctx.bezierCurveTo(back - tl * 0.35, fy + s1, back - tl * 0.7, fy * 0.7 + s2, back - tl, fy * 0.5 + s2 * 1.2);
    }
    ctx.stroke();
    if (fine) {
      // oral arms (short frilly centre)
      ctx.globalAlpha = haloA * 0.5 * vit;
      ctx.strokeStyle = lc ? lc.accent : hsl(h + 20, 100, 75);
      ctx.lineWidth = lw * 1.3;
      ctx.beginPath();
      const ph0 = time * 2 + c.id;
      ctx.moveTo(back, 0);
      ctx.quadraticCurveTo(back - r * 0.6, Math.sin(ph0) * r * 0.3, back - r * 1.1, Math.sin(ph0 - 1) * r * 0.4);
      ctx.stroke();
    }
    // bell
    ctx.beginPath();
    ctx.moveTo(back, -bw);
    ctx.bezierCurveTo(back + bl * 0.6, -bw * 1.05, back + bl * 1.25, -bw * 0.55, back + bl * 1.25, 0);
    ctx.bezierCurveTo(back + bl * 1.25, bw * 0.55, back + bl * 0.6, bw * 1.05, back, bw);
    if (fine) {
      // scalloped rim
      const sc = 4;
      for (let k = sc; k > 0; k--) {
        const y0 = bw - ((sc - k + 1) * 2 * bw) / sc;
        const ym = y0 + bw / sc;
        ctx.quadraticCurveTo(back - r * 0.18, ym, back, y0);
      }
    }
    ctx.closePath();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.55 * vit + 0.15;
    ctx.fillStyle = lc ? lc.fill2 : hsl(h, 70, 22 + lightBoost * 0.6);
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = vit;
    ctx.strokeStyle = lc ? (pulse > 0.4 ? lc.bright : lc.stroke) : hsl(h, 100, 62 + lightBoost);
    ctx.lineWidth = lw;
    ctx.stroke();
    if (!fine) return;
    // inner radial canals
    ctx.globalAlpha = 0.45 * vit;
    ctx.strokeStyle = lc ? lc.accent : hsl(h + 15, 100, 72);
    ctx.lineWidth = lw * 0.6;
    ctx.beginPath();
    for (let k = -1; k <= 1; k++) {
      ctx.moveTo(back + r * 0.05, k * bw * 0.45);
      ctx.quadraticCurveTo(back + bl * 0.7, k * bw * 0.4, back + bl * 1.05, k * bw * 0.15);
    }
    ctx.stroke();
  }
}

const vitality = (c) => 0.28 + 0.72 * Math.sqrt(clamp(c.energy / (c.maxEnergy || 100), 0, 1)); // dim when starving
const haloAlpha = (c, vit) => clamp((0.2 + 0.5 * (c.glow ?? 0.5)) * vit + (c.pulse || 0) * 0.45, 0, 1);
const haloSize = (c) => c.radius * (3.2 + (c.glow ?? 0.5) * 4.6) * (1 + (c.pulse || 0) * 0.7);

// Shared single-creature drawing (used by drawCreatureFigure). `base()` must (re)apply the
// transform in which c.x/c.y are expressed. The main renderer uses batched passes instead
// (halos -> bodies -> nuclei) with the same building blocks.
function drawCreatureOn(ctx, sprites, time, base, c, st, lodPx) {
  const r = c.radius;
  const vit = 0.28 + 0.72 * Math.sqrt(clamp(c.energy / (c.maxEnergy || 100), 0, 1));
  const pulse = c.pulse || 0;
  const hi = hueIdx(c.hue);
  st.alpha = vit;

  // halo
  ctx.globalCompositeOperation = 'lighter';
  const hs = haloSize(c);
  const hA = haloAlpha(c, vit);
  ctx.globalAlpha = hA;
  ctx.drawImage(sprites.glow[hi], c.x - hs, c.y - hs, hs * 2, hs * 2);

  if (lodPx < 2.2) {   // tiny on screen: halo + dot is enough
    ctx.globalAlpha = 0.9 * vit;
    const cs = r * 1.1;
    ctx.drawImage(sprites.glow[hi], c.x - cs, c.y - cs, cs * 2, cs * 2);
    ctx.globalAlpha = 1;
    return;
  }

  const ang = c.angle || 0;
  const cos = Math.cos(ang), sin = Math.sin(ang);
  base();
  ctx.transform(cos, sin, -sin, cos, c.x, c.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawBody(ctx, sprites, time, c, st, vit, hA, true);

  // bright nucleus
  base();
  ctx.globalCompositeOperation = 'lighter';
  const cs = r * (0.9 + pulse * 0.8);
  ctx.globalAlpha = clamp(0.55 * vit + pulse * 0.5, 0, 1);
  ctx.drawImage(sprites.glow[hi], c.x - cs, c.y - cs, cs * 2, cs * 2);
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- standalone figure
// Draw one creature (or creature-like object: radius, hue, glow, diet, thrust, pulse,
// energy/maxEnergy optional, id optional, angle optional) on any 2D context, centred at
// (x, y) in the context's current coordinate space, scaled by `scale`. `time` is seconds
// and drives tail/tentacle animation. Restores transform, alpha and composite afterwards.
let figureSprites = null;
export function drawCreatureFigure(ctx, creatureLike, x, y, scale = 1, time = 0) {
  if (!figureSprites) figureSprites = buildSprites();
  const m = ctx.getTransform();
  const prevAlpha = ctx.globalAlpha, prevOp = ctx.globalCompositeOperation;
  const src = creatureLike || {};
  const c = {
    id: src.id ?? 0, x: 0, y: 0, angle: src.angle ?? 0,
    radius: src.radius ?? 8, hue: src.hue ?? 190, glow: src.glow ?? 0.6, diet: src.diet ?? 0,
    thrust: src.thrust ?? 0.5, pulse: src.pulse ?? 0,
    energy: src.energy ?? 1, maxEnergy: src.maxEnergy ?? 1,
  };
  const st = { phase: src.phase ?? time * (2.5 + c.thrust * 11), alpha: 1 };
  const base = () => { ctx.setTransform(m); ctx.translate(x, y); ctx.scale(scale, scale); };
  base();
  drawCreatureOn(ctx, figureSprites, time, base, c, st, c.radius * scale * 10);
  ctx.setTransform(m);
  ctx.globalAlpha = prevAlpha;
  ctx.globalCompositeOperation = prevOp;
}

// ---------------------------------------------------------------- geography (rocks / vents)
// Small deterministic PRNG so cached decorations are stable per world.
function hashRng(seed) {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth closed blob through the midpoints of a polygon (stays inside its hull).
function blobPath(g, pts) {
  const n = pts.length;
  if (n < 3) return;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  g.beginPath();
  g.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const p = pts[i], m = mid(p, pts[(i + 1) % n]);
    g.quadraticCurveTo(p[0], p[1], m[0], m[1]);
  }
  g.closePath();
}

const ROCK_RES = 2.5;   // sprite px per world unit
function buildRockSprite(rock, idx) {
  const rnd = hashRng(Math.round(rock.x * 7 + rock.y * 13 + idx * 101));
  const pad = 30;
  const R = rock.r * 1.08 + pad;
  const size = Math.min(1100, Math.ceil(R * 2 * ROCK_RES));
  const k = size / (R * 2);
  const cv = makeCanvas(size, size);
  const g = cv.getContext('2d');
  g.setTransform(k, 0, 0, k, (R - rock.x) * k, (R - rock.y) * k);
  const pts = rock.pts && rock.pts.length >= 3 ? rock.pts
    : Array.from({ length: 10 }, (_, i) => [rock.x + Math.cos(i / 10 * TAU) * rock.r, rock.y + Math.sin(i / 10 * TAU) * rock.r]);
  // occlusion halo: the reef darkens the water around it
  const halo = g.createRadialGradient(rock.x, rock.y + 6, rock.r * 0.7, rock.x, rock.y + 6, rock.r + pad);
  halo.addColorStop(0, 'rgba(0,0,6,0.6)');
  halo.addColorStop(1, 'rgba(0,0,6,0)');
  g.fillStyle = halo;
  g.fillRect(rock.x - R, rock.y - R, R * 2, R * 2);
  // basalt body, lit faintly from above
  blobPath(g, pts);
  const body = g.createLinearGradient(0, rock.y - rock.r, 0, rock.y + rock.r);
  body.addColorStop(0, 'rgb(24,32,44)');
  body.addColorStop(0.45, 'rgb(11,15,23)');
  body.addColorStop(1, 'rgb(4,5,9)');
  g.fillStyle = body;
  g.fill();
  g.save();
  g.clip();
  // facets: a few angular planes of slightly different tone
  for (let i = 0; i < 7; i++) {
    const a = rnd() * TAU, d = rnd() * rock.r * 0.7;
    const cx = rock.x + Math.cos(a) * d, cy = rock.y + Math.sin(a) * d;
    const s = rock.r * (0.25 + rnd() * 0.35);
    g.beginPath();
    for (let j = 0; j < 5; j++) {
      const b = (j / 5) * TAU + rnd() * 0.6;
      g[j ? 'lineTo' : 'moveTo'](cx + Math.cos(b) * s, cy + Math.sin(b) * s * 0.8);
    }
    g.closePath();
    const up = cy < rock.y;
    g.fillStyle = up ? `rgba(80,105,140,${0.05 + rnd() * 0.07})` : `rgba(0,0,0,${0.14 + rnd() * 0.16})`;
    g.fill();
  }
  // cracks
  g.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    let x = rock.x + (rnd() - 0.5) * rock.r * 0.8, y = rock.y + (rnd() - 0.5) * rock.r * 0.8;
    let a = rnd() * TAU;
    g.beginPath();
    g.moveTo(x, y);
    const segs = 3 + ((rnd() * 4) | 0);
    for (let j = 0; j < segs; j++) {
      a += (rnd() - 0.5) * 1.2;
      const l = rock.r * (0.08 + rnd() * 0.14);
      x += Math.cos(a) * l; y += Math.sin(a) * l;
      g.lineTo(x, y);
    }
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.lineWidth = 1.6;
    g.stroke();
    g.strokeStyle = 'rgba(90,120,160,0.07)';
    g.lineWidth = 0.7;
    g.translate(0.8, 0.8); g.stroke(); g.translate(-0.8, -0.8);
  }
  // pitted basalt grain
  for (let i = 0; i < rock.r * 3; i++) {
    const a = rnd() * TAU, d = Math.sqrt(rnd()) * rock.r;
    const x = rock.x + Math.cos(a) * d, y = rock.y + Math.sin(a) * d;
    const light = rnd() < 0.35 && y < rock.y + rock.r * 0.2;
    g.fillStyle = light ? `rgba(110,140,180,${0.05 + rnd() * 0.08})` : `rgba(0,0,0,${0.25 + rnd() * 0.3})`;
    const s = 0.6 + rnd() * 1.8;
    g.fillRect(x, y, s, s * (0.6 + rnd() * 0.6));
  }
  // bottom shading
  const sh = g.createRadialGradient(rock.x, rock.y + rock.r * 0.9, 0, rock.x, rock.y + rock.r * 0.9, rock.r * 1.2);
  sh.addColorStop(0, 'rgba(0,0,0,0.5)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = sh;
  g.fillRect(rock.x - R, rock.y - R, R * 2, R * 2);
  g.restore();
  // rim light (strong on top, fading below)
  blobPath(g, pts);
  const rim = g.createLinearGradient(0, rock.y - rock.r, 0, rock.y + rock.r);
  rim.addColorStop(0, 'rgba(130,190,240,0.5)');
  rim.addColorStop(0.5, 'rgba(70,120,180,0.16)');
  rim.addColorStop(1, 'rgba(40,70,120,0.04)');
  g.strokeStyle = rim;
  g.lineWidth = 1.8;
  g.stroke();
  // bioluminescent moss specks along the edges
  g.globalCompositeOperation = 'lighter';
  const specks = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n], r2 = pts[(i + 2) % n];
    // sample along the smoothed edge (midpoint curve) and nudge slightly inward
    const count = 2 + ((rnd() * 4) | 0);
    for (let j = 0; j < count; j++) {
      const t = rnd();
      const m1x = (p[0] + q[0]) / 2, m1y = (p[1] + q[1]) / 2, m2x = (q[0] + r2[0]) / 2, m2y = (q[1] + r2[1]) / 2;
      const u = 1 - t;
      let x = u * u * m1x + 2 * u * t * q[0] + t * t * m2x, y = u * u * m1y + 2 * u * t * q[1] + t * t * m2y;
      const inward = 1 + rnd() * 5;
      const dx = rock.x - x, dy = rock.y - y, d = Math.hypot(dx, dy) || 1;
      x += (dx / d) * inward; y += (dy / d) * inward;
      const hue = rnd() < 0.8 ? 150 + rnd() * 40 : 270 + rnd() * 30;
      const s = 1.2 + rnd() * 2.6;
      const grd = g.createRadialGradient(x, y, 0, x, y, s * 2.2);
      grd.addColorStop(0, `hsla(${hue},100%,75%,0.75)`);
      grd.addColorStop(0.4, `hsla(${hue},100%,55%,0.22)`);
      grd.addColorStop(1, `hsla(${hue},100%,50%,0)`);
      g.fillStyle = grd;
      g.fillRect(x - s * 2.2, y - s * 2.2, s * 4.4, s * 4.4);
      if (rnd() < 0.3) specks.push({ x, y, hue, s: s * 3.5, ph: rnd() * TAU, sp: 0.6 + rnd() * 1.4 });
    }
  }
  return { canvas: cv, small: downsample(cv, 0.3), x: rock.x - R, y: rock.y - R, w: R * 2, h: R * 2, r: rock.r, cx: rock.x, cy: rock.y, specks };
}

// Lower-resolution copy for zoomed-out views (cheaper to blit than shrinking the big one each frame).
function downsample(src, f) {
  const c = makeCanvas(Math.max(1, Math.round(src.width * f)), Math.max(1, Math.round(src.height * f)));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

function buildVentShape(v, idx) {
  const rnd = hashRng(Math.round(v.x * 11 + v.y * 17 + idx * 131));
  const a0 = rnd() * Math.PI;
  const arms = [];
  for (const dir of [0, Math.PI]) {
    const pts = [[v.x, v.y]];
    let x = v.x, y = v.y, a = a0 + dir;
    const L = 16 + rnd() * 18;
    for (let j = 0; j < 5; j++) {
      a += (rnd() - 0.5) * 0.9;
      x += Math.cos(a) * L / 5; y += Math.sin(a) * L / 5 * 0.7;
      pts.push([x, y]);
    }
    arms.push(pts);
  }
  // small side cracks
  for (let i = 0; i < 3; i++) {
    const base = arms[i % 2][1 + ((rnd() * 3) | 0)];
    const a = rnd() * TAU, l = 5 + rnd() * 8;
    arms.push([[base[0], base[1]], [base[0] + Math.cos(a) * l * 0.6, base[1] + Math.sin(a) * l * 0.4], [base[0] + Math.cos(a + 0.4) * l, base[1] + Math.sin(a + 0.4) * l * 0.7]]);
  }
  // jagged mineral crust around the mouth (pre-rendered once)
  const crust = [];
  const cn = 14;
  for (let i = 0; i < cn; i++) {
    const a = (i / cn) * TAU + (rnd() - 0.5) * 0.3;
    const d = 26 + rnd() * 14 + (Math.abs(Math.cos(a - a0)) * 12);
    crust.push([v.x + Math.cos(a) * d, v.y + Math.sin(a) * d * 0.72]);
  }
  const pad = 70, R = 70;
  const k = 2.5, size = Math.ceil(R * 2 * k);
  const cv = makeCanvas(size, size);
  const g = cv.getContext('2d');
  g.setTransform(k, 0, 0, k, (R - v.x) * k, (R - v.y) * k);
  const shade = g.createRadialGradient(v.x, v.y, 10, v.x, v.y, pad);
  shade.addColorStop(0, 'rgba(0,0,0,0.5)');
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = shade;
  g.fillRect(v.x - R, v.y - R, R * 2, R * 2);
  blobPath(g, crust);
  const body = g.createRadialGradient(v.x, v.y, 2, v.x, v.y, 44);
  body.addColorStop(0, 'rgb(46,22,10)');
  body.addColorStop(0.35, 'rgb(20,12,10)');
  body.addColorStop(1, 'rgb(7,7,10)');
  g.fillStyle = body;
  g.fill();
  g.strokeStyle = `hsla(${v.hue ?? 40},70%,40%,0.25)`;
  g.lineWidth = 1.2;
  g.stroke();
  // mineral nubs (chimney stubs) catching warm light from below
  for (let i = 0; i < 7; i++) {
    const a = rnd() * TAU, d = 10 + rnd() * 22;
    const x = v.x + Math.cos(a) * d, y = v.y + Math.sin(a) * d * 0.72, r = 2 + rnd() * 4;
    const ng = g.createRadialGradient(x, y + r * 0.4, 0, x, y, r);
    ng.addColorStop(0, `hsla(${v.hue ?? 40},80%,30%,0.9)`);
    ng.addColorStop(1, 'rgba(8,7,9,0.95)');
    g.fillStyle = ng;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }
  return { arms, emit: arms[0].concat(arms[1]), bub: 0, crust: { canvas: cv, small: downsample(cv, 0.3), x: v.x - R, y: v.y - R, s: R * 2 } };
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const sprites = buildSprites();
  canvas.style.touchAction = 'none';
  // Guarantee a CSS size independent of the backing store, otherwise
  // clientWidth tracks canvas.width and the canvas grows every frame.
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', display: 'block' });

  let dpr = 1, W = 1, H = 1;           // W,H in CSS px
  const camera = { x: 0, y: 0, zoom: 1 };
  let fittedFor = null;                  // "w x h" of world we last auto-fit to
  let userMoved = false;
  let followId = null, selectedId = null, hoverId = null;
  let time = 0, frame = 0;
  let lastWorld = null;
  let followListener = null;

  const anim = new Map();                // creature id -> { phase, trail[], seen, tAcc }
  const particles = [];
  let pIdx = 0;
  const rings = [];
  let eatBudget = 0;

  // geography caches (rebuilt when the world object / its rocks change)
  let rockCacheWorld = null, rockCacheRocks = null, rockSprites = [];
  const ventShapes = new WeakMap();
  const bubbles = [];
  const MAX_BUBBLES = 220;
  let seasonTint = 0, seasonTintWorld = null, seasonFlash = 0, seasonFlashHue = 130;
  let rayGradKey = '', rayGrads = [];
  let quality = 2, qualityOverride = null;  // adaptive quality level (see updateQuality)

  // ---------- lenses ----------
  // lensName null => default rendering, untouched. Scalar lenses resolve a palette stop per creature
  // (st.lc); 'kin' dims (st.dim); field lenses paint a coarse grid overlay under the creatures.
  let lensName = null, lensDef = null, lensPal = null;
  let lensLo = 0, lensHi = 1, lensRangeAt = -1e9, lensKinSpecies = null;
  const lensInfo = { name: null, label: 'Species', kind: 'none', lo: '', hi: '', min: null, max: null, gradient: null, species: null };
  const lensVals = [];
  function setLens(name) {
    const def = name && LENS_DEFS[name];
    lensName = def && def.kind !== 'none' ? name : null;
    lensDef = lensName ? def : null;
    lensPal = lensDef && lensDef.palette ? getPalette(lensDef.palette) : null;
    lensRangeAt = -1e9;
    fieldAt = -1e9;
    if (lensDef && lensDef.range === 'fixed') { lensLo = lensDef.min; lensHi = lensDef.max; }
    syncLensInfo();
  }
  function syncLensInfo() {
    const d = lensDef || LENS_DEFS.species;
    lensInfo.name = lensName;
    lensInfo.label = d.label;
    lensInfo.kind = d.kind;
    lensInfo.lo = d.lo || '';
    lensInfo.hi = d.hi || '';
    lensInfo.gradient = lensPal ? lensPal.css : null;
    lensInfo.min = d.kind === 'scalar' ? lensLo : d.kind === 'field' && lensName === 'density' ? 0 : null;
    lensInfo.max = d.kind === 'scalar' ? lensHi : d.kind === 'field' && lensName === 'density' ? fieldMaxShown : null;
    lensInfo.species = lensKinSpecies;
  }
  // Called once per frame while a lens is active (cheap; range refresh ~4x/s).
  function lensPrep(world, creatures) {
    if (lensDef.kind === 'kin') {
      if (selectedId == null) lensKinSpecies = null;
      else { const sel = findById(creatures, selectedId); if (sel) lensKinSpecies = sel.speciesId; } // keep last if it died
      lensInfo.species = lensKinSpecies;
      return;
    }
    if (lensDef.kind !== 'scalar' || lensDef.range === 'fixed') return;
    if (time - lensRangeAt < 0.25 && lensRangeAt > 0) return;
    const first = lensRangeAt < 0;
    lensRangeAt = time;
    const n = creatures.length;
    if (!n) return;
    const v = lensDef.v;
    let lo, hi;
    if (lensDef.range === 'full') {
      lo = Infinity; hi = -Infinity;
      for (let i = 0; i < n; i++) { const x = v(creatures[i]); if (x < lo) lo = x; if (x > hi) hi = x; }
    } else {
      lensVals.length = n;
      for (let i = 0; i < n; i++) lensVals[i] = v(creatures[i]);
      lensVals.sort((a, b) => a - b);
      lo = lensVals[Math.floor((n - 1) * 0.03)]; hi = lensVals[Math.ceil((n - 1) * 0.97)];
    }
    if (!(hi - lo > 1e-6)) hi = lo + 1;
    if (first || lensDef.range === 'full') { lensLo = lo; lensHi = hi; }
    else { lensLo = lerp(lensLo, lo, 0.35); lensHi = lerp(lensHi, hi, 0.35); }
    lensInfo.min = lensLo; lensInfo.max = lensHi;
  }

  // ---- field overlays (density / territory): coarse grid -> tiny canvas -> smooth upscale
  const FGX = 64, FGY = 40, FUP = 4;                   // grid cells; upscale factor of the mid canvas
  const fieldSmall = makeCanvas(FGX, FGY), fieldMid = makeCanvas(FGX * FUP, FGY * FUP);
  const fsCtx = fieldSmall.getContext('2d'), fmCtx = fieldMid.getContext('2d');
  const fieldImg = fsCtx.createImageData(FGX, FGY);
  const fGrid = new Float32Array(FGX * FGY), fTmp = new Float32Array(FGX * FGY);
  let fSpecies = new Float32Array(0);
  let fieldAt = -1e9, fieldMax = 4, fieldMaxShown = 0, fieldWorld = null;
  const KERN = [0.25, 0.5, 1, 0.5, 0.25];              // separable splat kernel (5x5)
  function blurGrid(a, tmp, passes) {
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < FGY; y++) {
        const o = y * FGX;
        for (let x = 0; x < FGX; x++) {
          const l = a[o + (x > 0 ? x - 1 : x)], r = a[o + (x < FGX - 1 ? x + 1 : x)];
          tmp[o + x] = (l + 2 * a[o + x] + r) * 0.25;
        }
      }
      for (let y = 0; y < FGY; y++) {
        const o = y * FGX, u = (y > 0 ? y - 1 : y) * FGX, d = (y < FGY - 1 ? y + 1 : y) * FGX;
        for (let x = 0; x < FGX; x++) a[o + x] = (tmp[u + x] + 2 * tmp[o + x] + tmp[d + x]) * 0.25;
      }
    }
  }
  function updateField(world, first) {
    const creatures = world.creatures;
    const sx = FGX / world.width, sy = FGY / world.height;
    const data = fieldImg.data;
    if (lensName === 'density') {
      fGrid.fill(0);
      for (let i = 0; i < creatures.length; i++) {
        const c = creatures[i];
        const gx = c.x * sx - 0.5, gy = c.y * sy - 0.5;
        const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
        const w = 0.6 + c.radius / 10;              // bigger bodies weigh a little more
        for (let j = 0; j < 4; j++) {
          const xx = x0 + (j & 1), yy = y0 + (j >> 1);
          if (xx < 0 || yy < 0 || xx >= FGX || yy >= FGY) continue;
          fGrid[yy * FGX + xx] += w * ((j & 1) ? fx : 1 - fx) * ((j >> 1) ? fy : 1 - fy);
        }
      }
      blurGrid(fGrid, fTmp, 2);
      let mx = 0;
      for (let i = 0; i < fGrid.length; i++) if (fGrid[i] > mx) mx = fGrid[i];
      const target = Math.max(0.8, mx * 0.75);           // top quarter saturates: hotspots read as hot
      fieldMax = first ? target : lerp(fieldMax, target, 0.3);
      fieldMaxShown = fieldMax / (sx * sy) * 1e6 / 1.1 / 0.75;  // ≈ creatures per million unit² (legend only)
      const rgb = lensPal.rgb;
      for (let i = 0; i < fGrid.length; i++) {
        const t = Math.min(1, fGrid[i] / fieldMax);
        const k = i * 4;
        if (t < 0.05) { data[k + 3] = 0; continue; }
        const c = rgb[Math.min(LENS_STOPS - 1, (t * LENS_STOPS) | 0)];
        data[k] = c[0]; data[k + 1] = c[1]; data[k + 2] = c[2];
        data[k + 3] = Math.round(255 * Math.min(0.8, Math.pow(t, 0.9) * 0.8));
      }
    } else {
      // territory: per-species weight grids, then argmax per cell
      const slot = new Map();
      const hues = [];
      for (let i = 0; i < creatures.length; i++) {
        const id = creatures[i].speciesId;
        if (!slot.has(id)) { slot.set(id, hues.length); hues.push(world.species?.get?.(id)?.hue ?? creatures[i].hue); }
      }
      const S = hues.length, N = FGX * FGY;
      if (fSpecies.length < S * N) fSpecies = new Float32Array(S * N * 1.5 | 0);
      fSpecies.fill(0, 0, S * N);
      for (let i = 0; i < creatures.length; i++) {
        const c = creatures[i];
        const base = slot.get(c.speciesId) * N;
        const cx = Math.floor(c.x * sx), cy = Math.floor(c.y * sy);
        for (let dy = -2; dy <= 2; dy++) {
          const yy = cy + dy;
          if (yy < 0 || yy >= FGY) continue;
          const ky = KERN[dy + 2];
          for (let dx = -2; dx <= 2; dx++) {
            const xx = cx + dx;
            if (xx < 0 || xx >= FGX) continue;
            fSpecies[base + yy * FGX + xx] += ky * KERN[dx + 2];
          }
        }
      }
      const owner = fTmp;   // reuse: owner slot per cell (-1 none)
      for (let p = 0; p < N; p++) {
        let best = -1, bw = 0, tot = 0;
        for (let s = 0; s < S; s++) { const w = fSpecies[s * N + p]; tot += w; if (w > bw) { bw = w; best = s; } }
        owner[p] = bw > 0.12 ? best : -1;
        fGrid[p] = tot > 0 ? (bw / tot) * Math.min(1, bw / 0.9) : 0;   // purity x presence
      }
      for (let y = 0; y < FGY; y++) {
        for (let x = 0; x < FGX; x++) {
          const p = y * FGX + x, k = p * 4, o = owner[p];
          if (o < 0) { data[k + 3] = 0; continue; }
          // contested border: a neighbour owned by another species -> fade, giving soft seams
          const edge = (x > 0 && owner[p - 1] >= 0 && owner[p - 1] !== o) || (x < FGX - 1 && owner[p + 1] >= 0 && owner[p + 1] !== o)
            || (y > 0 && owner[p - FGX] >= 0 && owner[p - FGX] !== o) || (y < FGY - 1 && owner[p + FGX] >= 0 && owner[p + FGX] !== o);
          const c = hslToRgb(hues[o], 85, 52);
          data[k] = c[0]; data[k + 1] = c[1]; data[k + 2] = c[2];
          data[k + 3] = Math.round(255 * (0.1 + 0.34 * fGrid[p]) * (edge ? 0.45 : 1));
        }
      }
    }
    fsCtx.putImageData(fieldImg, 0, 0);
    fmCtx.clearRect(0, 0, fieldMid.width, fieldMid.height);
    fmCtx.imageSmoothingEnabled = true;
    fmCtx.imageSmoothingQuality = 'high';
    // soften cell edges (~1 cell); ignored where canvas filters are unsupported (JS blur still applies)
    fmCtx.filter = lensName === 'density' ? 'blur(3px)' : 'blur(5px)';
    fmCtx.drawImage(fieldSmall, 0, 0, fieldMid.width, fieldMid.height);
    fmCtx.filter = 'none';
    fieldWorld = world;
    if (lensName === 'density') lensInfo.max = fieldMaxShown;
  }
  function drawField(world) {
    if (time - fieldAt >= 0.25 || fieldWorld !== world) { const first = fieldAt < -1e8; fieldAt = time; updateField(world, first); }
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = lensName === 'density' ? 'lighter' : 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(fieldMid, 0, 0, world.width, world.height);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- sizing ----------
  let vignette = null, vignetteKey = '';
  function resize() {
    const cw = Math.max(1, canvas.clientWidth || window.innerWidth);
    const ch = Math.max(1, canvas.clientHeight || window.innerHeight);
    const d = Math.min(window.devicePixelRatio || 1, 2);   // DPR capped at 2: 2.5-3x costs ~50-125% more fill for little visible gain
    if (cw === W && ch === H && d === dpr && canvas.width === Math.round(cw * d)) return;
    const firstOrUnmoved = !userMoved;
    W = cw; H = ch; dpr = d;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    initSnow();
    if (firstOrUnmoved && lastWorld) introFit(lastWorld);
  }
  window.addEventListener('resize', resize);

  function fitZoom(world) {
    return clamp(Math.min(W / world.width, H / world.height) * 0.94, ZOOM_MIN, ZOOM_MAX);
  }
  function fit(world) {
    camera.x = world.width / 2;
    camera.y = world.height / 2;
    camera.zoom = fitZoom(world);
    fittedFor = world.width + 'x' + world.height;
  }
  // Opening view: close enough that an average creature body reads (~14 CSS px across on a
  // desktop, ~9 px on a phone), centred on the densest patch of creatures. fitWorld() still gives
  // the explicit whole-world view, and zooming out reaches it.
  function introFit(world) {
    fit(world);
    const cs = world.creatures || [];
    let sr = 0;
    for (let i = 0; i < cs.length; i++) sr += cs[i].radius || 0;
    const avgR = cs.length ? sr / cs.length : 8;
    const bodyPx = Math.min(W, H) < 600 ? 9 : 14;
    camera.zoom = clamp(Math.max(camera.zoom, bodyPx / (2 * Math.max(avgR, 2))), ZOOM_MIN, ZOOM_MAX);
    if (cs.length) {
      // densest viewport-sized window: bin into a coarse grid, then sum a box of cells
      const vw = W / camera.zoom, vh = H / camera.zoom;
      const cell = Math.max(80, Math.min(vw, vh) / 3);
      const gx = Math.max(1, Math.ceil(world.width / cell)), gy = Math.max(1, Math.ceil(world.height / cell));
      const grid = new Float32Array(gx * gy);
      for (let i = 0; i < cs.length; i++) {
        const ix = clamp(Math.floor(cs[i].x / cell), 0, gx - 1), iy = clamp(Math.floor(cs[i].y / cell), 0, gy - 1);
        grid[iy * gx + ix]++;
      }
      const bx = Math.max(1, Math.round(vw * 0.6 / cell)), by = Math.max(1, Math.round(vh * 0.6 / cell));
      let best = -1, bi = 0, bj = 0;
      for (let j = 0; j + by <= gy || j === 0; j++) {
        for (let i = 0; i + bx <= gx || i === 0; i++) {
          let n = 0;
          for (let v = j; v < Math.min(gy, j + by); v++) for (let u = i; u < Math.min(gx, i + bx); u++) n += grid[v * gx + u];
          // mild preference for the middle of the world on ties
          const cxw = (i + bx / 2) * cell - world.width / 2, cyw = (j + by / 2) * cell - world.height / 2;
          const score = n - (cxw * cxw + cyw * cyw) / (world.width * world.width + world.height * world.height);
          if (score > best) { best = score; bi = i; bj = j; }
        }
      }
      camera.x = Math.min(gx, bi + bx / 2) * cell;
      camera.y = Math.min(gy, bj + by / 2) * cell;
    }
    // keep the opening view inside the water (no darkened outside band) where it fits
    const mx = W / 2 / camera.zoom, my = H / 2 / camera.zoom;
    camera.x = 2 * mx >= world.width ? world.width / 2 : clamp(camera.x, mx, world.width - mx);
    camera.y = 2 * my >= world.height ? world.height / 2 : clamp(camera.y, my, world.height - my);
  }
  function clampCamera() {
    if (!lastWorld) return;
    const mx = W / 2 / camera.zoom, my = H / 2 / camera.zoom;
    const pad = 200;
    const w = lastWorld.width, h = lastWorld.height;
    camera.x = 2 * mx >= w + 2 * pad ? w / 2 : clamp(camera.x, mx - pad, w - mx + pad);
    camera.y = 2 * my >= h + 2 * pad ? h / 2 : clamp(camera.y, my - pad, h - my + pad);
  }

  // ---------- coordinate transforms ----------
  function screenToWorld(sx, sy) {
    return { x: camera.x + (sx - W / 2) / camera.zoom, y: camera.y + (sy - H / 2) / camera.zoom };
  }
  function worldToScreen(wx, wy) {
    return { x: (wx - camera.x) * camera.zoom + W / 2, y: (wy - camera.y) * camera.zoom + H / 2 };
  }

  // ---------- camera controls ----------
  function setFollow(id) {
    const v = id == null ? null : id;
    if (v === followId) return;
    followId = v;
    if (followListener) try { followListener(followId); } catch (e) { /* ignore */ }
  }
  function pan(dx, dy) {
    camera.x -= dx / camera.zoom;
    camera.y -= dy / camera.zoom;
    userMoved = true;
    clampCamera();
  }
  function zoomAt(sx, sy, factor) {
    const before = screenToWorld(sx, sy);
    camera.zoom = clamp(camera.zoom * factor, ZOOM_MIN, ZOOM_MAX);
    if (followId == null) {
      const after = screenToWorld(sx, sy);
      camera.x += before.x - after.x;
      camera.y += before.y - after.y;
    }
    userMoved = true;
    clampCamera();
  }

  // ---------- pointer input ----------
  const pointers = new Map();
  let dragDist = 0, dragged = false, lastDrag = false, pinchPrev = null;
  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function pinchState() {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    pointers.set(e.pointerId, pos(e));
    if (pointers.size === 1) { dragDist = 0; dragged = false; }
    if (pointers.size === 2) { pinchPrev = pinchState(); dragged = true; }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const np = pos(e);
    if (pointers.size === 1) {
      const dx = np.x - p.x, dy = np.y - p.y;
      dragDist += Math.hypot(dx, dy);
      if (!dragged && dragDist > 5) { dragged = true; setFollow(null); }
      if (dragged) pan(dx, dy);
      pointers.set(e.pointerId, np);
    } else if (pointers.size >= 2) {
      pointers.set(e.pointerId, np);
      const s = pinchState();
      if (pinchPrev) {
        if (followId == null) pan(s.mx - pinchPrev.mx, s.my - pinchPrev.my);
        zoomAt(s.mx, s.my, s.d / pinchPrev.d);
      }
      pinchPrev = s;
    }
  });
  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchPrev = null;
    if (pointers.size === 0) lastDrag = dragged;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = pos(e);
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16; else if (e.deltaMode === 2) dy *= 400;
    zoomAt(p.x, p.y, Math.exp(-clamp(dy, -300, 300) * 0.0015));
  }, { passive: false });

  // ---------- marine snow (screen-space parallax layers) ----------
  let snow = [];
  function initSnow() {
    const area = W * H;
    const n = Math.round(clamp(area / 5200, 60, 420));
    snow = [];
    for (let i = 0; i < n; i++) {
      const layer = Math.random();
      const depth = 0.12 + layer * layer * 0.9;    // parallax factor
      snow.push({
        x: Math.random() * (W + 80),
        y: Math.random() * (H + 80),
        depth,
        size: 1.2 + depth * 3.2 + (Math.random() < 0.04 ? 6 : 0),
        a: 0.12 + depth * 0.35,
        fall: 4 + Math.random() * 10,
        sway: Math.random() * TAU,
      });
    }
  }

  // ---------- events ----------
  function addParticle(x, y, vx, vy, life, hue, size, kind) {
    const p = { x, y, vx, vy, life, max: life, hue, size, kind };
    if (particles.length < MAX_PARTICLES) particles.push(p);
    else { particles[pIdx] = p; pIdx = (pIdx + 1) % MAX_PARTICLES; }
  }
  function addRing(x, y, hue, maxR, life, width, bright) {
    if (rings.length >= MAX_RINGS) rings.shift();
    rings.push({ x, y, hue, maxR, life, max: life, width, bright });
  }
  function burst(x, y, hue, n, speed, life, size) {
    if (quality < 2) n = Math.max(1, Math.round(n * (quality === 1 ? 0.6 : 0.35)));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, s = speed * (0.3 + Math.random() * 0.9);
      addParticle(x, y, Math.cos(a) * s, Math.sin(a) * s, life * (0.6 + Math.random() * 0.6),
        hue + (Math.random() - 0.5) * 30, size * (0.6 + Math.random() * 0.8), 0);
    }
  }
  function handleEvents(events) {
    if (!events || !events.length) return;
    // when the sim runs fast, thin out the visual noise
    const heavy = events.length > 60;
    for (const ev of events) {
      const { x, y } = ev; const hue = ev.hue ?? 190;
      if (x == null || y == null) continue;
      switch (ev.type) {
        case 'birth':
          if (heavy && Math.random() < 0.5) break;
          addRing(x, y, hue, 38, 1.1, 1.5, 0.7);
          burst(x, y, hue, heavy ? 3 : 6, 25, 0.9, 3);
          break;
        case 'kill':
          burst(x, y, hue, heavy ? 10 : 22, 90, 1.1, 5);
          addRing(x, y, hue, 30, 0.5, 2.5, 1);
          break;
        case 'death':
          if (ev.cause === 'predation') { burst(x, y, hue, heavy ? 4 : 8, 40, 1.0, 4); break; }
          burst(x, y, hue, heavy ? 6 : 14, ev.cause === 'age' ? 22 : 35, 1.6, 4);
          break;
        case 'eat':
          if (eatBudget <= 0) break;
          eatBudget--;
          burst(x, y, hue, 2, 15, 0.5, 2.5);
          break;
        case 'speciation':
          addRing(x, y, hue, 260, 3.2, 3, 1.6);
          addRing(x, y, hue, 150, 2.2, 2, 1.2);
          burst(x, y, hue, 40, 70, 2.2, 6);
          break;
        case 'extinction':
          addRing(x, y, 220, 140, 3.0, 1.5, 0.45);
          burst(x, y, hue, 16, 18, 2.6, 4);
          break;
        case 'season':
          seasonFlash = 1; seasonFlashHue = hue;
          break;
        case 'bloom':
          for (let i = 0; i < 26; i++) {
            const a = Math.random() * TAU, s = 6 + Math.random() * 30;
            addParticle(x + Math.cos(a) * 20, y + Math.sin(a) * 20, Math.cos(a) * s, Math.sin(a) * s,
              2.5 + Math.random() * 2, 110 + Math.random() * 50, 16 + Math.random() * 26, 1);
          }
          addRing(x, y, 130, 110, 2.6, 2, 0.5);
          break;
      }
    }
  }

  // ---------- drawing helpers ----------
  const BG_STOPS = [
    [-0.2, 22, 70, 110], [0, 12, 44, 78], [0.25, 5, 22, 44], [0.6, 2, 9, 22], [1, 1, 3, 9], [1.2, 0, 1, 4],
  ];
  const bgRGB = [0, 0, 0];
  function bgColorAt(t) {
    // t = depth fraction 0 (surface/top) .. 1 (abyss); writes the colour into bgRGB
    t = clamp(t, -0.2, 1.2);
    bgRGB[0] = 0; bgRGB[1] = 1; bgRGB[2] = 4;
    for (let i = 1; i < BG_STOPS.length; i++) {
      if (t <= BG_STOPS[i][0]) {
        const a = BG_STOPS[i - 1], b = BG_STOPS[i];
        const k = (t - a[0]) / (b[0] - a[0]);
        bgRGB[0] = lerp(a[1], b[1], k); bgRGB[1] = lerp(a[2], b[2], k); bgRGB[2] = lerp(a[3], b[3], k);
        break;
      }
    }
    return bgRGB;
  }

  // Season tint & flash are uniform washes (additive / source-over of a flat colour). Over the opaque
  // background they are affine per channel, so they commute with the gradient's linear interpolation
  // and can be folded into the gradient stops: one full-screen fill instead of up to three.
  const flashRGB = [0, 0, 0];
  function hslToRgb(h, s, l) {
    h = mod(h, 360) / 360; s /= 100; l /= 100;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => {
      t = mod(t, 1);
      return 255 * (t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p);
    };
    flashRGB[0] = f(h + 1 / 3); flashRGB[1] = f(h); flashRGB[2] = f(h - 1 / 3);
    return flashRGB;
  }
  function tintStop(c, world) {
    if (world) {
      if (seasonTint > 0.01) {            // Bloom: faint green wash (additive)
        const a = 0.36 * seasonTint;
        c[0] += 4 * a; c[1] += 26 * a; c[2] += 14 * a;
      } else if (seasonTint < -0.01) {    // Scarcity: colder, darker water (source-over)
        const a = 0.18 * -seasonTint;
        c[0] = c[0] * (1 - a); c[1] = c[1] * (1 - a) + 4 * a; c[2] = c[2] * (1 - a) + 24 * a;
      }
      if (seasonFlash > 0) {              // gentle wash of colour when a season turns (additive)
        const a = 0.045 * Math.sin(seasonFlash * Math.PI);
        const f = hslToRgb(seasonFlashHue, 70, 40);
        c[0] += f[0] * a; c[1] += f[1] * a; c[2] += f[2] * a;
      }
    }
    return `rgb(${clamp(Math.round(c[0]), 0, 255)},${clamp(Math.round(c[1]), 0, 255)},${clamp(Math.round(c[2]), 0, 255)})`;
  }

  function drawBackground(world) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const h = world ? world.height : 2000;
    const top = screenToWorld(0, 0).y, bot = screenToWorld(0, H).y;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    for (let i = 0; i <= 4; i++) g.addColorStop(i / 4, tintStop(bgColorAt(lerp(top, bot, i / 4) / h), world));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function drawSnow(dt) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    const img = sprites.snow;
    const z = camera.zoom;
    const spanX = W + 80, spanY = H + 80;
    const zs = 0.7 + 0.3 * Math.sqrt(z);
    // Adaptive quality thins the flakes (they are in random order, so a prefix is a uniform subset).
    const n = quality >= 2 ? snow.length : Math.round(snow.length * (quality === 1 ? 0.6 : 0.3));
    const cx = camera.x * z * 0.5, cy = camera.y * z * 0.5;
    for (let i = 0; i < n; i++) {
      const s = snow[i];
      s.y += s.fall * dt * s.depth;
      s.sway += dt * 0.4;
      const sx = mod(s.x - cx * s.depth + Math.sin(s.sway) * 6, spanX) - 40;
      const sy = mod(s.y - cy * s.depth, spanY) - 40;
      const size = s.size * zs;
      ctx.globalAlpha = s.a * 0.68 * (0.75 + 0.25 * Math.sin(s.sway * 2.3));
      // screen space: snap to whole pixels (cheaper blits, no shimmer from subpixel filtering)
      const d = Math.max(1, Math.round(size * 2));
      ctx.drawImage(img, Math.round(sx - size), Math.round(sy - size), d, d);
    }
    ctx.globalAlpha = 1;
  }

  function setWorldTransform() {
    const k = dpr * camera.zoom;
    ctx.setTransform(k, 0, 0, k, (W / 2) * dpr - camera.x * k, (H / 2) * dpr - camera.y * k);
  }

  function drawLight(world, view) {
    // god rays descending from the top of the world
    const w = world.width, h = world.height;
    const rayBottom = h * 0.55;
    if (view.y0 > rayBottom || quality === 0) return;
    ctx.globalCompositeOperation = 'lighter';
    const n = 9;
    if (rayGradKey !== w + 'x' + h) {
      // One gradient per ray, built once per world size; the time-varying strength is applied
      // through globalAlpha (stops are the original ones divided by the peak a*1.6).
      rayGradKey = w + 'x' + h;
      rayGrads = [];
      for (let i = 0; i < n; i++) {
        const len = rayBottom * (0.6 + ((i * 37) % 40) / 100);
        const g = ctx.createLinearGradient(0, -40, 0, len);
        g.addColorStop(0, 'rgba(120,200,255,1)');
        g.addColorStop(0.4, `rgba(80,160,230,${0.7 / 1.6})`);
        g.addColorStop(1, 'rgba(40,110,200,0)');
        rayGrads.push(g);
      }
    }
    for (let i = 0; i < n; i++) {
      const base = ((i + 0.5) / n) * w + Math.sin(time * 0.05 + i * 1.7) * w * 0.03;
      const sway = Math.sin(time * 0.11 + i * 2.3) * w * 0.05;
      const wTop = 30 + ((i * 53) % 70);
      const wBot = wTop * (3 + (i % 3));
      const len = rayBottom * (0.6 + ((i * 37) % 40) / 100);
      const x0 = base, x1 = base + sway + w * 0.06;
      if (Math.max(x0, x1) + wBot < view.x0 || Math.min(x0, x1) - wBot > view.x1) continue;
      const a = 0.05 + 0.035 * Math.sin(time * 0.23 + i * 1.3);
      ctx.globalAlpha = a * 1.6 * 0.68;   // quieter: contrast belongs to the creatures
      ctx.fillStyle = rayGrads[i];
      ctx.beginPath();
      ctx.moveTo(x0 - wTop, -40);
      ctx.lineTo(x0 + wTop, -40);
      ctx.lineTo(x1 + wBot, len);
      ctx.lineTo(x1 - wBot, len);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // caustic shimmer: drifting soft cyan blobs along the top band
    const img = sprites.soft[hueIdx(192)];
    const band = Math.min(h * 0.14, 300);
    if (view.y0 < band + 120) {
      const cols = 26;
      const rowsN = quality >= 2 ? 3 : 2;
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rowsN; j++) {
          const seed = i * 7.31 + j * 3.17;
          const x = ((i + 0.5) / cols) * w + Math.sin(time * 0.31 + seed) * 70 + Math.sin(time * 0.13 + seed * 2) * 40;
          const y = j * band * 0.4 + 20 + Math.sin(time * 0.27 + seed * 1.3) * 30;
          const s = 120 + 60 * Math.sin(time * 0.5 + seed);
          if (x + s < view.x0 || x - s > view.x1) continue;
          ctx.globalAlpha = (0.07 + 0.05 * Math.sin(time * 0.9 + seed * 3)) * (1 - j * 0.28) * 0.62;
          ctx.drawImage(img, x - s, y - s * 0.45, s * 2, s * 0.9);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawBounds(world) {
    const w = world.width, h = world.height;
    ctx.globalCompositeOperation = 'source-over';
    // darken outside the world
    ctx.fillStyle = 'rgba(0,0,4,0.55)';
    const big = 1e5;
    ctx.fillRect(-big, -big, big * 2, big);           // above
    ctx.fillRect(-big, h, big * 2, big);              // below
    ctx.fillRect(-big, 0, big, h);                    // left
    ctx.fillRect(w, 0, big, h);                       // right
    // world edge: one faint solid hairline (the darkened outside already marks it)
    ctx.strokeStyle = 'rgba(132,146,154,0.07)';
    ctx.lineWidth = 1 / camera.zoom;
    ctx.strokeRect(0, 0, w, h);
  }

  // ---------- geography ----------
  function updateSeasonTint(world) {
    const s = world && world.season;
    const target = s && s.enabled !== false ? clamp(((s.plankton ?? 1) - 1) / 0.55, -1, 1) : 0;
    if (seasonTintWorld !== world) { seasonTintWorld = world; seasonTint = target; }
    seasonTint = lerp(seasonTint, target, 0.02);
    seasonFlash = Math.max(0, seasonFlash - 0.006);
  }

  function drawRocks(world, view) {
    const rocks = world.rocks;
    if (!rocks || !rocks.length) return;
    if (rockCacheWorld !== world || rockCacheRocks !== rocks || rockSprites.length !== rocks.length) {
      rockCacheWorld = world; rockCacheRocks = rocks;
      rockSprites = rocks.map(buildRockSprite);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const lowRes = camera.zoom * dpr < 0.7;
    for (const r of rockSprites) {
      if (r.x + r.w < view.x0 || r.x > view.x1 || r.y + r.h < view.y0 || r.y > view.y1) continue;
      ctx.drawImage(lowRes ? r.small : r.canvas, r.x, r.y, r.w, r.h);
    }
    // a few moss specks breathe
    ctx.globalCompositeOperation = 'lighter';
    for (const r of rockSprites) {
      if (r.x + r.w < view.x0 || r.x > view.x1 || r.y + r.h < view.y0 || r.y > view.y1) continue;
      for (const p of r.specks) {
        const a = 0.5 + 0.5 * Math.sin(time * p.sp + p.ph);
        ctx.globalAlpha = 0.12 + 0.4 * a * a;
        ctx.drawImage(sprites.glow[hueIdx(p.hue)], p.x - p.s, p.y - p.s, p.s * 2, p.s * 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function strokeArms(arms) {
    ctx.beginPath();
    for (const pts of arms) {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  }

  function drawVents(world, view, dt) {
    const vents = world.vents;
    if (!vents || !vents.length) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let vi = 0; vi < vents.length; vi++) {
      const v = vents[vi];
      const R = (v.r || 140) * 1.3;
      if (v.x + R < view.x0 || v.x - R > view.x1 || v.y + R < view.y0 || v.y - R > view.y1) continue;
      let shape = ventShapes.get(v);
      if (!shape) { shape = buildVentShape(v, vi); ventShapes.set(v, shape); }
      const out = clamp(v.output ?? 1, 0, 1);
      const flick = 0.85 + 0.15 * Math.sin(time * 7.3 + vi * 2.1) * Math.sin(time * 3.1 + vi);
      const hi = hueIdx(v.hue ?? 40);
      // wide warm haze over the feeding ground
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.17 + 0.14 * out;
      ctx.drawImage(sprites.soft[hi], v.x - R, v.y - R, R * 2, R * 2);
      const R2 = R * 0.45;
      ctx.globalAlpha = 0.12 + 0.12 * out;
      ctx.drawImage(sprites.soft[hi], v.x - R2, v.y - R2, R2 * 2, R2 * 2);
      // shimmering heat column rising from the mouth
      for (let k = 0; k < 4; k++) {
        const t = mod(time * 0.35 + k / 4, 1);
        const s = 26 + t * 40;
        ctx.globalAlpha = (0.09 + 0.07 * out) * Math.sin(t * Math.PI);
        const x = v.x + Math.sin(time * 1.7 + k * 1.9) * (4 + t * 10);
        ctx.drawImage(sprites.soft[hi], x - s, v.y - t * 90 - s * 0.8, s * 2, s * 1.6);
      }
      // mineral crust
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(camera.zoom * dpr < 0.7 ? shape.crust.small : shape.crust.canvas, shape.crust.x, shape.crust.y, shape.crust.s, shape.crust.s);
      // fissure: dark crust, then molten glow
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = 'rgb(6,4,4)';
      ctx.lineWidth = 6;
      strokeArms(shape.arms);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (0.45 + 0.45 * out) * flick;
      ctx.strokeStyle = hsl((v.hue ?? 40) - 12, 100, 45);
      ctx.lineWidth = 3.2;
      strokeArms(shape.arms);
      ctx.globalAlpha = (0.4 + 0.5 * out) * flick;
      ctx.strokeStyle = hsl((v.hue ?? 40) + 8, 100, 78);
      ctx.lineWidth = 1.1;
      strokeArms(shape.arms);
      // hot mouth
      const cs = 22 + 14 * out;
      ctx.globalAlpha = (0.45 + 0.4 * out) * flick;
      ctx.drawImage(sprites.glow[hi], v.x - cs, v.y - cs, cs * 2, cs * 2);
      // spawn rising bubbles while on screen
      shape.bub += dt * (3 + 7 * out);
      while (shape.bub >= 1) {
        shape.bub -= 1;
        const p = shape.emit[(Math.random() * shape.emit.length) | 0];
        const spark = Math.random() < 0.3;
        const b = { x: p[0], y: p[1], vy: -(18 + Math.random() * 26) * (spark ? 0.6 : 1), life: (2.5 + Math.random() * 2.5) * (spark ? 0.6 : 1), max: 0, ph: Math.random() * TAU, s: spark ? 1.4 + Math.random() * 1.6 : 1.2 + Math.random() * 2.4, x0: p[0], hue: spark ? hi : -1 };
        b.max = b.life;
        if (bubbles.length < MAX_BUBBLES) bubbles.push(b);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawBubbles(dt, view) {
    if (!bubbles.length) return;
    ctx.globalCompositeOperation = 'lighter';
    const img = sprites.snow;
    const minS = 1 / camera.zoom;
    let w = 0;
    for (let i = 0; i < bubbles.length; i++) {
      const b = bubbles[i];
      b.life -= dt;
      if (b.life <= 0) continue;
      bubbles[w++] = b;
      b.vy *= 1 + dt * 0.15;               // accelerate gently as they rise
      b.y += b.vy * dt;
      b.ph += dt * 3;
      const x = b.x0 + Math.sin(b.ph) * (2 + (1 - b.life / b.max) * 6);
      if (x < view.x0 || x > view.x1 || b.y < view.y0 || b.y > view.y1) continue;
      const k = b.life / b.max;
      const s = Math.max(minS, b.s * (1.3 - 0.5 * k));
      if (b.hue >= 0) {            // ember spark
        ctx.globalAlpha = Math.min(1, (1 - k) * 5) * k;
        ctx.drawImage(sprites.glow[b.hue], x - s * 1.5, b.y - s * 1.5, s * 3, s * 3);
      } else {                     // bubble: soft body + bright rim glint
        ctx.globalAlpha = Math.min(1, (1 - k) * 4) * k * 0.55;
        ctx.drawImage(img, x - s * 2, b.y - s * 2, s * 4, s * 4);
        ctx.globalAlpha *= 1.4;
        ctx.drawImage(img, x - s * 0.9, b.y - s * 1.1, s, s);
      }
    }
    bubbles.length = w;
    ctx.globalAlpha = 1;
  }

  function drawFood(world, view) {
    const food = world.food;
    if (!food || !food.length) return;
    ctx.globalCompositeOperation = 'lighter';
    const z = camera.zoom;
    const minPx = 1.6 / z;
    for (let i = 0; i < food.length; i++) {
      const f = food[i];
      const x = f.x, y = f.y;
      if (x < view.x0 || x > view.x1 || y < view.y0 || y > view.y1) continue;
      const id = f.id || i;
      if (f.kind === 'carcass') {
        const e = clamp((f.energy || 20) / 60, 0.3, 1.4);
        const s = Math.max(minPx * 3, 7 + e * 8);
        ctx.globalAlpha = 0.32 + 0.12 * Math.sin(time * 1.3 + id);
        ctx.drawImage(sprites.ember[id % 6], x - s, y - s, s * 2, s * 2);
        ctx.globalAlpha = 0.55;
        const c = s * 0.3;
        ctx.drawImage(sprites.ember[(id + 3) % 6], x - c, y - c, c * 2, c * 2);
      } else if (f.kind === 'vent') {
        // warm amber twinkle: quicker, sharper flicker than plankton
        const tw = 0.5 + 0.5 * Math.sin(time * (3.5 + (id % 5) * 0.6) + id * 2.399);
        const s = Math.max(minPx * 2.4, 4 + tw * 3.5);
        ctx.globalAlpha = 0.4 + tw * 0.55;
        ctx.drawImage(sprites.glow[hueIdx((f.hue ?? 40) - 6)], x - s, y - s, s * 2, s * 2);
      } else {
        const tw = 0.5 + 0.5 * Math.sin(time * (2 + (id % 7) * 0.37) + id * 1.618);
        const s = Math.max(minPx * 2.2, 4.5 + tw * 2.5);
        ctx.globalAlpha = 0.35 + tw * 0.5;
        ctx.drawImage(sprites.glow[hueIdx(f.hue ?? 140)], x - s, y - s, s * 2, s * 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawTrails(list, sts) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let k = 0; k < list.length; k++) {
      const c = list[k], st = sts[k];
      const tr = st.trail;
      if (tr.length < 3) continue;
      ctx.globalAlpha = 0.16 * st.alpha;
      ctx.strokeStyle = st.lc ? st.lc.stroke : hsl(c.hue, 90, 60);
      ctx.lineWidth = c.radius * 0.4;
      ctx.beginPath();
      ctx.moveTo(tr[0], tr[1]);
      for (let i = 2; i < tr.length; i += 2) ctx.lineTo(tr[i], tr[i + 1]);
      ctx.lineTo(c.x, c.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawEffects(dt, view) {
    ctx.globalCompositeOperation = 'lighter';
    // particles
    let w = 0;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      const drag = p.kind === 1 ? 0.6 : 2.2;
      p.vx *= Math.exp(-drag * dt); p.vy *= Math.exp(-drag * dt);
      p.x += p.vx * dt; p.y += p.vy * dt;
      particles[w++] = p;
      if (p.x < view.x0 - 50 || p.x > view.x1 + 50 || p.y < view.y0 - 50 || p.y > view.y1 + 50) continue;
      const k = p.life / p.max;
      if (p.kind === 1) {      // bloom puff: grows, soft
        const s = p.size * (1.6 - k * 0.6);
        ctx.globalAlpha = 0.16 * Math.sin(k * Math.PI);
        ctx.drawImage(sprites.soft[hueIdx(p.hue)], p.x - s, p.y - s, s * 2, s * 2);
      } else {
        const s = Math.max(p.size * (0.4 + 0.6 * k), 1.2 / camera.zoom);
        ctx.globalAlpha = Math.min(1, k * 1.4);
        ctx.drawImage(sprites.glow[hueIdx(p.hue)], p.x - s, p.y - s, s * 2, s * 2);
      }
    }
    particles.length = w;
    if (pIdx >= particles.length) pIdx = 0;

    // rings
    let rw = 0;
    for (let i = 0; i < rings.length; i++) {
      const g = rings[i];
      g.life -= dt;
      if (g.life <= 0) continue;
      rings[rw++] = g;
      const k = 1 - g.life / g.max;                // 0 -> 1
      const e = 1 - Math.pow(1 - k, 3);            // ease out
      const rad = 4 + g.maxR * e;
      if (g.x + rad < view.x0 || g.x - rad > view.x1 || g.y + rad < view.y0 || g.y - rad > view.y1) continue;
      const a = (1 - k) * Math.min(1, g.bright) * 0.8;
      ctx.globalAlpha = a;
      ctx.strokeStyle = hsl(g.hue, 100, 60 + Math.min(30, g.bright * 12));
      ctx.lineWidth = g.width * (1 + (1 - k)) / Math.sqrt(camera.zoom);
      ctx.beginPath();
      ctx.arc(g.x, g.y, rad, 0, TAU);
      ctx.stroke();
      if (g.bright > 1) {      // inner soft fill for big events
        ctx.globalAlpha = a * 0.12;
        const s = rad * 1.3;
        ctx.drawImage(sprites.soft[hueIdx(g.hue)], g.x - s, g.y - s, s * 2, s * 2);
      }
    }
    rings.length = rw;
    ctx.globalAlpha = 1;
  }

  function drawMarkers(creatures) {
    const z = camera.zoom;
    ctx.globalCompositeOperation = 'source-over';
    // Instrument-style markers: thin sodium reticle, no motion. Sizes are in CSS px via 1/z.
    const brackets = (c, R, alpha, lw) => {
      const arm = Math.max(3 / z, R * 0.42);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = lw / z;
      ctx.beginPath();
      for (let q = 0; q < 4; q++) {
        const sx = q & 1 ? 1 : -1, sy = q & 2 ? 1 : -1;
        const x = c.x + sx * R, y = c.y + sy * R;
        ctx.moveTo(x, y - sy * arm); ctx.lineTo(x, y); ctx.lineTo(x - sx * arm, y);
      }
      ctx.stroke();
    };
    if (hoverId != null && hoverId !== selectedId) {
      const c = findById(creatures, hoverId);
      if (c) {
        ctx.strokeStyle = '#CDD5D8';
        brackets(c, c.radius * 1.7 + 7 / z, 0.4, 1);
      }
    }
    if (selectedId != null) {
      const c = findById(creatures, selectedId);
      if (c) {
        const R = c.radius * 1.9 + 9 / z;
        ctx.strokeStyle = '#E3A857';
        // thin ring + corner brackets just outside it
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1 / z;
        ctx.beginPath();
        ctx.arc(c.x, c.y, R, 0, TAU);
        ctx.stroke();
        brackets(c, R + 5 / z, 0.9, 1.25);
        // sense radius, barely there
        if (c.sense) {
          ctx.globalAlpha = 0.07;
          ctx.lineWidth = 1 / z;
          ctx.beginPath();
          ctx.arc(c.x, c.y, c.sense, 0, TAU);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawVignette() {
    const key = W + 'x' + H;
    if (key !== vignetteKey) {
      vignetteKey = key;
      vignette = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      vignette.addColorStop(1, 'rgba(0,0,6,0.55)');
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = vignette;
    // The gradient is fully transparent inside radius 0.35*min(W,H): skip the square inscribed in
    // that circle (one path of four bands around it) instead of blending every pixel.
    const hs = Math.floor(Math.min(W, H) * 0.35 * Math.SQRT1_2) - 1;
    const x0 = Math.ceil(W / 2 - hs), x1 = Math.floor(W / 2 + hs), y0 = Math.ceil(H / 2 - hs), y1 = Math.floor(H / 2 + hs);
    if (hs > 8) {
      ctx.beginPath();
      ctx.rect(0, 0, W, y0);
      ctx.rect(0, y1, W, H - y1);
      ctx.rect(0, y0, x0, y1 - y0);
      ctx.rect(x1, y0, W - x1, y1 - y0);
      ctx.fill();
    } else ctx.fillRect(0, 0, W, H);
  }

  // ---------- adaptive quality ----------
  // quality 2 = full, 1 = reduced (fewer snow flakes / caustics, tighter halos, coarser LOD),
  // 0 = minimal (no god rays or trails, sparse snow, smallest halos). Driven by an EMA of frame
  // work time: main.js reports total work per frame via noteFrameTime(ms) (sim + render + UI);
  // without reports the renderer's own render() time is used. Hysteresis: drop a level after
  // ~1 s above 14 ms; climb back after a calm period below 9 ms that doubles after every drop
  // (4 s, 8 s, ... capped at 60 s) so it does not oscillate around a threshold. The real frame
  // interval also counts (GPU/compositor-bound frames show up there, not in JS time): sustained
  // intervals above 22 ms (< ~45 fps) degrade, and upgrading requires intervals near vsync.
  const Q_SLOW_MS = 14, Q_FAST_MS = 9, Q_DOWN_AFTER = 1, Q_UP_BASE = 4, Q_UP_MAX = 60;
  let workEma = 0, reportedWork = -1, slowFor = 0, fastFor = 0, upAfter = Q_UP_BASE;
  let intervalEma = 1000 / 60;
  let lastRenderMs = 0, visibleCount = 0;
  const stats = { renderMs: 0, workEma: 0, intervalEma: 0, quality: 2, visible: 0, detailed: 0 };
  function updateQuality(dt) {
    const work = reportedWork >= 0 ? reportedWork : lastRenderMs;
    reportedWork = -1;
    workEma = workEma ? workEma * 0.9 + work * 0.1 : work;
    const interval = dt * 1000;
    if (interval > 0 && interval < 80) intervalEma = intervalEma * 0.9 + interval * 0.1; // ignore stalls / hidden tab
    if (qualityOverride != null) { quality = qualityOverride; return; }
    if (workEma > Q_SLOW_MS || intervalEma > 22) {
      fastFor = 0; slowFor += dt;
      if (slowFor > Q_DOWN_AFTER && quality > 0) { quality--; slowFor = 0; upAfter = Math.min(Q_UP_MAX, upAfter * 2); }
    } else if (workEma < Q_FAST_MS && intervalEma < 18.5) {
      slowFor = 0; fastFor += dt;
      if (fastFor > upAfter && quality < 2) { quality++; fastFor = 0; }
    } else {
      slowFor = Math.max(0, slowFor - dt); fastFor = 0;
    }
  }

  const tightCache = new Map();          // extent -> glow sprites (built lazily)
  function tightGlow(extent) {
    let arr = tightCache.get(extent);
    if (!arr) {
      arr = [];
      for (let i = 0; i < HUE_BUCKETS; i++) arr.push(makeGlow((i * 360) / HUE_BUCKETS, 100, 58, true, extent));
      tightCache.set(extent, arr);
    }
    return arr;
  }

  function findById(list, id) {
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  // per-frame scratch for the batched creature passes (reused, no allocation)
  const visList = [], visSt = [];
  const byDiet = (a, b) => a.diet - b.diet;

  // ---------- main render ----------
  function render(world, frameDt) {
    const t0 = performance.now();
    const dt = clamp(Number.isFinite(frameDt) ? frameDt : 1 / 60, 0, 0.1);
    time += dt; frame++;
    updateQuality(dt);
    eatBudget = Math.min(eatBudget + dt * 30, 12);
    resize();
    if (world) {
      const key = world.width + 'x' + world.height;
      lastWorld = world;
      if (fittedFor !== key) { introFit(world); userMoved = false; }
    }

    const creatures = (world && world.creatures) || [];

    // camera follow
    if (followId != null) {
      const c = findById(creatures, followId);
      if (c) {
        const k = 1 - Math.exp(-dt * 4);
        camera.x = lerp(camera.x, c.x, k);
        camera.y = lerp(camera.y, c.y, k);
      } else setFollow(null);
    }

    if (world) updateSeasonTint(world);
    drawBackground(world);                // includes the season tint/flash wash
    drawSnow(dt);
    if (!world) { drawVignette(); finish(t0); return; }

    const m = 60;
    const view = {
      x0: camera.x - W / 2 / camera.zoom - m, x1: camera.x + W / 2 / camera.zoom + m,
      y0: camera.y - H / 2 / camera.zoom - m, y1: camera.y + H / 2 / camera.zoom + m,
    };

    setWorldTransform();
    drawLight(world, view);
    drawBounds(world);
    drawVents(world, view, dt);
    drawRocks(world, view);
    drawFood(world, view);
    drawBubbles(dt, view);
    if (lensDef && lensDef.kind === 'field') drawField(world);

    // update per-creature animation state & cull
    const visible = visList;
    visible.length = 0;
    for (let i = 0; i < creatures.length; i++) {
      const c = creatures[i];
      let st = anim.get(c.id);
      if (!st) { st = { phase: Math.random() * TAU, trail: [], seen: frame, tAcc: 0, alpha: 1 }; anim.set(c.id, st); }
      st.seen = frame;
      st.phase += dt * (2.5 + (c.thrust || 0) * 11);
      st.tAcc += dt;
      if (st.tAcc > 0.06) {
        st.tAcc = 0;
        const tr = st.trail;
        const lx = tr[tr.length - 2], ly = tr[tr.length - 1];
        if (lx !== undefined && Math.abs(lx - c.x) + Math.abs(ly - c.y) > 200) tr.length = 0; // teleport
        if (tr.length >= 16) { tr.copyWithin(0, 2); tr.length -= 2; }
        tr.push(c.x, c.y);
      }
      const pad = c.radius * 6;
      if (c.x + pad < view.x0 || c.x - pad > view.x1 || c.y + pad < view.y0 || c.y - pad > view.y1) continue;
      visible.push(c);
    }
    if (frame % 120 === 0) for (const [id, st] of anim) if (frame - st.seen > 60) anim.delete(id);

    // draw grazers first, predators on top
    visible.sort(byDiet);
    const nVis = visible.length;
    visSt.length = nVis;
    const lensKind = lensDef ? lensDef.kind : null;
    if (lensKind === 'scalar') {
      // Scalar lens: one palette stop per creature (cached strings + sprites, like hue buckets).
      lensPrep(world, creatures);
      const v = lensDef.v, stops = lensPal.stops, lo = lensLo, inv = (LENS_STOPS - 1) / (lensHi - lensLo || 1);
      for (let i = 0; i < nVis; i++) {
        const c = visible[i], st = anim.get(c.id);
        st.alpha = vitality(c);
        st.dim = 1;
        const k = Math.round((v(c) - lo) * inv);
        st.lc = stops[k < 0 ? 0 : k >= LENS_STOPS ? LENS_STOPS - 1 : k];
        visSt[i] = st;
      }
    } else if (lensKind === 'kin') {
      lensPrep(world, creatures);
      const sp = lensKinSpecies;
      for (let i = 0; i < nVis; i++) {
        const c = visible[i], st = anim.get(c.id);
        // kin glow brighter (dim > 1 boosts the halo below), everyone else fades to 25%
        st.dim = sp == null ? 1 : c.speciesId === sp ? 1.6 : 0.25;
        st.alpha = Math.min(1, vitality(c) * st.dim);
        st.lc = null;
        visSt[i] = st;
      }
    } else if (lensKind === 'field') {
      // creatures step back (density) so the overlay reads; territory keeps them at full strength
      const fd = lensName === 'density' ? 0.45 : 1;
      for (let i = 0; i < nVis; i++) {
        const c = visible[i], st = anim.get(c.id);
        st.alpha = vitality(c) * fd;
        st.lc = null; st.dim = fd;
        visSt[i] = st;
      }
    } else {
      for (let i = 0; i < nVis; i++) {
        const c = visible[i], st = anim.get(c.id);
        st.alpha = vitality(c);
        st.lc = null; st.dim = 1;
        visSt[i] = st;
      }
    }
    visibleCount = nVis;

    const z = camera.zoom;
    // Trails: skipped at minimal quality and when the screen is crowded.
    const trailOn = z > 0.45 && quality >= 1 && nVis < (quality >= 2 ? 450 : 220);
    if (trailOn) drawTrails(visible, visSt);

    // LOD thresholds (on-screen radius in CSS px). Crowded screens and lower quality levels draw
    // more creatures as halo+dot, and fewer with fine details.
    const crowd = nVis > 400 ? 0.8 : nVis > 250 ? 0.4 : 0;
    const tinyPx = 2.2 + crowd + (quality === 2 ? 0 : quality === 1 ? 1.5 : 2.5);
    const finePx = 6 + crowd * 2 + (quality === 2 ? 0 : quality === 1 ? 3 : 8);
    // Halo extent: at reduced quality halos use tighter sprites (same core, faint rim shortened and
    // faded to zero at the edge) drawn smaller: -40% / -58% fill. Full quality is unchanged.
    const crop = quality === 2 ? 1 : quality === 1 ? 0.8 : 0.68;
    const haloSprites = quality === 2 ? sprites.glow : tightGlow(crop);
    const lensHalo = lensKind === 'scalar' ? (quality === 2 ? lensPal.glow : paletteTight(lensPal, crop)) : null;

    // Halo restraint: overlapping halos turn into muddy blobs when the screen is crowded or zoomed
    // far out, so they fade with on-screen density (creature light should stay crisp, not smeared).
    const haloK = (nVis > 350 ? 0.55 : nVis > 180 ? 0.7 : nVis > 90 ? 0.85 : 1) * clamp(0.6 + 0.5 * z, 0.7, 1);
    // Small-on-screen legibility: tiny creatures get a minimum on-screen core (radius >= 2.6 CSS px)
    // plus a crisp bright centre; small detailed bodies are scaled up to >= 5 px radius.
    const minDot = 2.6 / z, minBodyPx = 5;

    // Pass 1 (additive, world transform): halos, and halo+dot for tiny creatures.
    ctx.globalCompositeOperation = 'lighter';
    let detailed = 0;
    for (let i = 0; i < nVis; i++) {
      const c = visible[i], st = visSt[i];
      const vit = st.alpha;
      const lc = st.lc;
      const hIdx = hueIdx(c.hue);
      const img = lc ? lc.img : sprites.glow[hIdx];
      const hA = st.dim === 1 ? haloAlpha(c, vit) : Math.min(1, haloAlpha(c, vit) * st.dim);
      st.hA = hA;
      const hs = haloSize(c) * crop * (st.dim > 1 ? 1.4 : 1);
      ctx.globalAlpha = hA * haloK;
      ctx.drawImage(lc ? lensHalo[lc.i] : haloSprites[hIdx], c.x - hs, c.y - hs, hs * 2, hs * 2);
      const lodPx = c.radius * z;
      st.lod = lodPx < tinyPx ? 0 : lodPx < finePx ? 1 : 2;
      if (st.lod === 0) {
        ctx.globalAlpha = Math.min(1, vit * 1.05);
        const cs = Math.max(c.radius * 1.25, minDot);
        ctx.drawImage(img, c.x - cs, c.y - cs, cs * 2, cs * 2);
        const cc = cs * 0.55;                 // crisp centre: same sprite, smaller, on top
        ctx.globalAlpha = 0.85 * vit;
        ctx.drawImage(img, c.x - cc, c.y - cc, cc * 2, cc * 2);
      } else detailed++;
    }

    // Pass 2: bodies. One setTransform per creature (world * translate * rotate folded together).
    if (detailed) {
      const k = dpr * z;
      const ox = (W / 2) * dpr - camera.x * k, oy = (H / 2) * dpr - camera.y * k;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < nVis; i++) {
        const st = visSt[i];
        if (st.lod === 0) continue;
        const c = visible[i];
        const ang = c.angle || 0;
        const lodPx = c.radius * z;
        const boost = lodPx < minBodyPx ? Math.min(1.8, minBodyPx / lodPx) : 1;
        st.boost = boost;
        bodyMinLw = 1.1 / (z * boost);        // outlines >= ~1.1 CSS px
        const kk = k * boost;
        const cs = Math.cos(ang) * kk, sn = Math.sin(ang) * kk;
        ctx.setTransform(cs, sn, -sn, cs, ox + c.x * k, oy + c.y * k);
        drawBody(ctx, sprites, time, c, st, st.alpha, st.hA, st.lod === 2, st.lc);
      }
      bodyMinLw = 0;
      // Pass 3 (additive, world transform): bright nuclei.
      setWorldTransform();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < nVis; i++) {
        const st = visSt[i];
        if (st.lod === 0) continue;
        const c = visible[i];
        const pulse = c.pulse || 0;
        const cs = c.radius * (0.9 + pulse * 0.8) * (st.boost || 1);
        ctx.globalAlpha = clamp(0.55 * st.alpha + pulse * 0.5 * (st.dim < 1 ? st.dim : 1), 0, 1);
        ctx.drawImage(st.lc ? st.lc.img : sprites.glow[hueIdx(c.hue)], c.x - cs, c.y - cs, cs * 2, cs * 2);
      }
    }
    ctx.globalAlpha = 1;
    stats.detailed = detailed;
    drawEffects(dt, view);
    drawMarkers(creatures);
    drawVignette();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    finish(t0);
  }

  function finish(t0) {
    lastRenderMs = performance.now() - t0;
    stats.renderMs = lastRenderMs;
    stats.workEma = workEma;
    stats.intervalEma = intervalEma;
    stats.quality = quality;
    stats.visible = visibleCount;
  }

  resize();

  return {
    camera,
    render,
    handleEvents,
    screenToWorld,
    worldToScreen,
    follow: setFollow,
    setSelected(id) { selectedId = id == null ? null : id; },
    setHover(id) { hoverId = id == null ? null : id; },
    pan,
    zoomAt,
    wasDrag() { return lastDrag; },
    /** Extra (not in SPEC): currently followed id; follow is dropped on manual drag or when target dies. */
    get following() { return followId; },
    /** Extra: register cb(id|null) fired when follow target changes (incl. auto-cancel). */
    onFollowChange(cb) { followListener = cb; },
    /** Extra: re-fit camera to whole world. */
    fitWorld() { if (lastWorld) { fit(lastWorld); userMoved = false; setFollow(null); } },
    /** Extra: current adaptive quality level, 0 (minimal) .. 2 (full). */
    get quality() { return quality; },
    /** Extra: pin quality to 0..2, or null to return to automatic. */
    setQuality(q) { qualityOverride = q == null ? null : clamp(Math.round(q), 0, 2); if (qualityOverride != null) quality = qualityOverride; },
    /** Extra: report the total work time of the last frame (ms; sim + render + UI) to drive adaptive quality. */
    noteFrameTime(ms) { if (Number.isFinite(ms)) reportedWork = ms; },
    /** Extra: scientific lens — name in LENS_NAMES ('diet', 'speed', 'size', 'sense', 'generation', 'age',
     *  'energy', 'kin', 'density', 'territory'; 'species' or null = default look). */
    setLens(name) { setLens(name); },
    get lens() { return lensName; },
    /** Extra: live legend info for the active lens { name, label, kind, lo, hi, min, max, gradient, species }. */
    get lensInfo() { return lensInfo; },
    /** Extra: perf counters of the last frame { renderMs, workEma, quality, visible, detailed }. */
    get stats() { return stats; },
  };
}
