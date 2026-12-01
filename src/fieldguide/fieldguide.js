// Lumen Deep — Field Guide: a naturalist's plate book of every species that has lived.
//
//   const guide = createFieldGuide(document.body, { onSelectSpecies(id) {} });
//   guide.update(world);      // call every frame; internally throttled to ~2 Hz
//   guide.show(speciesId?);   // open (optionally on a species' plate)
//   guide.hide(); guide.toggle(); guide.visible;
//
// Self-contained: injects its own <style> (classes prefixed `ld-guide-`).

import { drawCreatureFigure } from '../render/renderer.js';

const TIDE = 1800; // ticks per tide
const TAU = Math.PI * 2;
// Trait ranges (mirror src/sim/genome.js TRAITS) for normalising bars & prose.
const RANGES = {
  size: [0.4, 1.6], speed: [0.4, 1.6], sense: [0.5, 1.8], glow: [0.2, 1], fertility: [0.55, 0.95], diet: [0, 1],
};
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const norm = (k, v) => clamp((v - RANGES[k][0]) / (RANGES[k][1] - RANGES[k][0]), 0, 1);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmt = (n) => Math.round(n).toLocaleString('en-US');

function hash(n) {
  let h = (n | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const pickH = (arr, h) => arr[h % arr.length];

// ---------------------------------------------------------------- species helpers
function traitsOf(sp) {
  const t = (sp.founder && sp.founder.traits) || {};
  return {
    size: t.size ?? 1, speed: t.speed ?? 1, sense: t.sense ?? 1, glow: t.glow ?? 0.6,
    fertility: t.fertility ?? 0.75, diet: t.diet ?? sp.diet ?? 0, hue: t.hue ?? sp.hue ?? 190,
  };
}

const COLOR_WORDS = [
  [15, ['Crimson', 'Scarlet', 'Blood']], [40, ['Ember', 'Cinder', 'Copper']], [65, ['Amber', 'Saffron', 'Honey']],
  [95, ['Gilded', 'Golden', 'Citrine']], [150, ['Verdant', 'Jade', 'Moss']], [185, ['Teal', 'Glass', 'Lagoon']],
  [215, ['Azure', 'Cerulean', 'Sky']], [250, ['Cobalt', 'Sapphire', 'Indigo']], [285, ['Violet', 'Dusk', 'Iris']],
  [320, ['Orchid', 'Amethyst', 'Plum']], [345, ['Rose', 'Coral', 'Blush']], [361, ['Crimson', 'Ruby', 'Garnet']],
];
const FORMS = {
  bigHunter: ['Lantern Hunter', 'Gulper', 'Leviathan', 'Angler', 'Maw'],
  hunter: ['Dart', 'Stalker', 'Hunter', 'Barracuda', 'Fang'],
  smallHunter: ['Lancet', 'Needle', 'Dart', 'Sliver'],
  mid: ['Wanderer', 'Scavenger', 'Gleaner', 'Rover'],
  bigGrazer: ['Bell', 'Drifter', 'Veil', 'Galleon', 'Cloak'],
  grazer: ['Drifter', 'Lantern', 'Jelly', 'Bloom', 'Wisp'],
  smallGrazer: ['Mote', 'Bead', 'Spark', 'Bloomlet'],
};
const VEIL_ADJ = ['Veiled', 'Fringed', 'Silken', 'Pale', 'Gossamer', 'Ghost'];
const HUNT_ADJ = ['Lurking', 'Hollow-eyed', 'Barbed', 'Silent', 'Hooked'];

export function commonName(sp) {
  const t = traitsOf(sp);
  const h = hash(sp.id * 7919 + Math.round(t.hue));
  const hue = ((t.hue % 360) + 360) % 360;
  const color = pickH(COLOR_WORDS.find(([max]) => hue < max)[1], h);
  const big = t.size > 1.15, small = t.size < 0.75;
  let form;
  if (t.diet > 0.6) form = pickH(big ? FORMS.bigHunter : small ? FORMS.smallHunter : FORMS.hunter, h >>> 4);
  else if (t.diet >= 0.4) form = pickH(FORMS.mid, h >>> 4);
  else form = pickH(big ? FORMS.bigGrazer : small ? FORMS.smallGrazer : FORMS.grazer, h >>> 4);
  // Occasionally swap the colour for a descriptive adjective.
  if ((h >>> 9) % 4 === 0) return `${pickH(t.diet > 0.6 ? HUNT_ADJ : VEIL_ADJ, h >>> 12)} ${form}`;
  return `${color} ${form}`;
}

function describe(sp) {
  const t = traitsOf(sp);
  const n = (k) => norm(k, t[k]);
  const pred = t.diet > 0.6, mid = t.diet >= 0.4 && t.diet <= 0.6;
  const adj = [];
  if (n('speed') > 0.6) adj.push('swift'); else if (n('speed') < 0.3) adj.push('languid');
  if (n('sense') > 0.6) adj.push('keen-sighted'); else if (n('sense') < 0.3) adj.push('near-blind');
  if (n('size') > 0.65) adj.push('hulking'); else if (n('size') < 0.3) adj.push('diminutive');
  if (!adj.length) adj.push(pred ? 'patient' : 'unhurried');
  const noun = pred ? 'hunter' : mid ? 'opportunist' : 'grazer';
  const art = /^[aeiou]/.test(adj[0]) ? 'An' : 'A';
  const s1 = `${art} ${adj.slice(0, 2).join(', ')} ${noun} of the ${pred ? 'deep water column' : mid ? 'twilight middle depths' : 'plankton drifts'}.`;
  const g = n('glow');
  const s2 = g > 0.65
    ? `Its body burns with ${pred ? 'a cold lure-light that draws the curious close' : 'brilliant bioluminescence, visible across the dark'}.`
    : g < 0.3
      ? `It glows only faintly, ${pred ? 'stalking unseen until the final strike' : 'a dim ghost easily lost among the plankton'}.`
      : `It shimmers with a soft ${pred ? 'warning' : 'drifting'} glow.`;
  const f = n('fertility');
  const s3 = f < 0.35
    ? 'Prolific, it breeds at the first hint of plenty.'
    : f > 0.65 ? 'It breeds sparingly, hoarding energy before each brood.' : 'It breeds steadily when food allows.';
  return `${s1} ${s2} ${s3}`;
}

function lifespan(sp, tick) {
  const end = sp.extinctTick ?? tick;
  return Math.max(0, end - sp.bornTick);
}
// Fertility trait is an energy threshold: lower = breeds sooner, so show 1 - norm.
const fert = (t) => 1 - norm('fertility', t.fertility);
const plural = (n, w) => `${fmt(n)} ${w}${n === 1 ? '' : 's'}`;
const tides = (ticks) => {
  const v = ticks / TIDE;
  return v < 10 ? v.toFixed(1) : fmt(v);
};

function creatureLikeFor(sp) {
  const t = traitsOf(sp);
  return { id: sp.id, radius: 3 + t.size * 7, hue: t.hue, glow: t.glow, diet: t.diet, thrust: 0.5, pulse: 0, energy: 1, maxEnergy: 1 };
}

// Draw the illustration (background + creature) into ctx over a w×h CSS-px box at (ox, oy).
function drawPlate(ctx, sp, ox, oy, w, h, time, pulse, opts = {}) {
  const cl = creatureLikeFor(sp);
  const t = traitsOf(sp);
  const cx = ox + w / 2, cy = oy + h / 2;
  // background
  const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(w, h) * 0.6);
  bg.addColorStop(0, `hsl(${(t.hue + 200) % 360 > 180 ? 205 : 200},55%,9%)`);
  bg.addColorStop(0.6, 'hsl(212,60%,4.5%)');
  bg.addColorStop(1, 'hsl(220,60%,1.5%)');
  ctx.fillStyle = bg;
  ctx.fillRect(ox, oy, w, h);
  // faint coloured wash behind the specimen
  const wash = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.5);
  wash.addColorStop(0, `hsla(${t.hue},80%,40%,0.12)`);
  wash.addColorStop(1, `hsla(${t.hue},80%,40%,0)`);
  ctx.fillStyle = wash;
  ctx.fillRect(ox, oy, w, h);
  // marine snow motes
  ctx.save();
  ctx.beginPath(); ctx.rect(ox, oy, w, h); ctx.clip();
  for (let i = 0; i < 40; i++) {
    const hh = hash(i * 131 + 17);
    const px = ox + ((hh % 1000) / 1000) * w + Math.sin(time * 0.2 + i) * 6;
    const py = oy + ((((hh >>> 10) % 1000) / 1000) * h + time * (4 + (i % 5))) % h;
    ctx.fillStyle = `rgba(190,225,255,${0.06 + ((hh >>> 20) % 10) / 100})`;
    ctx.fillRect(px, py, 1.2, 1.2);
  }
  // hairline specimen ring with tick marks
  const R = Math.min(w, h) * 0.42;
  ctx.strokeStyle = 'rgba(110,230,215,0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
  ctx.strokeStyle = 'rgba(110,230,215,0.28)';
  ctx.beginPath();
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * TAU, l = i % 6 === 0 ? 7 : 3;
    ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    ctx.lineTo(cx + Math.cos(a) * (R - l), cy + Math.sin(a) * (R - l));
  }
  ctx.stroke();
  // creature: body extent ≈ 6r for grazers (bell + tentacles), ≈ 4.4r for predators
  const pred = cl.diet > 0.5;
  const extent = pred ? 4.6 : 6.2;
  const scale = Math.min((w * 0.62) / (extent * cl.radius), (h * 0.5) / (3.2 * cl.radius));
  const shift = (pred ? 0.15 : 1.1) * cl.radius * scale; // centre the visual mass
  cl.thrust = 0.45 + 0.4 * Math.sin(time * 0.8);
  cl.pulse = pulse;
  cl.angle = Math.sin(time * 0.5) * 0.06;
  drawCreatureFigure(ctx, cl, cx + shift, cy + Math.sin(time * 0.9) * h * 0.012, scale, time);
  // scale bar
  if (opts.scaleBar !== false) {
    const unitPx = 10 * scale;
    const bx = ox + 18, by = oy + h - 20;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(160,235,225,0.55)';
    ctx.beginPath();
    ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by); ctx.lineTo(bx + unitPx, by); ctx.lineTo(bx + unitPx, by - 4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(160,235,225,0.6)';
    ctx.font = 'italic 11px Georgia, "Iowan Old Style", serif';
    ctx.fillText('10 units', bx + unitPx + 8, by + 1);
  }
  // vignette
  const vg = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.35, cx, cy, Math.hypot(w, h) * 0.58);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,2,6,0.75)');
  ctx.fillStyle = vg;
  ctx.fillRect(ox, oy, w, h);
  ctx.restore();
}

// ---------------------------------------------------------------- styles
const CSS = `
.ld-guide-root{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;
  background:rgba(1,6,12,.55);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .22s ease,visibility 0s .22s;
  font:14px/1.45 var(--font,system-ui,-apple-system,"Segoe UI",sans-serif);color:#cfe6ea}
.ld-guide-root [hidden]{display:none!important}
.ld-guide-root.ld-guide-open{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .22s ease}
.ld-guide-modal{position:relative;width:min(1240px,calc(100vw - 48px));height:min(820px,calc(100vh - 48px));
  display:grid;grid-template-columns:290px 1fr;grid-template-rows:auto 1fr;
  background:var(--ld-panel-bg,linear-gradient(180deg,rgba(14,32,58,.80),rgba(5,13,30,.86)));
  -webkit-backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));
  border:var(--ld-panel-border,1px solid rgba(130,222,255,.13));border-radius:var(--r,14px);overflow:hidden;
  box-shadow:var(--ld-panel-shadow,0 30px 80px rgba(0,0,0,.6));
  transform:translateY(8px) scale(.99);transition:transform .25s ease}
.ld-guide-open .ld-guide-modal{transform:none}
.ld-guide-head{grid-column:1/-1;display:flex;align-items:center;gap:14px;min-height:var(--ld-head-h,48px);padding:8px 8px 8px 16px;
  border-bottom:1px solid rgba(130,222,255,.10)}
.ld-guide-title{display:flex;align-items:center;gap:10px;font:600 11.5px/1.2 var(--font,system-ui,sans-serif);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-2,#9db8cb);white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
.ld-guide-title::before{content:"";flex:none;width:7px;height:7px;border-radius:50%;background:#6ee6d7;box-shadow:0 0 10px rgba(110,230,215,.8)}
.ld-guide-title small{font:400 10.5px/1 var(--mono,ui-monospace,monospace);letter-spacing:.04em;text-transform:none;color:var(--ink-3,#64819a)}
.ld-guide-tabs{display:flex;gap:4px;margin-left:auto}
.ld-guide-tab,.ld-guide-btn,.ld-guide-close{appearance:none;border:1px solid var(--line-2,rgba(130,222,255,.26));background:rgba(130,222,255,.06);
  color:var(--ink-2,#9db8cb);font:500 12px/1 var(--font,system-ui,sans-serif);letter-spacing:.04em;min-height:var(--ld-close,32px);padding:0 12px;border-radius:var(--r-sm,9px);cursor:pointer;transition:background .15s,border-color .15s,color .15s}
.ld-guide-tab:hover,.ld-guide-btn:hover,.ld-guide-close:hover{background:rgba(130,222,255,.14);border-color:rgba(130,222,255,.45);color:#def1fb}
.ld-guide-tab[aria-selected="true"]{background:rgba(110,230,215,.16);border-color:rgba(110,230,215,.5);color:#fff}
.ld-guide-close{flex:none;width:var(--ld-close,32px);height:var(--ld-close,32px);padding:0;font:18px/1 system-ui,sans-serif}
.ld-guide-tab:focus-visible,.ld-guide-btn:focus-visible,.ld-guide-close:focus-visible,.ld-guide-item:focus-visible,.ld-guide-link:focus-visible,.ld-guide-rec:focus-visible{outline:2px solid rgba(102,232,255,.7);outline-offset:2px}
.ld-guide-side{display:flex;flex-direction:column;min-height:0;border-right:1px solid rgba(110,230,215,.14)}
.ld-guide-search{margin:12px 12px 6px;padding:9px 11px;border-radius:8px;border:1px solid rgba(110,230,215,.2);
  background:rgba(0,10,16,.55);color:#e6f6f4;font:13px system-ui,sans-serif;outline:none}
.ld-guide-search:focus{border-color:rgba(110,230,215,.55)}
.ld-guide-search::placeholder{color:#5f8a8c}
.ld-guide-count{padding:2px 16px 6px;font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:#6c9a9b}
.ld-guide-list{flex:1;overflow-y:auto;padding:0 6px 12px;scrollbar-width:thin;scrollbar-color:rgba(110,230,215,.25) transparent}
.ld-guide-sec{padding:12px 10px 4px;font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:#5f8f90}
.ld-guide-item{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:7px 10px;border:0;border-radius:7px;
  background:none;color:inherit;cursor:pointer;font:inherit}
.ld-guide-item:hover{background:rgba(110,230,215,.07)}
.ld-guide-item.ld-guide-sel{background:rgba(110,230,215,.13);box-shadow:inset 2px 0 0 rgba(110,230,215,.8)}
.ld-guide-dot{flex:none;width:9px;height:9px;border-radius:50%}
.ld-guide-iname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:italic 15px/1.2 Georgia,"Iowan Old Style",serif;color:#e2f2f1}
.ld-guide-ext .ld-guide-iname{color:#7d9799}
.ld-guide-ext .ld-guide-dot{opacity:.35}
.ld-guide-inum{font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#86b8b7;font-variant-numeric:tabular-nums}
.ld-guide-ext .ld-guide-inum{color:#5a7476}
.ld-guide-empty{padding:24px 16px;color:#6c9a9b;font-style:italic}
.ld-guide-main{position:relative;min-height:0;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(110,230,215,.25) transparent}
.ld-guide-plate{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(300px,1fr);gap:0;min-height:100%}
.ld-guide-fig{position:relative;min-height:340px;border-right:1px solid rgba(110,230,215,.12)}
.ld-guide-fig canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ld-guide-figlbl{position:absolute;left:18px;top:14px;font:italic 12px Georgia,serif;color:rgba(160,235,225,.6);letter-spacing:.04em;pointer-events:none}
.ld-guide-info{padding:26px 28px 28px;display:flex;flex-direction:column;gap:16px}
.ld-guide-common{font:600 11px/1 system-ui,sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#8fd5cf}
.ld-guide-latin{font:italic 400 40px/1.05 Georgia,"Iowan Old Style","Palatino Linotype",serif;color:#f1fbfa;margin:6px 0 0;word-break:break-word}
.ld-guide-status{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px;font-size:13px;color:#a9cacb}
.ld-guide-badge{font:600 10.5px/1 system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;padding:5px 8px;border-radius:5px}
.ld-guide-live{color:#9ff5e2;background:rgba(80,230,190,.12);border:1px solid rgba(80,230,190,.35)}
.ld-guide-dead{color:#c9b3b3;background:rgba(200,140,140,.08);border:1px solid rgba(200,140,140,.28)}
.ld-guide-rule{height:1px;background:linear-gradient(90deg,rgba(110,230,215,.35),rgba(110,230,215,0));border:0;margin:0}
.ld-guide-lbl{font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:#5f8f90;margin-bottom:6px}
.ld-guide-anc{font:italic 14px/1.7 Georgia,serif;color:#9cbfbf}
.ld-guide-link{border:0;background:none;padding:0;color:#bfeee8;font:inherit;cursor:pointer;border-bottom:1px solid rgba(110,230,215,.3)}
.ld-guide-link:hover{color:#fff;border-bottom-color:rgba(110,230,215,.8)}
.ld-guide-link.ld-guide-gone{color:#829a9b}
.ld-guide-arrow{color:#4f7c7d;margin:0 6px;font-style:normal}
.ld-guide-bars{display:grid;grid-template-columns:auto 1fr auto;gap:9px 12px;align-items:center;font-size:12px}
.ld-guide-bk{color:#8db5b5;letter-spacing:.04em}
.ld-guide-bv{font:11.5px ui-monospace,SFMono-Regular,Menlo,monospace;color:#7fa9a9;text-align:right;font-variant-numeric:tabular-nums;min-width:2.6em}
.ld-guide-track{position:relative;height:6px;border-radius:3px;background:rgba(110,230,215,.08);border:1px solid rgba(110,230,215,.12)}
.ld-guide-fill{position:absolute;left:0;top:0;bottom:0;border-radius:3px}
.ld-guide-diet{background:linear-gradient(90deg,hsl(165,70%,40%),hsl(45,60%,40%),hsl(355,75%,45%));opacity:.55}
.ld-guide-mark{position:absolute;top:50%;width:11px;height:11px;margin:-5.5px 0 0 -5.5px;border-radius:50%;background:#fff;box-shadow:0 0 8px rgba(255,255,255,.7)}
.ld-guide-dlbl{display:flex;justify-content:space-between;grid-column:2;margin-top:-5px;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#5f8f90}
.ld-guide-desc{font:16px/1.6 Georgia,"Iowan Old Style",serif;color:#c4dcdc;margin:0}
.ld-guide-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:6px}
.ld-guide-btn.ld-guide-primary{border-color:rgba(110,230,215,.5);background:rgba(110,230,215,.14);color:#eafffb}
.ld-guide-recs{padding:24px;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;align-content:start}
.ld-guide-rec{display:flex;gap:14px;align-items:center;text-align:left;padding:14px;border-radius:10px;cursor:pointer;color:inherit;font:inherit;
  border:1px solid rgba(110,230,215,.16);background:rgba(110,230,215,.03);transition:background .15s,border-color .15s}
.ld-guide-rec:hover{background:rgba(110,230,215,.09);border-color:rgba(110,230,215,.4)}
.ld-guide-rec canvas{flex:none;width:84px;height:84px;border-radius:8px;border:1px solid rgba(110,230,215,.14)}
.ld-guide-rk{font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:#7cc9c1}
.ld-guide-rn{font:italic 19px/1.2 Georgia,serif;color:#f0fbfa;margin:4px 0 3px}
.ld-guide-rv{font-size:12.5px;color:#93b5b5}
@media (max-width:820px){
  .ld-guide-modal{width:100vw;height:100%;border-radius:0;border:0;grid-template-columns:1fr;grid-template-rows:auto auto 1fr}
  .ld-guide-root{background:rgba(0,4,10,.9)}
  .ld-guide-head{gap:8px;padding:8px 8px 8px 14px}
  .ld-guide-title small{display:none}
  .ld-guide-tab{min-height:40px}
  .ld-guide-item{min-height:40px}
  .ld-guide-search{min-height:40px}
  .ld-guide-side{border-right:0;border-bottom:1px solid rgba(110,230,215,.14);max-height:30vh}
  .ld-guide-search{margin:10px 12px 4px}
  .ld-guide-plate{grid-template-columns:1fr}
  .ld-guide-fig{min-height:0;height:min(48vh,320px);border-right:0;border-bottom:1px solid rgba(110,230,215,.12)}
  .ld-guide-info{padding:18px 18px 24px;gap:14px}
  .ld-guide-latin{font-size:30px}
  .ld-guide-recs{padding:14px;grid-template-columns:1fr}
}
@media (prefers-reduced-motion:reduce){.ld-guide-root,.ld-guide-modal{transition:none}}
`;

function injectStyles() {
  if (document.getElementById('ld-guide-style')) return;
  const s = document.createElement('style');
  s.id = 'ld-guide-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ---------------------------------------------------------------- component
export function createFieldGuide(container, { onSelectSpecies } = {}) {
  injectStyles();
  const root = document.createElement('div');
  root.className = 'ld-guide-root';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Field guide');
  root.innerHTML = `
    <div class="ld-guide-modal">
      <header class="ld-guide-head">
        <h2 class="ld-guide-title" style="margin:0">Field Guide<small>species of this sea</small></h2>
        <div class="ld-guide-tabs" role="tablist">
          <button class="ld-guide-tab" role="tab" data-tab="plates" aria-selected="true">Plates</button>
          <button class="ld-guide-tab" role="tab" data-tab="records" aria-selected="false">Records</button>
        </div>
        <button class="ld-guide-close" type="button" aria-label="Close field guide" title="Close (Esc)">&times;</button>
      </header>
      <aside class="ld-guide-side">
        <input class="ld-guide-search" type="search" placeholder="Search species…" aria-label="Search species" spellcheck="false">
        <div class="ld-guide-count"></div>
        <div class="ld-guide-list" role="listbox" aria-label="Species"></div>
      </aside>
      <main class="ld-guide-main">
        <section class="ld-guide-plate">
          <div class="ld-guide-fig"><canvas></canvas><div class="ld-guide-figlbl"></div></div>
          <div class="ld-guide-info"></div>
        </section>
        <section class="ld-guide-recs" hidden></section>
      </main>
    </div>`;
  root.inert = true;
  container.appendChild(root);

  const $ = (sel) => root.querySelector(sel);
  const modal = $('.ld-guide-modal');
  const search = $('.ld-guide-search');
  const listEl = $('.ld-guide-list');
  const countEl = $('.ld-guide-count');
  const plateEl = $('.ld-guide-plate');
  const recsEl = $('.ld-guide-recs');
  const infoEl = $('.ld-guide-info');
  const figLbl = $('.ld-guide-figlbl');
  const fig = $('.ld-guide-fig');
  const canvas = fig.querySelector('canvas');
  const ctx = canvas.getContext('2d');

  let world = null;
  let visible = false;
  let selectedId = null;
  let tab = 'plates';
  let query = '';
  let lastUpdate = -Infinity;
  let infoKey = '', listKey = '', recsKey = '';
  let raf = 0, t0 = performance.now(), pulse = 0, nextPulse = 2.5;
  let lastFocus = null;

  // ---------- data ----------
  function allSpecies() { return world ? [...world.species.values()] : []; }
  function sortedSpecies() {
    const all = allSpecies();
    const living = all.filter((s) => s.extinctTick == null).sort((a, b) => b.count - a.count || a.id - b.id);
    const extinct = all.filter((s) => s.extinctTick != null).sort((a, b) => b.extinctTick - a.extinctTick || b.id - a.id);
    return { living, extinct };
  }
  function daughters(id) {
    let n = 0;
    for (const s of world.species.values()) if (s.parentId === id) n++;
    return n;
  }
  function ensureSelection() {
    if (!world) return;
    if (selectedId != null && world.species.has(selectedId)) return;
    const { living, extinct } = sortedSpecies();
    const first = living[0] || extinct[0];
    selectedId = first ? first.id : null;
  }

  // ---------- index ----------
  function renderList(force) {
    if (!world) return;
    const { living, extinct } = sortedSpecies();
    const q = query.trim().toLowerCase();
    const match = (s) => !q || s.name.toLowerCase().includes(q) || commonName(s).toLowerCase().includes(q);
    const L = living.filter(match), E = extinct.filter(match);
    const key = q + '|' + selectedId + '|' + L.map((s) => s.id + ':' + s.count).join(',') + '|' + E.map((s) => s.id).join(',');
    if (!force && key === listKey) return;
    listKey = key;
    countEl.textContent = `${living.length} living · ${extinct.length} extinct`;
    const item = (s, ext) => `<button class="ld-guide-item${ext ? ' ld-guide-ext' : ''}${s.id === selectedId ? ' ld-guide-sel' : ''}" role="option" aria-selected="${s.id === selectedId}" data-id="${s.id}" title="${esc(commonName(s))}">
      <span class="ld-guide-dot" style="background:hsl(${traitsOf(s).hue},90%,60%);box-shadow:0 0 6px hsl(${traitsOf(s).hue},90%,55%)"></span>
      <span class="ld-guide-iname">${ext ? '† ' : ''}${esc(s.name)}</span>
      <span class="ld-guide-inum">${ext ? tides(lifespan(s, world.tick)) + 't' : fmt(s.count)}</span></button>`;
    let html = '';
    if (L.length) html += `<div class="ld-guide-sec">Living</div>` + L.map((s) => item(s, false)).join('');
    if (E.length) html += `<div class="ld-guide-sec">Extinct</div>` + E.map((s) => item(s, true)).join('');
    if (!html) html = `<div class="ld-guide-empty">${q ? 'No species match “' + esc(query) + '”.' : 'No species recorded yet.'}</div>`;
    listEl.innerHTML = html;
  }

  // ---------- plate ----------
  function renderInfo(force) {
    if (!world) return;
    const sp = selectedId != null ? world.species.get(selectedId) : null;
    if (!sp) { infoEl.innerHTML = '<div class="ld-guide-empty">Select a species from the index.</div>'; infoKey = ''; return; }
    const alive = sp.extinctTick == null;
    const key = `${sp.id}|${sp.count}|${sp.extinctTick}|${alive ? Math.floor(world.tick / 180) : 0}`;
    if (!force && key === infoKey) return;
    infoKey = key;
    const t = traitsOf(sp);
    const life = lifespan(sp, world.tick);
    // ancestry
    const chain = [];
    let p = sp.parentId != null ? world.species.get(sp.parentId) : null;
    while (p && chain.length < 6) { chain.push(p); p = p.parentId != null ? world.species.get(p.parentId) : null; }
    const more = p ? '<span class="ld-guide-arrow">→</span>…' : '';
    const anc = chain.length
      ? chain.map((a) => `<button class="ld-guide-link${a.extinctTick != null ? ' ld-guide-gone' : ''}" data-id="${a.id}">${a.extinctTick != null ? '† ' : ''}${esc(a.name)}</button>`).join('<span class="ld-guide-arrow">→</span>') + more
      : `<span>${sp.parentId == null ? 'A founding lineage — no known ancestor.' : 'Ancestor unrecorded.'}</span>`;
    const nd = daughters(sp.id);
    const bar = (label, k, v, txt, frac = norm(k, v)) => `<span class="ld-guide-bk">${label}</span>
      <span class="ld-guide-track"><span class="ld-guide-fill" style="width:${(frac * 100).toFixed(1)}%;background:linear-gradient(90deg,hsla(${t.hue},80%,45%,.5),hsl(${t.hue},90%,62%))"></span></span>
      <span class="ld-guide-bv">${txt ?? v.toFixed(2)}</span>`;
    infoEl.innerHTML = `
      <div>
        <div class="ld-guide-common">${esc(commonName(sp))}</div>
        <h2 class="ld-guide-latin">${esc(sp.name)}</h2>
      </div>
      <div class="ld-guide-status">
        ${alive ? `<span class="ld-guide-badge ld-guide-live">Living</span><span><b style="color:#e7fbf8">${fmt(sp.count)}</b> ${sp.count === 1 ? 'individual' : 'individuals'} · peak ${fmt(sp.peak)}</span>`
          : `<span class="ld-guide-badge ld-guide-dead">Extinct</span><span>peak ${fmt(sp.peak)} individuals</span>`}
        <span>${alive ? `since tick ${fmt(sp.bornTick)}` : `tick ${fmt(sp.bornTick)} → ${fmt(sp.extinctTick)}`} · ${tides(life)} tides${nd ? ` · ${nd} daughter species` : ''}</span>
      </div>
      <hr class="ld-guide-rule">
      <div><div class="ld-guide-lbl">Ancestry</div><div class="ld-guide-anc">${anc}</div></div>
      <div>
        <div class="ld-guide-lbl">Traits</div>
        <div class="ld-guide-bars">
          ${bar('Size', 'size', t.size)}${bar('Speed', 'speed', t.speed)}${bar('Sense', 'sense', t.sense)}
          ${bar('Glow', 'glow', t.glow)}${bar('Fertility', 'fertility', t.fertility, Math.round(fert(t) * 100) + '%', fert(t))}
          <span class="ld-guide-bk">Diet</span>
          <span class="ld-guide-track ld-guide-diet-wrap"><span class="ld-guide-fill ld-guide-diet" style="width:100%"></span><span class="ld-guide-mark" style="left:${(t.diet * 100).toFixed(1)}%"></span></span>
          <span class="ld-guide-bv">${t.diet.toFixed(2)}</span>
          <span class="ld-guide-dlbl"><span>Grazer</span><span>Predator</span></span>
        </div>
      </div>
      <p class="ld-guide-desc">${esc(describe(sp))}</p>
      <div class="ld-guide-actions">
        <button class="ld-guide-btn ld-guide-primary" data-act="save">Save card</button>
        ${alive ? '<button class="ld-guide-btn" data-act="locate">Show in the deep</button>' : ''}
      </div>`;
    figLbl.textContent = `Pl. ${sp.id} — ${sp.name}`;
  }

  // ---------- records ----------
  function records() {
    const all = allSpecies();
    if (!all.length) return [];
    const best = (score) => all.reduce((a, b) => (score(b) > score(a) ? b : a));
    const dCount = new Map();
    for (const s of all) if (s.parentId != null) dCount.set(s.parentId, (dCount.get(s.parentId) || 0) + 1);
    const r = [];
    const peak = best((s) => s.peak);
    r.push({ k: 'Most numerous ever', sp: peak, v: `peak of ${fmt(peak.peak)} individuals` });
    const longest = best((s) => lifespan(s, world.tick));
    r.push({ k: 'Longest-lived lineage', sp: longest, v: `${tides(lifespan(longest, world.tick))} tides${longest.extinctTick == null ? ' and counting' : ''}` });
    const mother = best((s) => dCount.get(s.id) || 0);
    r.push({ k: 'Most daughter species', sp: mother, v: `${dCount.get(mother.id) || 0} daughter species` });
    const pred = best((s) => traitsOf(s).diet);
    r.push({ k: 'Most predatory', sp: pred, v: `diet ${traitsOf(pred).diet.toFixed(2)}` });
    const big = best((s) => traitsOf(s).size);
    r.push({ k: 'Largest', sp: big, v: `body radius ${(3 + traitsOf(big).size * 7).toFixed(1)} units` });
    const fast = best((s) => traitsOf(s).speed);
    r.push({ k: 'Fastest', sp: fast, v: `speed trait ${traitsOf(fast).speed.toFixed(2)}` });
    return r;
  }
  function renderRecords(force) {
    if (!world) return;
    const r = records();
    const key = r.map((x) => x.sp.id + x.v + (x.sp.extinctTick ?? '')).join('|');
    if (!force && key === recsKey) return;
    recsKey = key;
    if (!r.length) { recsEl.innerHTML = '<div class="ld-guide-empty">No records yet.</div>'; return; }
    recsEl.innerHTML = r.map((x, i) => `<button class="ld-guide-rec" data-id="${x.sp.id}">
      <canvas data-i="${i}" width="168" height="168"></canvas>
      <span><div class="ld-guide-rk">${esc(x.k)}</div><div class="ld-guide-rn">${x.sp.extinctTick != null ? '† ' : ''}${esc(x.sp.name)}</div><div class="ld-guide-rv">${esc(x.v)}</div></span></button>`).join('');
    recsEl.querySelectorAll('canvas').forEach((cv) => {
      const g = cv.getContext('2d');
      g.setTransform(2, 0, 0, 2, 0, 0);
      drawPlate(g, r[+cv.dataset.i].sp, 0, 0, 84, 84, 1.3, 0, { scaleBar: false });
    });
  }

  // ---------- illustration loop ----------
  function sizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, fig.clientWidth), h = Math.max(1, fig.clientHeight);
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    return { w, h, dpr };
  }
  function frame(now) {
    raf = 0;
    if (!visible) return;
    raf = requestAnimationFrame(frame);
    if (tab !== 'plates') return;
    const time = (now - t0) / 1000;
    if (time > nextPulse) { pulse = 1; nextPulse = time + 3 + Math.random() * 4; }
    pulse *= 0.94;
    const { w, h, dpr } = sizeCanvas();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    const sp = world && selectedId != null ? world.species.get(selectedId) : null;
    if (!sp) { ctx.fillStyle = '#02070c'; ctx.fillRect(0, 0, w, h); return; }
    drawPlate(ctx, sp, 0, 0, w, h, time, pulse);
  }

  // ---------- save card ----------
  function saveCard() {
    const sp = world && world.species.get(selectedId);
    if (!sp) return;
    const W = 1200, H = 675;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#030a10'; g.fillRect(0, 0, W, H);
    drawPlate(g, sp, 0, 0, 640, H, (performance.now() - t0) / 1000, 0.4, { scaleBar: false });
    // right panel
    const px = 640;
    const pg = g.createLinearGradient(px, 0, W, H);
    pg.addColorStop(0, '#071722'); pg.addColorStop(1, '#03090f');
    g.fillStyle = pg; g.fillRect(px, 0, W - px, H);
    g.fillStyle = 'rgba(110,230,215,.35)'; g.fillRect(px, 0, 1, H);
    g.strokeStyle = 'rgba(110,230,215,.22)'; g.lineWidth = 1;
    g.strokeRect(14.5, 14.5, W - 29, H - 29);
    const t = traitsOf(sp);
    const x = px + 52;
    let y = 92;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#8fd5cf';
    g.font = '600 15px system-ui, sans-serif';
    spaced(g, commonName(sp).toUpperCase(), x, y, 3.2);
    y += 58;
    g.fillStyle = '#f1fbfa';
    let fs = 50;
    g.font = `italic ${fs}px Georgia, "Iowan Old Style", serif`;
    while (g.measureText(sp.name).width > W - x - 50 && fs > 28) { fs -= 2; g.font = `italic ${fs}px Georgia, serif`; }
    g.fillText(sp.name, x, y);
    y += 36;
    g.font = '17px system-ui, sans-serif';
    g.fillStyle = sp.extinctTick == null ? '#9ff5e2' : '#c9b3b3';
    const life = lifespan(sp, world.tick);
    g.fillText(sp.extinctTick == null ? `Living — ${plural(sp.count, 'individual')} · ${tides(life)} tides` : `Extinct — lived ${tides(life)} tides`, x, y);
    y += 26;
    const grd = g.createLinearGradient(x, 0, W - 50, 0);
    grd.addColorStop(0, 'rgba(110,230,215,.45)'); grd.addColorStop(1, 'rgba(110,230,215,0)');
    g.fillStyle = grd; g.fillRect(x, y, W - x - 50, 1);
    y += 40;
    const rows = [['Size', 'size'], ['Speed', 'speed'], ['Sense', 'sense'], ['Glow', 'glow'], ['Fertility', 'fertility'], ['Diet', 'diet']];
    const bx = x + 110, bw = W - bx - 110;
    for (const [lab, k] of rows) {
      g.fillStyle = '#8db5b5'; g.font = '15px system-ui, sans-serif';
      g.fillText(lab, x, y + 5);
      g.fillStyle = 'rgba(110,230,215,.1)';
      roundRect(g, bx, y - 4, bw, 8, 4); g.fill();
      if (k === 'diet') {
        const dg = g.createLinearGradient(bx, 0, bx + bw, 0);
        dg.addColorStop(0, 'hsla(165,70%,40%,.6)'); dg.addColorStop(0.5, 'hsla(45,60%,40%,.6)'); dg.addColorStop(1, 'hsla(355,75%,45%,.6)');
        g.fillStyle = dg; roundRect(g, bx, y - 4, bw, 8, 4); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); g.arc(bx + bw * t.diet, y, 7, 0, TAU); g.fill();
        g.fillStyle = '#5f8f90'; g.font = '11px system-ui, sans-serif';
        g.fillText('GRAZER', bx, y + 24);
        g.textAlign = 'right'; g.fillText('PREDATOR', bx + bw, y + 24); g.textAlign = 'left';
      } else {
        const fg = g.createLinearGradient(bx, 0, bx + bw, 0);
        fg.addColorStop(0, `hsla(${t.hue},80%,45%,.55)`); fg.addColorStop(1, `hsl(${t.hue},90%,62%)`);
        const f = k === 'fertility' ? fert(t) : norm(k, t[k]);
        g.fillStyle = fg; roundRect(g, bx, y - 4, Math.max(8, bw * f), 8, 4); g.fill();
      }
      g.fillStyle = '#7fa9a9'; g.font = '14px ui-monospace, Menlo, monospace'; g.textAlign = 'right';
      g.fillText(k === 'fertility' ? Math.round(fert(t) * 100) + '%' : t[k].toFixed(2), W - 52, y + 5); g.textAlign = 'left';
      y += 38;
    }
    y += 18;
    g.fillStyle = '#c4dcdc'; g.font = 'italic 17px Georgia, serif';
    y = wrap(g, describe(sp), x, y, W - x - 52, 25, 3);
    // footer
    g.fillStyle = 'rgba(160,235,225,.55)'; g.font = '13px system-ui, sans-serif';
    spaced(g, `LUMEN DEEP  ·  SEED ${world.seed}  ·  TICK ${fmt(world.tick)}`, x, H - 40, 1.6);
    g.fillStyle = 'rgba(160,235,225,.5)'; g.font = 'italic 14px Georgia, serif';
    g.fillText(`Pl. ${sp.id}`, 40, H - 40);

    cv.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lumen-deep-${sp.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }, 'image/png');
  }
  function spaced(g, text, x, y, sp) {
    for (const ch of text) { g.fillText(ch, x, y); x += g.measureText(ch).width + sp; }
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function wrap(g, text, x, y, maxW, lh, maxLines) {
    const words = text.split(' ');
    let line = '', n = 0;
    for (let i = 0; i < words.length; i++) {
      const test = line ? line + ' ' + words[i] : words[i];
      if (g.measureText(test).width > maxW && line) {
        if (++n >= maxLines + 1) return y;
        g.fillText(line, x, y); y += lh; line = words[i];
      } else line = test;
    }
    if (line && n < maxLines + 1) { g.fillText(line, x, y); y += lh; }
    return y;
  }

  // ---------- interaction ----------
  function select(id, notify = true) {
    if (!world || !world.species.has(id)) return;
    selectedId = id;
    setTab('plates');
    renderList(true);
    renderInfo(true);
    $('.ld-guide-main').scrollTop = 0;
    const el = listEl.querySelector(`[data-id="${id}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
    if (notify && onSelectSpecies) onSelectSpecies(id);
  }
  function setTab(next) {
    tab = next;
    root.querySelectorAll('.ld-guide-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    plateEl.hidden = tab !== 'plates';
    recsEl.hidden = tab !== 'records';
    if (tab === 'records') renderRecords(true);
  }

  root.addEventListener('click', (e) => {
    if (e.target === root) { hide(); return; }
    const tabBtn = e.target.closest('.ld-guide-tab');
    if (tabBtn) { setTab(tabBtn.dataset.tab); return; }
    if (e.target.closest('.ld-guide-close')) { hide(); return; }
    const act = e.target.closest('[data-act]');
    if (act) {
      if (act.dataset.act === 'save') saveCard();
      else if (act.dataset.act === 'locate') { if (onSelectSpecies) onSelectSpecies(selectedId); hide(); }
      return;
    }
    const idEl = e.target.closest('[data-id]');
    if (idEl) select(+idEl.dataset.id);
  });
  search.addEventListener('input', () => { query = search.value; renderList(true); });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = listEl.querySelector('[data-id]');
      if (first) select(+first.dataset.id);
    }
  });
  listEl.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...listEl.querySelectorAll('[data-id]')];
    const i = items.findIndex((el) => +el.dataset.id === selectedId);
    const nx = items[clamp(i + (e.key === 'ArrowDown' ? 1 : -1), 0, items.length - 1)];
    if (nx) { e.preventDefault(); select(+nx.dataset.id); listEl.querySelector(`[data-id="${nx.dataset.id}"]`)?.focus(); }
  });
  // Swallow keys while open so the sim's shortcuts (Space, 1–5, F…) don't fire; Esc closes.
  window.addEventListener('keydown', (e) => {
    if (!visible) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // let Ctrl+S / Ctrl+O reach the app
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); hide(); return; }
    if (e.key === 'Tab') {
      // loose focus trap: wrap Tab within the dialog
      const f = [...root.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')].filter((n) => n.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (!root.contains(document.activeElement) || (e.shiftKey ? i <= 0 : i === f.length - 1)) {
        e.preventDefault(); e.stopImmediatePropagation();
        f[e.shiftKey ? f.length - 1 : 0].focus();
      }
      return;
    }
    if (e.target === search) { e.stopImmediatePropagation(); return; }
    if ((e.key === 'g' || e.key === 'G') && !e.ctrlKey && !e.metaKey && !e.altKey) return; // let host toggle
    if (e.key.length === 1 || e.key === ' ') {
      e.stopImmediatePropagation();
      if (e.key === ' ' && !e.target.matches?.('input, textarea, select')) e.preventDefault();
    }
  }, true);

  // Layout convention (see style.css header): on compact screens yield to other panels.
  const COMPACT = matchMedia('(max-width: 1199px)');
  window.addEventListener('ld:panel-open', (e) => {
    if (e.detail !== 'guide' && e.detail !== 'inspector' && visible && COMPACT.matches) hide();
  });

  // ---------- public ----------
  function update(w) {
    if (w && w !== world) { world = w; infoKey = listKey = recsKey = ''; }
    if (!visible || !world) return;
    const now = performance.now();
    if (now - lastUpdate < 500) return;
    lastUpdate = now;
    ensureSelection();
    renderList(false);
    if (tab === 'plates') renderInfo(false); else renderRecords(false);
  }
  function show(speciesId) {
    if (!visible) lastFocus = document.activeElement;
    visible = true;
    root.inert = false;
    root.classList.add('ld-guide-open');
    window.dispatchEvent(new CustomEvent('ld:panel-open', { detail: 'guide' }));
    if (speciesId != null && world && world.species.has(speciesId)) { selectedId = speciesId; setTab('plates'); }
    ensureSelection();
    lastUpdate = -Infinity;
    infoKey = listKey = recsKey = '';
    update(world);
    if (!raf) raf = requestAnimationFrame(frame);
    const sel = listEl.querySelector('.ld-guide-sel');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
    (search || modal).focus?.({ preventScroll: true });
  }
  function hide() {
    if (!visible) return;
    visible = false;
    root.classList.remove('ld-guide-open');
    root.inert = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  return {
    show, hide, update,
    toggle(id) { if (visible) hide(); else show(id); },
    get visible() { return visible; },
    destroy() { hide(); root.remove(); },
  };
}
