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
  bg.addColorStop(0, '#0B141C');
  bg.addColorStop(0.6, '#070D13');
  bg.addColorStop(1, '#04080C');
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
  ctx.strokeStyle = 'rgba(132,146,154,0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
  ctx.strokeStyle = 'rgba(132,146,154,0.22)';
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
    ctx.strokeStyle = 'rgba(132,146,154,0.6)';
    ctx.beginPath();
    ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by); ctx.lineTo(bx + unitPx, by); ctx.lineTo(bx + unitPx, by - 4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(132,146,154,0.75)';
    ctx.font = '11px "IBM Plex Sans Condensed", system-ui, sans-serif';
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
  background:rgba(3,6,10,.62);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .18s ease,visibility 0s .18s;
  font:14px/1.45 var(--font-ui,"IBM Plex Sans Condensed","IBM Plex Sans",system-ui,sans-serif);color:var(--ink,#CDD5D8)}
.ld-guide-root [hidden]{display:none!important}
.ld-guide-root.ld-guide-open{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .18s ease}
.ld-guide-modal{position:relative;width:min(1240px,calc(100vw - 48px));height:min(820px,calc(100vh - 48px));
  display:grid;grid-template-columns:280px 1fr;grid-template-rows:auto 1fr;
  background:var(--hull,#0D151D);border:1px solid var(--rule,#1F2C37);border-radius:var(--r-3,10px);overflow:hidden;
  box-shadow:var(--shadow-modal,0 24px 64px rgba(0,0,0,.55));
  transform:scale(.98);transition:transform .18s cubic-bezier(.2,.7,.2,1)}
.ld-guide-open .ld-guide-modal{transform:none}
.ld-guide-head{grid-column:1/-1;display:flex;align-items:center;gap:16px;min-height:var(--ld-head-h,52px);padding:8px 10px 8px 20px;
  border-bottom:1px solid var(--rule,#1F2C37)}
.ld-guide-title{display:flex;align-items:baseline;gap:12px;font:italic 400 22px/1.2 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink,#CDD5D8);white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
.ld-guide-title small{font:400 12.5px/1 var(--font-ui,"IBM Plex Sans Condensed",system-ui,sans-serif);font-style:normal;color:var(--ink-2,#84929A)}
.ld-guide-tabs{display:flex;margin-left:auto;border:1px solid var(--rule-2,#2A3A47);border-radius:var(--r-1,2px);overflow:hidden}
.ld-guide-tab,.ld-guide-btn,.ld-guide-close{appearance:none;border:1px solid var(--rule-2,#2A3A47);background:transparent;
  color:var(--ink-2,#84929A);font:500 14px/1 var(--font-ui,"IBM Plex Sans Condensed",system-ui,sans-serif);min-height:var(--ld-close,32px);padding:0 14px;border-radius:var(--r-1,2px);cursor:pointer;transition:background .15s,border-color .15s,color .15s}
.ld-guide-tab{border:0;border-radius:0}
.ld-guide-tab+.ld-guide-tab{border-left:1px solid var(--rule-2,#2A3A47)}
.ld-guide-tab:hover,.ld-guide-btn:hover,.ld-guide-close:hover{background:var(--hull-2,#131E28);color:var(--ink,#CDD5D8)}
.ld-guide-tab[aria-selected="true"]{background:var(--hull-2,#131E28);color:var(--ink,#CDD5D8);box-shadow:inset 0 -2px 0 var(--accent,#E3A857)}
.ld-guide-close{flex:none;width:var(--ld-close,32px);height:var(--ld-close,32px);padding:0;border-color:transparent;font:20px/1 var(--font-ui,system-ui,sans-serif)}
.ld-guide-tab:focus-visible,.ld-guide-btn:focus-visible,.ld-guide-close:focus-visible,.ld-guide-item:focus-visible,.ld-guide-link:focus-visible,.ld-guide-rec:focus-visible{outline:2px solid var(--accent,#E3A857);outline-offset:-2px}
.ld-guide-side{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--rule,#1F2C37)}
.ld-guide-search{margin:12px 12px 4px;padding:7px 10px;border-radius:var(--r-1,2px);border:1px solid var(--rule-2,#2A3A47);
  background:var(--abyss,#060B11);color:var(--ink,#CDD5D8);font:14px var(--font-ui,system-ui,sans-serif);outline:none}
.ld-guide-search:focus{border-color:var(--accent,#E3A857)}
.ld-guide-search::placeholder{color:var(--ink-3,#4E5C65)}
.ld-guide-count{padding:4px 16px 8px;font-size:12.5px;color:var(--ink-3,#4E5C65);font-variant-numeric:tabular-nums}
.ld-guide-list{flex:1;overflow-y:auto;padding:0 0 12px;scrollbar-width:thin;scrollbar-color:var(--rule-2,#2A3A47) transparent}
.ld-guide-sec{padding:14px 16px 6px;font-size:12.5px;font-weight:600;color:var(--ink-2,#84929A);border-bottom:1px solid var(--rule,#1F2C37)}
.ld-guide-item{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:7px 16px;border:0;border-bottom:1px solid var(--rule,#1F2C37);border-radius:0;
  background:none;color:inherit;cursor:pointer;font:inherit}
.ld-guide-item:hover{background:var(--hull-2,#131E28)}
.ld-guide-item.ld-guide-sel{background:var(--hull-2,#131E28);box-shadow:inset 2px 0 0 var(--accent,#E3A857)}
.ld-guide-dot{flex:none;width:7px;height:7px;border-radius:50%;box-shadow:none!important}
.ld-guide-iname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:italic 15px/1.25 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink,#CDD5D8)}
.ld-guide-ext .ld-guide-iname{color:var(--ink-3,#4E5C65)}
.ld-guide-ext .ld-guide-dot{opacity:.35}
.ld-guide-inum{font-size:12.5px;color:var(--ink-2,#84929A);font-variant-numeric:tabular-nums}
.ld-guide-ext .ld-guide-inum{color:var(--ink-3,#4E5C65)}
.ld-guide-empty{padding:24px 16px;color:var(--ink-2,#84929A)}
.ld-guide-main{position:relative;min-height:0;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--rule-2,#2A3A47) transparent}
.ld-guide-plate{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(300px,1fr);gap:0;min-height:100%}
.ld-guide-fig{position:relative;min-height:340px;border-right:1px solid var(--rule,#1F2C37);background:var(--abyss,#060B11)}
.ld-guide-fig canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ld-guide-figlbl{position:absolute;left:16px;top:12px;font:12.5px var(--font-ui,system-ui,sans-serif);color:var(--ink-3,#4E5C65);font-variant-numeric:tabular-nums;pointer-events:none}
.ld-guide-info{padding:24px 28px 28px;display:flex;flex-direction:column;gap:24px}
.ld-guide-latin{font:italic 400 34px/1.1 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink,#CDD5D8);margin:0;word-break:break-word}
.ld-guide-common{order:2;font:400 14px/1.3 var(--font-ui,system-ui,sans-serif);color:var(--ink-2,#84929A);margin-top:6px}
.ld-guide-info>div:first-child{display:flex;flex-direction:column}
.ld-guide-status{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;font-size:14px;color:var(--ink-2,#84929A);font-variant-numeric:tabular-nums;margin-top:-12px}
.ld-guide-status b{color:var(--ink,#CDD5D8)!important;font-weight:600}
.ld-guide-badge{font:600 14px/1 var(--font-ui,system-ui,sans-serif);padding:0;border:0;background:none}
.ld-guide-live{color:var(--ink,#CDD5D8)}
.ld-guide-dead{color:var(--alarm,#D4634F)}
.ld-guide-rule{height:1px;background:var(--rule,#1F2C37);border:0;margin:0}
.ld-guide-lbl{font-size:12.5px;font-weight:600;color:var(--ink-2,#84929A);margin-bottom:8px}
.ld-guide-anc{font:italic 15px/1.7 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink-2,#84929A)}
.ld-guide-link{border:0;background:none;padding:0;color:var(--ink,#CDD5D8);font:inherit;cursor:pointer;border-bottom:1px solid var(--rule-2,#2A3A47)}
.ld-guide-link:hover{border-bottom-color:var(--accent,#E3A857)}
.ld-guide-link.ld-guide-gone{color:var(--ink-3,#4E5C65)}
.ld-guide-arrow{color:var(--ink-3,#4E5C65);margin:0 6px;font-style:normal}
.ld-guide-bars{display:grid;grid-template-columns:auto 1fr auto;gap:10px 14px;align-items:center;font-size:14px}
.ld-guide-bk{color:var(--ink-2,#84929A)}
.ld-guide-bv{font-size:14px;color:var(--ink,#CDD5D8);text-align:right;font-variant-numeric:tabular-nums;min-width:3em}
.ld-guide-track{position:relative;height:2px;border-radius:0;background:var(--rule,#1F2C37);border:0}
.ld-guide-fill{position:absolute;left:0;top:0;bottom:0;border-radius:0;background:var(--ink-2,#84929A)!important}
.ld-guide-diet-wrap .ld-guide-fill{background:var(--rule-2,#2A3A47)!important}
.ld-guide-diet{opacity:1}
.ld-guide-mark{position:absolute;top:50%;width:2px;height:12px;margin:-6px 0 0 -1px;border-radius:0;background:var(--accent,#E3A857);box-shadow:none}
.ld-guide-dlbl{display:flex;justify-content:space-between;grid-column:2;margin-top:-6px;font-size:12.5px;color:var(--ink-3,#4E5C65)}
.ld-guide-desc{font:16px/1.6 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink,#CDD5D8);margin:0;max-width:60ch}
.ld-guide-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:4px}
.ld-guide-btn{min-height:36px}
.ld-guide-btn.ld-guide-primary{border-color:var(--accent,#E3A857);background:var(--accent,#E3A857);color:var(--accent-ink,#1A1206);font-weight:600}
.ld-guide-btn.ld-guide-primary:hover{background:#EDB86C;color:var(--accent-ink,#1A1206)}
.ld-guide-recs{padding:16px 28px 28px;display:table;width:100%;box-sizing:border-box;border-collapse:collapse}
.ld-guide-rec{display:table-row;text-align:left;cursor:pointer;color:inherit;font:inherit;border:0;border-bottom:1px solid var(--rule,#1F2C37);background:none;width:100%}
.ld-guide-rec:hover{background:var(--hull-2,#131E28)}
.ld-guide-rec>canvas,.ld-guide-rec>span{display:table-cell;vertical-align:middle}
.ld-guide-rec canvas{width:44px;height:44px;margin:8px 0;border-radius:var(--r-1,2px)}
.ld-guide-rec>span{padding:10px 0 10px 16px}
.ld-guide-rec>span>div{display:inline-block;vertical-align:baseline}
.ld-guide-rk{width:12em;font-size:14px;color:var(--ink-2,#84929A)}
.ld-guide-rn{width:16em;font:italic 17px/1.3 var(--font-serif,"Spectral",Georgia,serif);color:var(--ink,#CDD5D8);margin:0 16px 0 0}
.ld-guide-rv{font-size:14px;color:var(--ink,#CDD5D8);font-variant-numeric:tabular-nums}
@media (max-width:820px){
  .ld-guide-modal{width:100vw;height:100%;border-radius:0;border:0;grid-template-columns:1fr;grid-template-rows:auto auto 1fr}
  .ld-guide-root{background:var(--abyss,#060B11)}
  .ld-guide-head{gap:8px;padding:8px 8px 8px 14px}
  .ld-guide-title{font-size:20px}
  .ld-guide-title small{display:none}
  .ld-guide-tab{min-height:40px}
  .ld-guide-item{min-height:40px}
  .ld-guide-search{min-height:40px}
  .ld-guide-side{border-right:0;border-bottom:1px solid var(--rule,#1F2C37);max-height:30vh}
  .ld-guide-search{margin:10px 12px 4px}
  .ld-guide-plate{grid-template-columns:1fr}
  .ld-guide-fig{min-height:0;height:min(48vh,320px);border-right:0;border-bottom:1px solid var(--rule,#1F2C37)}
  .ld-guide-info{padding:18px 16px 24px;gap:20px}
  .ld-guide-latin{font-size:28px}
  .ld-guide-recs{padding:8px 16px 20px}
  .ld-guide-rk,.ld-guide-rn{width:auto;display:block!important}
  .ld-guide-rec>span>div{display:block}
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

// Canvas text needs the webfonts in memory; wait briefly, then draw regardless.
function whenFontsReady() {
  if (!document.fonts || !document.fonts.load) return Promise.resolve();
  const loads = Promise.all([
    document.fonts.load('italic 400 40px "Spectral"'),
    document.fonts.load('400 18px "Spectral"'),
    document.fonts.load('400 16px "IBM Plex Sans Condensed"'),
    document.fonts.load('500 16px "IBM Plex Sans Condensed"'),
  ]).catch(() => {});
  return Promise.race([loads, new Promise((r) => setTimeout(r, 1200))]);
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
        <h2 class="ld-guide-title" style="margin:0">Field guide<small>Species recorded in this sea</small></h2>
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
    countEl.textContent = `${living.length} living, ${extinct.length} extinct`;
    const item = (s, ext) => `<button class="ld-guide-item${ext ? ' ld-guide-ext' : ''}${s.id === selectedId ? ' ld-guide-sel' : ''}" role="option" aria-selected="${s.id === selectedId}" data-id="${s.id}" title="${esc(commonName(s))}">
      <span class="ld-guide-dot" style="background:hsl(${traitsOf(s).hue},90%,60%);"></span>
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
      : `<span>${sp.parentId == null ? 'A founding lineage with no known ancestor.' : 'Ancestor unrecorded.'}</span>`;
    const nd = daughters(sp.id);
    const bar = (label, k, v, txt, frac = norm(k, v)) => `<span class="ld-guide-bk">${label}</span>
      <span class="ld-guide-track"><span class="ld-guide-fill" style="width:${(frac * 100).toFixed(1)}%"></span></span>
      <span class="ld-guide-bv">${txt ?? v.toFixed(2)}</span>`;
    infoEl.innerHTML = `
      <div>
        <h2 class="ld-guide-latin">${esc(sp.name)}</h2>
        <div class="ld-guide-common">${esc(commonName(sp))}</div>
      </div>
      <div class="ld-guide-status">
        ${alive ? `<span class="ld-guide-badge ld-guide-live">Living</span><span><b>${fmt(sp.count)}</b> ${sp.count === 1 ? 'individual' : 'individuals'}, peak ${fmt(sp.peak)}</span>`
          : `<span class="ld-guide-badge ld-guide-dead">Extinct</span><span>peak ${fmt(sp.peak)} individuals</span>`}
        <span>${alive ? `Since tick ${fmt(sp.bornTick)}` : `Ticks ${fmt(sp.bornTick)} to ${fmt(sp.extinctTick)}`}</span><span>${tides(life)} tides</span>${nd ? `<span>${nd} daughter species</span>` : ''}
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
        ${alive ? '<button class="ld-guide-btn" data-act="locate">Find in ocean</button>' : ''}
      </div>`;
    figLbl.textContent = `Plate ${sp.id}`;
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
    const time = (performance.now() - t0) / 1000;
    whenFontsReady().then(() => drawCard(sp, time));
  }
  function drawCard(sp, time) {
    const SERIF = '"Spectral", Georgia, serif';
    const SANS = '"IBM Plex Sans Condensed", "IBM Plex Sans", system-ui, sans-serif';
    const W = 1200, H = 675;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#060B11'; g.fillRect(0, 0, W, H);
    drawPlate(g, sp, 0, 0, 640, H, time, 0.4, { scaleBar: false });
    // right panel: solid hull with a single hairline
    const px = 640;
    g.fillStyle = '#0D151D'; g.fillRect(px, 0, W - px, H);
    g.fillStyle = '#1F2C37'; g.fillRect(px, 0, 1, H);
    const t = traitsOf(sp);
    const x = px + 52, right = W - 52;
    let y = 118;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#CDD5D8';
    let fs = 50;
    g.font = `italic 400 ${fs}px ${SERIF}`;
    while (g.measureText(sp.name).width > right - x && fs > 28) { fs -= 2; g.font = `italic 400 ${fs}px ${SERIF}`; }
    g.fillText(sp.name, x, y);
    y += 34;
    g.fillStyle = '#84929A'; g.font = `400 19px ${SANS}`;
    g.fillText(commonName(sp), x, y);
    y += 30;
    const life = lifespan(sp, world.tick);
    g.font = `500 17px ${SANS}`;
    g.fillStyle = sp.extinctTick == null ? '#CDD5D8' : '#D4634F';
    const status = sp.extinctTick == null ? 'Living' : 'Extinct';
    g.fillText(status, x, y);
    const sw = g.measureText(status).width;
    g.fillStyle = '#84929A'; g.font = `400 17px ${SANS}`;
    g.fillText(sp.extinctTick == null ? `${plural(sp.count, 'individual')}, ${tides(life)} tides` : `lived ${tides(life)} tides`, x + sw + 14, y);
    y += 28;
    g.fillStyle = '#1F2C37'; g.fillRect(x, y, right - x, 1);
    y += 44;
    const rows = [['Size', 'size'], ['Speed', 'speed'], ['Sense', 'sense'], ['Glow', 'glow'], ['Fertility', 'fertility'], ['Diet', 'diet']];
    const bx = x + 100, bw = right - bx - 70;
    for (const [lab, k] of rows) {
      g.fillStyle = '#84929A'; g.font = `400 16px ${SANS}`; g.textAlign = 'left';
      g.fillText(lab, x, y + 5);
      g.fillStyle = '#1F2C37'; g.fillRect(bx, y - 1, bw, 2);
      if (k === 'diet') {
        g.fillStyle = '#2A3A47'; g.fillRect(bx, y - 1, bw, 2);
        g.fillStyle = '#E3A857'; g.fillRect(Math.round(bx + bw * t.diet) - 1, y - 7, 2, 14);
        g.fillStyle = '#4E5C65'; g.font = `400 13px ${SANS}`;
        g.fillText('Grazer', bx, y + 24);
        g.textAlign = 'right'; g.fillText('Predator', bx + bw, y + 24); g.textAlign = 'left';
      } else {
        const f = k === 'fertility' ? fert(t) : norm(k, t[k]);
        g.fillStyle = '#84929A'; g.fillRect(bx, y - 1, Math.max(2, bw * f), 2);
      }
      g.fillStyle = '#CDD5D8'; g.font = `400 16px ${SANS}`; g.textAlign = 'right';
      if ('fontVariantNumeric' in g) g.fontVariantNumeric = 'tabular-nums';
      g.fillText(k === 'fertility' ? Math.round(fert(t) * 100) + '%' : t[k].toFixed(2), right, y + 5); g.textAlign = 'left';
      y += 38;
    }
    y += 22;
    g.fillStyle = '#CDD5D8'; g.font = `400 18px ${SERIF}`;
    y = wrap(g, describe(sp), x, y, right - x, 27, 3);
    // footer
    g.fillStyle = '#4E5C65'; g.font = `400 14px ${SANS}`;
    g.fillText(`Lumen Deep, seed ${world.seed}, tick ${fmt(world.tick)}`, x, H - 40);
    g.fillStyle = '#84929A'; g.font = `400 14px ${SANS}`;
    g.fillText(`Plate ${sp.id}`, 40, H - 40);
    g.fillStyle = '#E3A857'; g.fillRect(x, H - 72, 24, 2);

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
    if (lastFocus && lastFocus.focus && lastFocus.isConnected && !root.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    // Never leave focus parked on the hidden search box: it would swallow the next shortcut key.
    if (root.contains(document.activeElement)) document.activeElement.blur();
  }

  return {
    show, hide, update,
    toggle(id) { if (visible) hide(); else show(id); },
    get visible() { return visible; },
    destroy() { hide(); root.remove(); },
  };
}
