// Lumen Deep — Genome Lab: design a creature and release it into the ocean.
//
//   const lab = createLab(document.body, {
//     getWorld: () => state.world,
//     onRelease(creatures, species) {},
//     getDropPoint: () => ({ x, y }),        // optional; defaults to the world centre
//   });
//   lab.show(); lab.hide(); lab.toggle(); lab.visible; lab.update(world);
//
// Self-contained: injects its own <style> (classes prefixed `ld-lab-`). Modal on the z 1000
// layer; dispatches `ld:panel-open` 'lab' when it opens; Esc closes (capture listener).

import { drawCreatureFigure } from '../render/renderer.js';
import { commonName } from '../fieldguide/fieldguide.js';
import { introduceGenome } from '../sim/world.js';
import { TRAITS } from '../sim/genome.js';
import {
  PRESETS, NAME_MAX, sanitizeName, procName, clampTraits, defaultDesign, randomDesign, buildGenome, estimateBudget,
} from './design.js';

const TAU = Math.PI * 2;
const STORE_KEY = 'lumen-deep:designs';
const MAX_SAVED = 6;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const mathRng = { next: Math.random, range: (a, b) => a + (b - a) * Math.random() };
const MAX_R = 3 + TRAITS.size[1] * 7;

// Slider rows: key, label, min..max of the slider (fertility is shown inverted: right = prolific).
const SLIDERS = [
  { k: 'size', label: 'Size', lo: 'tiny', hi: 'huge' },
  { k: 'speed', label: 'Speed', lo: 'languid', hi: 'swift' },
  { k: 'sense', label: 'Sense', lo: 'near-blind', hi: 'keen' },
  { k: 'glow', label: 'Glow', lo: 'dim', hi: 'brilliant' },
  { k: 'fertility', label: 'Fertility', lo: 'hoards', hi: 'prolific', invert: true },
];

const CSS = `
.ld-lab-root{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;
  background:rgba(1,6,12,.55);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .22s ease,visibility 0s .22s;
  font:13px/1.45 var(--font,system-ui,-apple-system,"Segoe UI",sans-serif);color:var(--ink,#def1fb)}
.ld-lab-root [hidden]{display:none!important}
.ld-lab-root.ld-lab-open{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .22s ease}
.ld-lab-modal{position:relative;width:min(1080px,calc(100vw - 48px));height:min(740px,calc(100vh - 48px));
  display:grid;grid-template-columns:minmax(0,1.08fr) minmax(340px,1fr);grid-template-rows:auto minmax(0,1fr) auto;
  background:var(--ld-panel-bg,linear-gradient(180deg,rgba(14,32,58,.80),rgba(5,13,30,.86)));
  -webkit-backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));
  border:var(--ld-panel-border,1px solid rgba(130,222,255,.13));border-radius:var(--r,14px);overflow:hidden;
  box-shadow:var(--ld-panel-shadow,0 30px 80px rgba(0,0,0,.6));transform:translateY(8px) scale(.99);transition:transform .25s ease}
.ld-lab-open .ld-lab-modal{transform:none}
.ld-lab-head{grid-column:1/-1;display:flex;align-items:center;gap:12px;min-height:var(--ld-head-h,48px);padding:8px 8px 8px 16px;border-bottom:1px solid rgba(130,222,255,.10)}
.ld-lab-title{display:flex;align-items:center;gap:10px;margin:0;font:600 11.5px/1.2 var(--font,system-ui,sans-serif);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-2,#9db8cb);white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
.ld-lab-title::before{content:"";flex:none;width:7px;height:7px;border-radius:50%;background:var(--accent,#66e8ff);box-shadow:0 0 10px rgba(102,232,255,.8)}
.ld-lab-title small{font:400 10.5px/1 var(--mono,ui-monospace,monospace);letter-spacing:.04em;text-transform:none;color:var(--ink-3,#64819a)}
.ld-lab-btn,.ld-lab-close,.ld-lab-seg button{appearance:none;border:1px solid var(--line-2,rgba(130,222,255,.26));background:rgba(130,222,255,.06);
  color:var(--ink-2,#9db8cb);font:500 12.5px/1 var(--font,system-ui,sans-serif);letter-spacing:.03em;min-height:var(--ld-close,32px);padding:0 14px;border-radius:var(--r-sm,9px);cursor:pointer;
  transition:background .15s,border-color .15s,color .15s,box-shadow .15s}
.ld-lab-btn:hover,.ld-lab-close:hover,.ld-lab-seg button:hover{background:rgba(130,222,255,.14);border-color:rgba(130,222,255,.45);color:#def1fb}
.ld-lab-close{margin-left:auto;flex:none;width:var(--ld-close,32px);height:var(--ld-close,32px);padding:0;font:18px/1 system-ui,sans-serif}
.ld-lab-root :focus-visible{outline:2px solid rgba(102,232,255,.7);outline-offset:2px}
.ld-lab-stage{position:relative;min-height:0;border-right:1px solid rgba(130,222,255,.10);overflow:hidden}
.ld-lab-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ld-lab-names{position:absolute;left:22px;right:22px;top:18px;pointer-events:none}
.ld-lab-common{font:600 11px/1 var(--font,system-ui,sans-serif);letter-spacing:.22em;text-transform:uppercase;color:#8fd5cf;min-height:11px}
.ld-lab-latin{font:italic 400 32px/1.1 Georgia,"Iowan Old Style","Palatino Linotype",serif;color:#f1fbfa;margin-top:7px;word-break:break-word;text-shadow:0 2px 18px rgba(0,0,0,.6)}
.ld-lab-budget{position:absolute;left:16px;right:16px;bottom:16px;padding:11px 13px 12px;border-radius:var(--r-sm,9px);
  background:rgba(2,10,22,.62);border:1px solid rgba(130,222,255,.12);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.ld-lab-brow{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.ld-lab-blbl{font:600 10px/1 var(--font,system-ui,sans-serif);letter-spacing:.18em;text-transform:uppercase;color:var(--ink-3,#64819a)}
.ld-lab-bval{font:600 13px/1 var(--font,system-ui,sans-serif);letter-spacing:.06em;text-transform:uppercase}
.ld-lab-bval[data-level="lean"]{color:#8ff0d4}.ld-lab-bval[data-level="balanced"]{color:var(--accent,#66e8ff)}.ld-lab-bval[data-level="hungry"]{color:var(--gold,#ffd479)}
.ld-lab-bnum{margin-left:auto;font:11.5px/1 var(--mono,ui-monospace,monospace);color:var(--ink-2,#9db8cb);font-variant-numeric:tabular-nums}
.ld-lab-meter{position:relative;height:6px;margin-top:9px;border-radius:3px;background:linear-gradient(90deg,rgba(80,230,190,.35),rgba(102,232,255,.35) 45%,rgba(255,212,121,.4) 70%,rgba(255,129,151,.5));opacity:.9}
.ld-lab-meter i{position:absolute;top:50%;width:11px;height:11px;margin:-5.5px 0 0 -5.5px;border-radius:50%;background:#fff;box-shadow:0 0 8px rgba(255,255,255,.7);transition:left .2s var(--ease,ease)}
.ld-lab-warn{margin-top:9px;font-size:12px;color:var(--danger,#ff8197);display:flex;gap:7px;align-items:flex-start}
.ld-lab-warn::before{content:"!";flex:none;display:inline-grid;place-items:center;width:16px;height:16px;border-radius:50%;border:1px solid currentColor;font:700 10px/1 system-ui;margin-top:1px}
.ld-lab-warn.ld-lab-soft{color:var(--gold,#ffd479)}
.ld-lab-side{min-height:0;overflow-y:auto;padding:4px 18px 18px;scrollbar-width:thin;scrollbar-color:rgba(130,222,255,.25) transparent}
.ld-lab-sec{padding:14px 0 4px}
.ld-lab-sec + .ld-lab-sec{border-top:1px solid rgba(130,222,255,.07)}
.ld-lab-h{font:600 10px/1 var(--font,system-ui,sans-serif);letter-spacing:.2em;text-transform:uppercase;color:var(--ink-3,#64819a);margin:0 0 10px}
.ld-lab-name{display:flex;gap:6px}
.ld-lab-input{flex:1;min-width:0;min-height:36px;padding:7px 11px;border-radius:var(--r-sm,9px);border:1px solid rgba(130,222,255,.2);background:rgba(0,8,18,.55);
  color:#f1fbfa;font:italic 16px/1.2 Georgia,"Iowan Old Style",serif;outline:none}
.ld-lab-input:focus{border-color:rgba(102,232,255,.55)}
.ld-lab-reroll{flex:none;width:36px;padding:0;font-size:15px}
.ld-lab-row{display:grid;grid-template-columns:72px 1fr 64px;align-items:center;gap:4px 12px;margin:2px 0 8px}
.ld-lab-k{color:var(--ink-2,#9db8cb);letter-spacing:.02em}
.ld-lab-v{font:11.5px/1 var(--mono,ui-monospace,monospace);color:var(--ink-2,#9db8cb);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.ld-lab-ends{grid-column:2;display:flex;justify-content:space-between;margin-top:-6px;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#4f6d84}
.ld-lab-range{-webkit-appearance:none;appearance:none;width:100%;height:28px;margin:0;background:transparent;cursor:pointer;--fill:50%;--c:var(--accent,#66e8ff)}
.ld-lab-range::-webkit-slider-runnable-track{height:5px;border-radius:3px;background:linear-gradient(90deg,var(--c) var(--fill),rgba(130,222,255,.12) var(--fill))}
.ld-lab-range::-moz-range-track{height:5px;border-radius:3px;background:linear-gradient(90deg,var(--c) var(--fill),rgba(130,222,255,.12) var(--fill))}
.ld-lab-range::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-5.5px;border-radius:50%;background:#eafcff;border:0;box-shadow:0 0 0 3px rgba(102,232,255,.25),0 0 10px rgba(102,232,255,.6)}
.ld-lab-range::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#eafcff;border:0;box-shadow:0 0 0 3px rgba(102,232,255,.25),0 0 10px rgba(102,232,255,.6)}
.ld-lab-range.ld-lab-diet::-webkit-slider-runnable-track{background:linear-gradient(90deg,hsl(165,70%,42%),hsl(45,65%,45%),hsl(355,75%,52%))}
.ld-lab-range.ld-lab-diet::-moz-range-track{background:linear-gradient(90deg,hsl(165,70%,42%),hsl(45,65%,45%),hsl(355,75%,52%))}
.ld-lab-range.ld-lab-hue::-webkit-slider-runnable-track{height:12px;border-radius:6px;background:linear-gradient(90deg,hsl(0,90%,58%),hsl(60,90%,58%),hsl(120,90%,52%),hsl(180,90%,52%),hsl(240,90%,62%),hsl(300,90%,60%),hsl(360,90%,58%))}
.ld-lab-range.ld-lab-hue::-moz-range-track{height:12px;border-radius:6px;background:linear-gradient(90deg,hsl(0,90%,58%),hsl(60,90%,58%),hsl(120,90%,52%),hsl(180,90%,52%),hsl(240,90%,62%),hsl(300,90%,60%),hsl(360,90%,58%))}
.ld-lab-range.ld-lab-hue::-webkit-slider-thumb{width:20px;height:20px;margin-top:-4px;background:var(--c);border:2px solid #fff;box-shadow:0 0 12px var(--c)}
.ld-lab-range.ld-lab-hue::-moz-range-thumb{width:16px;height:16px;background:var(--c);border:2px solid #fff;box-shadow:0 0 12px var(--c)}
.ld-lab-swatch{display:inline-block;width:12px;height:12px;border-radius:50%;vertical-align:-1px;margin-right:6px;background:var(--c);box-shadow:0 0 8px var(--c)}
.ld-lab-presets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.ld-lab-preset{appearance:none;text-align:left;display:flex;flex-direction:column;gap:5px;padding:10px 11px;border-radius:var(--r-sm,9px);cursor:pointer;color:inherit;font:inherit;
  border:1px solid rgba(130,222,255,.16);background:rgba(130,222,255,.03);transition:background .15s,border-color .15s}
.ld-lab-preset:hover{background:rgba(130,222,255,.09);border-color:rgba(130,222,255,.4)}
.ld-lab-preset[aria-checked="true"]{background:rgba(102,232,255,.13);border-color:rgba(102,232,255,.6);box-shadow:inset 0 0 0 1px rgba(102,232,255,.25)}
.ld-lab-preset b{font:600 12.5px/1.1 var(--font,system-ui,sans-serif);color:#eafcff;letter-spacing:.02em}
.ld-lab-preset span{font-size:11.5px;line-height:1.35;color:var(--ink-3,#7b97ad)}
.ld-lab-saved{display:flex;flex-wrap:wrap;gap:8px}
.ld-lab-thumb{appearance:none;padding:0;width:58px;height:58px;border-radius:var(--r-sm,9px);border:1px solid rgba(130,222,255,.16);background:#020a16;cursor:pointer;overflow:hidden;transition:border-color .15s,transform .15s}
.ld-lab-thumb:hover{border-color:rgba(102,232,255,.6);transform:translateY(-1px)}
.ld-lab-thumb canvas{display:block;width:100%;height:100%}
.ld-lab-foot{grid-column:1/-1;display:flex;align-items:center;gap:10px;padding:10px 12px 10px 16px;border-top:1px solid rgba(130,222,255,.10);background:rgba(2,9,20,.35)}
.ld-lab-flbl{font:600 10px/1 var(--font,system-ui,sans-serif);letter-spacing:.18em;text-transform:uppercase;color:var(--ink-3,#64819a)}
.ld-lab-seg{display:inline-flex;border-radius:var(--r-sm,9px);overflow:hidden;border:1px solid var(--line-2,rgba(130,222,255,.26))}
.ld-lab-seg button{border:0;border-radius:0;min-width:42px;padding:0 10px;font-variant-numeric:tabular-nums}
.ld-lab-seg button + button{border-left:1px solid var(--line-2,rgba(130,222,255,.26))}
.ld-lab-seg button[aria-checked="true"]{background:rgba(102,232,255,.18);color:#fff}
.ld-lab-spacer{flex:1}
.ld-lab-release{border-color:rgba(102,232,255,.6);background:linear-gradient(180deg,rgba(102,232,255,.28),rgba(69,217,196,.18));color:#f2feff;font-weight:600;padding:0 18px;min-height:38px;
  box-shadow:0 0 22px -6px rgba(102,232,255,.7)}
.ld-lab-release:hover{background:linear-gradient(180deg,rgba(102,232,255,.4),rgba(69,217,196,.28));box-shadow:0 0 28px -4px rgba(102,232,255,.85)}
.ld-lab-randomize{min-height:38px}
@media (max-width:820px){
  .ld-lab-root{background:rgba(0,4,10,.9)}
  .ld-lab-modal{width:100vw;height:100%;border-radius:0;border:0;grid-template-columns:1fr;grid-template-rows:auto minmax(220px,38vh) minmax(0,1fr) auto}
  .ld-lab-stage{border-right:0;border-bottom:1px solid rgba(130,222,255,.10)}
  .ld-lab-head{padding:8px 8px 8px 14px}
  .ld-lab-title small{display:none}
  .ld-lab-names{left:14px;right:14px;top:12px}
  .ld-lab-latin{font-size:24px;margin-top:5px}
  .ld-lab-budget{left:10px;right:10px;bottom:10px;padding:9px 11px 10px}
  .ld-lab-side{padding:2px 14px 14px}
  .ld-lab-row{grid-template-columns:66px 1fr 58px;gap:2px 10px}
  .ld-lab-range{height:36px}
  .ld-lab-preset{padding:9px}
  .ld-lab-preset span{font-size:11px}
  .ld-lab-input{min-height:40px}
  .ld-lab-reroll{width:40px}
  .ld-lab-foot{flex-wrap:wrap;gap:8px;padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px))}
  .ld-lab-flbl{display:none}
  .ld-lab-seg button{min-width:40px}
  .ld-lab-spacer{display:none}
  .ld-lab-randomize{flex:none}
  .ld-lab-release{flex:1 1 100%;order:3;min-height:44px}
}
@media (max-width:400px){.ld-lab-presets{gap:6px}.ld-lab-preset span{display:none}}
@media (prefers-reduced-motion:reduce){.ld-lab-root,.ld-lab-modal,.ld-lab-meter i{transition:none}}
`;

function injectStyles() {
  if (document.getElementById('ld-lab-style')) return;
  const s = document.createElement('style');
  s.id = 'ld-lab-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ---- persistence (best effort; storage may be blocked)
function loadSaved() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.filter((d) => d && d.traits && PRESETS[d.preset]).slice(0, MAX_SAVED)
      .map((d) => ({ traits: clampTraits(d.traits), preset: d.preset, seed: d.seed >>> 0, name: sanitizeName(d.name) || procName(d.seed >>> 0, d.traits.diet) }));
  } catch { return []; }
}
function storeSaved(list) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, MAX_SAVED))); } catch { /* storage unavailable */ }
}
const sameDesign = (a, b) => a.seed === b.seed && a.preset === b.preset && a.name === b.name
  && Object.keys(a.traits).every((k) => Math.abs(a.traits[k] - b.traits[k]) < 1e-6);

// Creature-like for drawCreatureFigure.
const figureOf = (t) => ({ id: 0, radius: 3 + t.size * 7, hue: t.hue, glow: t.glow, diet: t.diet, energy: 1, maxEnergy: 1 });

function drawThumb(cv, design) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const S = 58;
  cv.width = S * dpr; cv.height = S * dpr;
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const bg = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.7);
  bg.addColorStop(0, `hsla(${design.traits.hue},70%,22%,.55)`); bg.addColorStop(1, '#020a16');
  g.fillStyle = bg; g.fillRect(0, 0, S, S);
  const c = figureOf(design.traits);
  c.thrust = 0.5; c.pulse = 0.2; c.angle = -0.35;
  const pred = c.diet > 0.5;
  const scale = (S * 0.62) / ((pred ? 4.6 : 6.2) * c.radius);
  drawCreatureFigure(g, c, S / 2 + (pred ? 0.1 : 0.9) * c.radius * scale, S / 2, scale, 1.3);
}

// ---------------------------------------------------------------- component
export function createLab(container, { getWorld, onRelease, getDropPoint } = {}) {
  injectStyles();
  const root = document.createElement('div');
  root.className = 'ld-lab-root';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Genome Lab');
  const sliderRow = (s) => `
    <div class="ld-lab-row">
      <label class="ld-lab-k" for="ld-lab-${s.k}">${s.label}</label>
      <input class="ld-lab-range" id="ld-lab-${s.k}" type="range" min="0" max="1000" step="1" data-k="${s.k}">
      <span class="ld-lab-v" data-v="${s.k}"></span>
      <div class="ld-lab-ends"><span>${s.lo}</span><span>${s.hi}</span></div>
    </div>`;
  root.innerHTML = `
    <div class="ld-lab-modal">
      <header class="ld-lab-head">
        <h2 class="ld-lab-title">Genome Lab<small>design a lineage · release it into the deep</small></h2>
        <button class="ld-lab-close" type="button" aria-label="Close Genome Lab" title="Close (Esc)">&times;</button>
      </header>
      <div class="ld-lab-stage">
        <canvas aria-hidden="true"></canvas>
        <div class="ld-lab-names"><div class="ld-lab-common"></div><div class="ld-lab-latin"></div></div>
        <div class="ld-lab-budget" aria-live="polite">
          <div class="ld-lab-brow"><span class="ld-lab-blbl">Energy budget</span><span class="ld-lab-bval"></span><span class="ld-lab-bnum"></span></div>
          <div class="ld-lab-meter"><i></i></div>
          <div class="ld-lab-warns"></div>
        </div>
      </div>
      <div class="ld-lab-side">
        <section class="ld-lab-sec">
          <h3 class="ld-lab-h"><label for="ld-lab-name">Species name</label></h3>
          <div class="ld-lab-name">
            <input class="ld-lab-input" id="ld-lab-name" type="text" maxlength="${NAME_MAX}" autocomplete="off" spellcheck="false">
            <button class="ld-lab-btn ld-lab-reroll" type="button" data-act="rename" title="New Latin name" aria-label="Generate a new Latin name">&#x21bb;</button>
          </div>
        </section>
        <section class="ld-lab-sec">
          <h3 class="ld-lab-h">Body</h3>
          ${SLIDERS.map(sliderRow).join('')}
        </section>
        <section class="ld-lab-sec">
          <h3 class="ld-lab-h">Diet &amp; colour</h3>
          <div class="ld-lab-row">
            <label class="ld-lab-k" for="ld-lab-diet">Diet</label>
            <input class="ld-lab-range ld-lab-diet" id="ld-lab-diet" type="range" min="0" max="1000" step="1" data-k="diet">
            <span class="ld-lab-v" data-v="diet"></span>
            <div class="ld-lab-ends"><span>grazer</span><span>predator</span></div>
          </div>
          <div class="ld-lab-row">
            <label class="ld-lab-k" for="ld-lab-hue">Hue</label>
            <input class="ld-lab-range ld-lab-hue" id="ld-lab-hue" type="range" min="0" max="359" step="1" data-k="hue">
            <span class="ld-lab-v" data-v="hue"></span>
          </div>
        </section>
        <section class="ld-lab-sec">
          <h3 class="ld-lab-h" id="ld-lab-beh">Behaviour</h3>
          <div class="ld-lab-presets" role="radiogroup" aria-labelledby="ld-lab-beh">
            ${Object.entries(PRESETS).map(([k, p]) => `<button type="button" class="ld-lab-preset" role="radio" data-preset="${k}"><b>${p.label}</b><span>${p.blurb}</span></button>`).join('')}
          </div>
        </section>
        <section class="ld-lab-sec ld-lab-savedsec" hidden>
          <h3 class="ld-lab-h">Recent designs</h3>
          <div class="ld-lab-saved"></div>
        </section>
      </div>
      <footer class="ld-lab-foot">
        <span class="ld-lab-flbl" id="ld-lab-countlbl">Release</span>
        <div class="ld-lab-seg" role="radiogroup" aria-labelledby="ld-lab-countlbl">
          ${[1, 5, 10].map((n) => `<button type="button" role="radio" data-count="${n}" aria-label="Release ${n}">×${n}</button>`).join('')}
        </div>
        <span class="ld-lab-spacer"></span>
        <button class="ld-lab-btn ld-lab-randomize" type="button" data-act="randomize">Randomize</button>
        <button class="ld-lab-btn ld-lab-release" type="button" data-act="release">Release into the deep</button>
      </footer>
    </div>`;
  root.inert = true;
  container.appendChild(root);

  const $ = (sel) => root.querySelector(sel);
  const modal = $('.ld-lab-modal');
  const stage = $('.ld-lab-stage');
  const canvas = stage.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const nameIn = $('#ld-lab-name');
  const commonEl = $('.ld-lab-common');
  const latinEl = $('.ld-lab-latin');
  const bval = $('.ld-lab-bval'), bnum = $('.ld-lab-bnum'), meterDot = $('.ld-lab-meter i'), warnsEl = $('.ld-lab-warns');
  const savedSec = $('.ld-lab-savedsec'), savedEl = $('.ld-lab-saved');
  const ranges = [...root.querySelectorAll('.ld-lab-range')];

  let world = null;
  let visible = false;
  let lastFocus = null;
  let raf = 0, t0 = performance.now(), pulse = 0, nextPulse = 1.2;
  let design = defaultDesign((Math.random() * 2 ** 31) | 0);
  let nameEdited = false;
  let count = 5;
  let saved = loadSaved();
  let cw = 0, ch = 0;

  const currentWorld = () => (getWorld ? getWorld() : null) || world;

  // ---------- slider <-> trait mapping
  const toSlider = (k, v) => {
    if (k === 'hue') return Math.round(v) % 360;
    const [a, b] = TRAITS[k];
    const f = (v - a) / (b - a);
    return Math.round((SLIDERS.find((s) => s.k === k)?.invert ? 1 - f : f) * 1000);
  };
  const fromSlider = (k, raw) => {
    if (k === 'hue') return +raw;
    const [a, b] = TRAITS[k];
    let f = raw / 1000;
    if (SLIDERS.find((s) => s.k === k)?.invert) f = 1 - f;
    return a + f * (b - a);
  };
  const fmtVal = (k, v) => {
    if (k === 'hue') return `${Math.round(v)}°`;
    if (k === 'fertility') { const [a, b] = TRAITS.fertility; return `${Math.round((1 - (v - a) / (b - a)) * 100)}%`; }
    if (k === 'diet') return v < 0.4 ? 'grazer' : v > 0.6 ? 'predator' : 'omnivore';
    return `${v.toFixed(2)}×`;
  };

  // ---------- render state into the DOM
  function syncControls() {
    const t = design.traits;
    const hueCol = `hsl(${t.hue},90%,60%)`;
    for (const r of ranges) {
      const k = r.dataset.k;
      r.value = toSlider(k, t[k]);
      r.style.setProperty('--fill', `${(r.value / r.max) * 100}%`);
      r.style.setProperty('--c', k === 'hue' ? hueCol : `hsl(${t.hue},85%,62%)`);
    }
    for (const el of root.querySelectorAll('[data-v]')) {
      const k = el.dataset.v;
      el.innerHTML = k === 'hue' ? `<span class="ld-lab-swatch" style="--c:${hueCol}"></span>${fmtVal(k, t[k])}` : esc(fmtVal(k, t[k]));
    }
    for (const b of root.querySelectorAll('[data-preset]')) b.setAttribute('aria-checked', String(b.dataset.preset === design.preset));
    for (const b of root.querySelectorAll('[data-count]')) b.setAttribute('aria-checked', String(+b.dataset.count === count));
    if (document.activeElement !== nameIn) nameIn.value = design.name;
    syncReadouts();
  }
  function syncReadouts() {
    const t = design.traits;
    commonEl.textContent = commonName({ id: (design.seed % 9973) + 1, name: design.name, hue: t.hue, diet: t.diet, founder: { traits: t } });
    latinEl.textContent = sanitizeName(design.name) || design.name || '—';
    const w = currentWorld();
    const b = estimateBudget(design, w?.params?.metabolism ?? 1);
    bval.textContent = b.level;
    bval.dataset.level = b.level;
    bnum.textContent = `${b.cost.toFixed(1)} energy/s · ${Math.round(b.reserve)} s reserve`;
    meterDot.style.left = `${clamp((b.ratio - 0.5) / 1.3, 0, 1) * 100}%`;
    const warns = b.unviable ? b.warnings : b.warnings.slice(0, 1);
    warnsEl.innerHTML = (b.unviable ? [`Likely unviable. ${warns[0] || ''}`, ...warns.slice(1)] : warns)
      .map((m, i) => `<div class="ld-lab-warn${b.unviable && i === 0 ? '' : ' ld-lab-soft'}">${esc(m)}</div>`).join('');
  }
  function renderSaved() {
    savedSec.hidden = saved.length === 0;
    savedEl.innerHTML = saved.map((d, i) => `<button type="button" class="ld-lab-thumb" data-saved="${i}" title="${esc(d.name)} · ${PRESETS[d.preset].label}" aria-label="Load design ${esc(d.name)}"><canvas></canvas></button>`).join('');
    savedEl.querySelectorAll('canvas').forEach((cv, i) => drawThumb(cv, saved[i]));
  }

  // ---------- preview
  function resize() {
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cw = Math.max(1, r.width); ch = Math.max(1, r.height);
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { resize(); if (!raf) draw(); }) : null;
  ro?.observe(stage);

  let lastFrame = performance.now();
  function draw() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    const time = (now - t0) / 1000;
    if (!cw) resize();
    const w = cw, h = ch, t = design.traits;
    // top area holds the names, bottom the budget card: centre the specimen between them
    const top = Math.min(110, h * 0.26), bot = Math.min(118, h * 0.3);
    const cx = w / 2, cy = top + (h - top - bot) / 2;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(w, h) * 0.6);
    bg.addColorStop(0, 'hsl(205,55%,9%)'); bg.addColorStop(0.6, 'hsl(212,60%,4.5%)'); bg.addColorStop(1, 'hsl(220,60%,1.5%)');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const R = Math.max(30, Math.min(w * 0.42, (h - top - bot) * 0.62));
    const wash = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.25);
    wash.addColorStop(0, `hsla(${t.hue},80%,42%,${0.1 + t.glow * 0.1})`); wash.addColorStop(1, `hsla(${t.hue},80%,40%,0)`);
    ctx.fillStyle = wash; ctx.fillRect(0, 0, w, h);
    // marine snow
    for (let i = 0; i < 46; i++) {
      const hh = Math.imul(i * 2654435761, 2246822519) >>> 0;
      const px = ((hh % 1000) / 1000) * w + Math.sin(time * 0.2 + i) * 6;
      const py = ((((hh >>> 10) % 1000) / 1000) * h + time * (4 + (i % 5))) % h;
      ctx.fillStyle = `rgba(190,225,255,${0.05 + ((hh >>> 20) % 10) / 110})`;
      ctx.fillRect(px, py, 1.2, 1.2);
    }
    // specimen ring with ticks; sense radius shown as a dashed arc scaled with the trait
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(110,230,215,0.14)';
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(110,230,215,0.26)';
    ctx.beginPath();
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU, l = i % 6 === 0 ? 7 : 3;
      ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.lineTo(cx + Math.cos(a) * (R - l), cy + Math.sin(a) * (R - l));
    }
    ctx.stroke();
    const senseR = R * (0.45 + 0.5 * (t.sense - TRAITS.sense[0]) / (TRAITS.sense[1] - TRAITS.sense[0]));
    ctx.save();
    ctx.setLineDash([2, 6]);
    ctx.lineDashOffset = -time * 6;
    ctx.strokeStyle = `hsla(${t.hue},80%,70%,0.22)`;
    ctx.beginPath(); ctx.arc(cx, cy, senseR, 0, TAU); ctx.stroke();
    ctx.restore();
    // creature: fixed scale (relative to the largest possible body) so size reads true
    const c = figureOf(t);
    const pred = c.diet > 0.5;
    const scale = Math.max(0.5, Math.min((R * 1.5) / (6.2 * MAX_R), (R * 1.15) / (3.2 * MAX_R)));
    const speedF = (t.speed - TRAITS.speed[0]) / (TRAITS.speed[1] - TRAITS.speed[0]);
    const stroke = design.preset === 'wanderer' ? 0.75 : 0.55;
    c.thrust = clamp(stroke + 0.32 * Math.sin(time * (0.7 + speedF * 0.9)), 0.05, 1);
    nextPulse -= dt;
    if (nextPulse <= 0) { pulse = 1; nextPulse = 2.2 + Math.random() * 1.8; }
    pulse *= Math.pow(0.93, dt * 30);
    c.pulse = pulse * (0.4 + 0.6 * t.glow);
    c.angle = Math.sin(time * 0.5) * 0.08;
    c.phase = time * (2.5 + c.thrust * 11) * (0.7 + speedF * 0.6);
    const shift = (pred ? 0.15 : 1.1) * c.radius * scale;
    drawCreatureFigure(ctx, c, cx + shift, cy + Math.sin(time * 0.9) * 4, scale, time);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // scale bar (10 world units), tucked in the top-right
    const unitPx = 10 * scale;
    const bx = w - 22 - unitPx, by = top - 18;
    ctx.strokeStyle = 'rgba(160,235,225,0.5)';
    ctx.beginPath(); ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by); ctx.lineTo(bx + unitPx, by); ctx.lineTo(bx + unitPx, by - 4); ctx.stroke();
    ctx.fillStyle = 'rgba(160,235,225,0.55)';
    ctx.font = 'italic 11px Georgia, "Iowan Old Style", serif';
    ctx.textAlign = 'right';
    ctx.fillText('10 units', bx - 8, by + 1);
    ctx.textAlign = 'left';
    // vignette
    const vg = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.35, cx, cy, Math.hypot(w, h) * 0.6);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,2,6,0.7)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
  }
  function frame() {
    raf = 0;
    if (!visible) return;
    draw();
    raf = requestAnimationFrame(frame);
  }

  // ---------- design changes
  function setDesign(next, { keepName = false } = {}) {
    design = { traits: clampTraits(next.traits), preset: PRESETS[next.preset] ? next.preset : 'cautious', seed: next.seed >>> 0, name: next.name };
    if (!keepName) nameEdited = false;
    if (!design.name) design.name = procName(design.seed, design.traits.diet);
    syncControls();
  }
  const dietClass = (v) => (v > 0.6 ? 2 : v < 0.4 ? 0 : 1);
  function onRange(r) {
    const k = r.dataset.k;
    const prevDiet = design.traits.diet;
    design.traits[k] = fromSlider(k, +r.value);
    // Procedural names follow the diet class (grazer/predator epithets) until the user edits them.
    if (k === 'diet' && !nameEdited && dietClass(prevDiet) !== dietClass(design.traits.diet)) {
      design.name = procName(design.seed, design.traits.diet);
      nameIn.value = design.name;
    }
    syncControls();
  }
  for (const r of ranges) r.addEventListener('input', () => onRange(r));
  nameIn.addEventListener('input', () => {
    const clean = nameIn.value.replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, NAME_MAX);
    if (clean !== nameIn.value) { const p = nameIn.selectionStart; nameIn.value = clean; try { nameIn.setSelectionRange(p - 1, p - 1); } catch { /* */ } }
    design.name = clean;
    nameEdited = true;
    syncReadouts();
  });
  nameIn.addEventListener('blur', () => {
    const clean = sanitizeName(nameIn.value);
    design.name = clean || procName(design.seed, design.traits.diet);
    if (!clean) nameEdited = false;
    nameIn.value = design.name;
    syncReadouts();
  });
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameIn.blur(); } });

  function release() {
    const w = currentWorld();
    if (!w) return null;
    const p = (getDropPoint && getDropPoint()) || { x: w.width / 2, y: w.height / 2 };
    const name = sanitizeName(design.name) || procName(design.seed, design.traits.diet);
    const creatures = introduceGenome(w, buildGenome(design), p.x, p.y, { count, name });
    const species = w.species.get(creatures[0].speciesId);
    const entry = { traits: { ...design.traits }, preset: design.preset, seed: design.seed, name };
    saved = [entry, ...saved.filter((d) => !sameDesign(d, entry))].slice(0, MAX_SAVED);
    storeSaved(saved);
    renderSaved();
    hide();
    if (onRelease) onRelease(creatures, species);
    // Next design starts from the same body with a fresh brain + name, so releasing twice
    // founds two distinct species rather than identical twins.
    setDesign({ ...design, seed: (Math.random() * 2 ** 31) | 0, name: '' });
    return { creatures, species };
  }

  root.addEventListener('click', (e) => {
    if (e.target === root) { hide(); return; }
    if (e.target.closest('.ld-lab-close')) { hide(); return; }
    const pre = e.target.closest('[data-preset]');
    if (pre) { design.preset = pre.dataset.preset; syncControls(); return; }
    const cnt = e.target.closest('[data-count]');
    if (cnt) { count = +cnt.dataset.count; syncControls(); return; }
    const sv = e.target.closest('[data-saved]');
    if (sv) { const d = saved[+sv.dataset.saved]; if (d) { setDesign(d); nameEdited = true; } return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'randomize') setDesign(randomDesign(mathRng));
    else if (act === 'rename') { design.seed = (Math.random() * 2 ** 31) | 0; design.name = procName(design.seed, design.traits.diet); nameEdited = false; syncControls(); }
    else if (act === 'release') release();
  });
  // Arrow keys move between radio options in the preset / count groups.
  root.addEventListener('keydown', (e) => {
    const opt = e.target.closest?.('[role="radio"]');
    if (!opt || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const opts = [...opt.parentElement.querySelectorAll('[role="radio"]')];
    const i = opts.indexOf(opt) + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1);
    const nx = opts[(i + opts.length) % opts.length];
    e.preventDefault(); nx.focus(); nx.click();
  });

  // Swallow keys while open so the sim's shortcuts don't fire; Esc closes.
  window.addEventListener('keydown', (e) => {
    if (!visible) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // let Ctrl+S / Ctrl+O reach the app
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); hide(); return; }
    if (e.key === 'Tab') {
      const f = [...root.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')].filter((n) => n.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (!root.contains(document.activeElement) || (e.shiftKey ? i <= 0 : i === f.length - 1)) {
        e.preventDefault(); e.stopImmediatePropagation();
        f[e.shiftKey ? f.length - 1 : 0].focus();
      }
      return;
    }
    if (e.target === nameIn) { e.stopImmediatePropagation(); return; }
    if ((e.key === 'l' || e.key === 'L')) return; // let the host toggle
    if (e.key.length === 1 || e.key === ' ') {
      e.stopImmediatePropagation();
      // Don't let Space activate whatever button happens to be focused (e.g. Release).
      if (e.key === ' ' && !e.target.matches?.('input, textarea, select')) e.preventDefault();
    }
  }, true);

  // Layout convention (style.css header): on compact screens yield to other panels.
  const COMPACT = matchMedia('(max-width: 1199px)');
  window.addEventListener('ld:panel-open', (e) => {
    if (e.detail !== 'lab' && e.detail !== 'inspector' && visible && COMPACT.matches) hide();
  });

  // ---------- public
  function show() {
    if (!visible) lastFocus = document.activeElement;
    visible = true;
    root.inert = false;
    root.classList.add('ld-lab-open');
    window.dispatchEvent(new CustomEvent('ld:panel-open', { detail: 'lab' }));
    world = currentWorld();
    saved = loadSaved();
    renderSaved();
    syncControls();
    resize();
    lastFrame = performance.now();
    if (!raf) raf = requestAnimationFrame(frame);
    (nameIn || modal).focus?.({ preventScroll: true });
  }
  function hide() {
    if (!visible) return;
    visible = false;
    root.classList.remove('ld-lab-open');
    root.inert = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
  }
  let lastMeta = null;
  function update(w) {
    if (w) world = w;
    // Re-evaluate the budget when the metabolism knob changes while open.
    if (visible && world && world.params && world.params.metabolism !== lastMeta) { lastMeta = world.params.metabolism; syncReadouts(); }
  }

  syncControls();
  renderSaved();

  return {
    show, hide, update,
    toggle() { if (visible) hide(); else show(); },
    get visible() { return visible; },
    get design() { return JSON.parse(JSON.stringify(design)); },
    setDesign(d) { setDesign(d); },
    release,
    destroy() { hide(); ro?.disconnect(); root.remove(); },
  };
}
