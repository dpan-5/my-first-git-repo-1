// Lumen Deep — "Environment" panel: live world.params sliders, presets and god powers.
// Self-contained: injects its own <style> (classes prefixed ld-ctl-). Imports only the sim API.
import { DEFAULT_PARAMS, PARAM_RANGES, cull, introduce, spawnFood } from '../sim/world.js';

const SLIDERS = [
  { key: 'plankton', label: 'Plankton abundance', hint: 'How fast food drifts into the water.', fmt: (v) => `${v.toFixed(2)}×`, step: 0.05 },
  { key: 'mutation', label: 'Mutation rate', hint: 'How wildly offspring differ from parents.', fmt: (v) => `${v.toFixed(2)}×`, step: 0.05 },
  { key: 'speciation', label: 'Speciation threshold', hint: 'Lower = species split more readily.', fmt: (v) => v.toFixed(2), step: 0.01 },
  { key: 'metabolism', label: 'Metabolic cost', hint: 'Energy burned just to stay alive and swim.', fmt: (v) => `${v.toFixed(2)}×`, step: 0.05 },
  { key: 'predation', label: 'Predator lethality', hint: 'How often a hunter’s strike lands.', fmt: (v) => `${v.toFixed(2)}×`, step: 0.05 },
];

const PRESETS = [
  { id: 'balanced', name: 'Balanced', params: {} },
  { id: 'eden', name: 'Garden of Eden', params: { plankton: 2.5, metabolism: 0.7, predation: 0.6 } },
  { id: 'arms', name: 'Arms race', params: { predation: 1.6, mutation: 2 } },
  { id: 'cambrian', name: 'Cambrian explosion', params: { mutation: 3, speciation: 0.4 } },
  { id: 'starve', name: 'Starvation', params: { plankton: 0.35 } },
];

const ICE_SECONDS = 60;
const ICE_PARAMS = { metabolism: 1.8, plankton: 0.4 };

const svg = (body) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  bloom: svg('<circle cx="12" cy="12" r="2.2"/><circle cx="5.5" cy="8" r="1.4"/><circle cx="18" cy="7" r="1.2"/><circle cx="7" cy="17.5" r="1.3"/><circle cx="17" cy="16.5" r="1.6"/><path d="M12 4v2M12 18v2M4 12h2M18 12h2" opacity=".55"/>'),
  redtide: svg('<path d="M2 14c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6 0"/><path d="M2 18.5c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6 0" opacity=".6"/><path d="M12 3.5c1.8 2.4 2.8 4 2.8 5.3a2.8 2.8 0 0 1-5.6 0c0-1.3 1-2.9 2.8-5.3z"/>'),
  plague: svg('<path d="M3 12c3-4.5 7-6 11-4.5 2 .8 3.5 2.4 4.5 4.5-1 2.1-2.5 3.7-4.5 4.5C10 18 6 16.5 3 12z"/><path d="M18.5 12l3-3M18.5 12l3 3"/><path d="M8 9.5l4 5M12 9.5l-4 5"/>'),
  grazers: svg('<ellipse cx="11" cy="12" rx="6" ry="3.8"/><path d="M17 12l4-3v6z"/><circle cx="8" cy="11.2" r=".7" fill="currentColor"/><path d="M5 5.5l1 1.5M11 4v2M17 5.5l-1 1.5" opacity=".6"/>'),
  predators: svg('<path d="M2.5 12c3.2-3.8 7.5-5 12-3.5l2.5-2.5v5l4.5 1-4.5 1v5l-2.5-2.5c-4.5 1.5-8.8.3-12-3.5z"/><path d="M5 12h3l1-1 1 1 1-1 1 1" /><circle cx="6.2" cy="10.4" r=".7" fill="currentColor"/>'),
  ice: svg('<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.5 4l2.5 2 2.5-2M9.5 20l2.5-2 2.5 2M4 10.5l3-1-1-3M20 13.5l-3 1 1 3M4 13.5l3 1-1 3M20 10.5l-3-1 1-3"/>'),
  chevron: svg('<path d="M6 9l6 6 6-6"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>'),
};

const CSS = `
.ld-ctl{--ld-ctl-teal:#4ff0d8;--ld-ctl-teal-dim:rgba(79,240,216,.22);--ld-ctl-hair:rgba(110,255,230,.16);--ld-ctl-text:#d6f4f0;--ld-ctl-mute:rgba(190,230,226,.58);--ld-ctl-bg:rgba(6,18,28,.72);--ld-ctl-red:#ff5a7a;--ld-ctl-ice:#9fd8ff;
  position:fixed;left:var(--ld-gap,12px);top:var(--ld-top,80px);width:300px;max-height:calc(100% - var(--ld-top,80px) - var(--ld-gap,12px));z-index:40;display:flex;flex-direction:column;
  color:var(--ld-ctl-text);font:13px/1.35 var(--font,'Space Grotesk',system-ui,-apple-system,'Segoe UI',sans-serif);
  background:var(--ld-panel-bg,linear-gradient(180deg,rgba(14,32,58,.80),rgba(5,13,30,.86)));
  backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));-webkit-backdrop-filter:var(--ld-panel-blur,blur(18px) saturate(150%));
  border:var(--ld-panel-border,1px solid rgba(130,222,255,.13));border-radius:var(--r,14px);
  box-shadow:var(--ld-panel-shadow,0 18px 50px -18px rgba(0,0,0,.75));
  transition:opacity .22s ease,transform .22s ease;user-select:none;-webkit-user-select:none;box-sizing:border-box}
.ld-ctl *,.ld-ctl *::before,.ld-ctl *::after{box-sizing:border-box}
.ld-ctl[hidden]{display:flex!important;opacity:0;transform:translateX(-12px);pointer-events:none;visibility:hidden;transition:opacity .2s,transform .2s,visibility 0s .2s}
.ld-ctl-head{display:flex;align-items:center;gap:6px;min-height:var(--ld-head-h,48px);padding:8px 8px 8px 16px;border-bottom:1px solid rgba(130,222,255,.10);cursor:pointer}
.ld-ctl-dot{width:7px;height:7px;border-radius:50%;background:var(--ld-ctl-teal);box-shadow:0 0 10px var(--ld-ctl-teal),0 0 2px #fff;flex:none}
.ld-ctl-title{font-weight:600;letter-spacing:.16em;text-transform:uppercase;font-size:11.5px;flex:1;margin-left:4px;color:var(--ink-2,#9db8cb)}
.ld-ctl-iconbtn{appearance:none;flex:none;border:1px solid transparent;background:transparent;color:var(--ink-2,#9db8cb);width:var(--ld-close,32px);height:var(--ld-close,32px);padding:0;border-radius:var(--r-sm,9px);display:grid;place-items:center;cursor:pointer;transition:color .15s,background .15s,border-color .15s,transform .25s}
.ld-ctl-iconbtn:hover{color:#def1fb;background:rgba(130,222,255,.10)}
.ld-ctl-iconbtn:focus-visible{outline:2px solid rgba(102,232,255,.7);outline-offset:2px}
.ld-ctl-close{border-color:var(--line-2,rgba(130,222,255,.26));background:rgba(130,222,255,.06);font:18px/1 system-ui,sans-serif}
.ld-ctl-close:hover{border-color:rgba(130,222,255,.45);background:rgba(130,222,255,.14)}
.ld-ctl.ld-ctl-collapsed .ld-ctl-collapse{transform:rotate(-90deg)}
.ld-ctl.ld-ctl-collapsed .ld-ctl-head{border-bottom-color:transparent}
.ld-ctl.ld-ctl-collapsed .ld-ctl-body{display:none}
.ld-ctl-body{overflow-y:auto;overscroll-behavior:contain;padding:4px 14px 14px;scrollbar-width:thin;scrollbar-color:rgba(79,240,216,.25) transparent}
.ld-ctl-body::-webkit-scrollbar{width:6px}.ld-ctl-body::-webkit-scrollbar-thumb{background:rgba(79,240,216,.22);border-radius:3px}
.ld-ctl-sec{font-size:10.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--ld-ctl-mute);margin:12px 0 6px;display:flex;align-items:center;gap:8px}
.ld-ctl-sec::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,var(--ld-ctl-hair),transparent)}
.ld-ctl-preset{display:flex;gap:8px;align-items:center}
.ld-ctl-select{flex:1;appearance:none;-webkit-appearance:none;font:inherit;color:var(--ld-ctl-text);background:rgba(0,0,0,.28) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='14' height='14' fill='none' stroke='%234ff0d8' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E") no-repeat right 10px center;border:1px solid var(--ld-ctl-hair);border-radius:9px;padding:7px 30px 7px 10px;cursor:pointer;outline:none}
.ld-ctl-select:focus-visible{border-color:var(--ld-ctl-teal);box-shadow:0 0 0 3px var(--ld-ctl-teal-dim)}
.ld-ctl-select option{background:#0b1d27;color:var(--ld-ctl-text)}
.ld-ctl-row{padding:6px 0 5px}
.ld-ctl-row+.ld-ctl-row{border-top:1px solid rgba(110,255,230,.06)}
.ld-ctl-lab{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.ld-ctl-name{font-weight:500}
.ld-ctl-val{font:500 11.5px 'JetBrains Mono',ui-monospace,monospace;color:var(--ld-ctl-teal);text-shadow:0 0 8px rgba(79,240,216,.35);min-width:44px;text-align:right}
.ld-ctl-val.ld-ctl-off{color:var(--ld-ctl-mute);text-shadow:none}
.ld-ctl-hint{font-size:11.5px;color:var(--ld-ctl-mute);margin-top:-1px}
.ld-ctl-range{--p:50%;-webkit-appearance:none;appearance:none;width:100%;height:18px;margin:2px 0 0;background:transparent;cursor:pointer;outline:none;touch-action:pan-y}
.ld-ctl-range::-webkit-slider-runnable-track{height:3px;border-radius:2px;background:linear-gradient(90deg,var(--ld-ctl-teal) 0,rgba(79,240,216,.75) var(--p),rgba(150,220,215,.16) var(--p))}
.ld-ctl-range::-moz-range-track{height:3px;border-radius:2px;background:rgba(150,220,215,.16)}
.ld-ctl-range::-moz-range-progress{height:3px;border-radius:2px;background:var(--ld-ctl-teal)}
.ld-ctl-range::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5.5px;border-radius:50%;background:#e9fffb;border:2px solid var(--ld-ctl-teal);box-shadow:0 0 10px rgba(79,240,216,.65);transition:transform .12s}
.ld-ctl-range::-moz-range-thumb{width:11px;height:11px;border-radius:50%;background:#e9fffb;border:2px solid var(--ld-ctl-teal);box-shadow:0 0 10px rgba(79,240,216,.65)}
.ld-ctl-range:hover::-webkit-slider-thumb,.ld-ctl-range:active::-webkit-slider-thumb{transform:scale(1.2)}
.ld-ctl-range:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 4px var(--ld-ctl-teal-dim),0 0 10px rgba(79,240,216,.65)}
.ld-ctl-row.ld-ctl-iced .ld-ctl-val{color:var(--ld-ctl-ice);text-shadow:0 0 8px rgba(159,216,255,.45)}
.ld-ctl-toggle{display:flex;align-items:center;gap:10px;cursor:pointer;padding:8px 0 2px}
.ld-ctl-toggle input{position:absolute;opacity:0;pointer-events:none}
.ld-ctl-switch{flex:none;width:34px;height:19px;border-radius:10px;background:rgba(150,220,215,.16);border:1px solid var(--ld-ctl-hair);position:relative;transition:background .18s}
.ld-ctl-switch::after{content:"";position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:#9fb9b6;transition:transform .2s cubic-bezier(.3,1.4,.5,1),background .18s,box-shadow .18s}
.ld-ctl-toggle input:checked+.ld-ctl-switch{background:rgba(79,240,216,.28)}
.ld-ctl-toggle input:checked+.ld-ctl-switch::after{transform:translateX(15px);background:#e9fffb;box-shadow:0 0 9px var(--ld-ctl-teal)}
.ld-ctl-toggle input:focus-visible+.ld-ctl-switch{box-shadow:0 0 0 3px var(--ld-ctl-teal-dim)}
.ld-ctl-tlab{flex:1;min-width:0}
.ld-ctl-btn{appearance:none;font:inherit;color:var(--ld-ctl-text);background:rgba(0,0,0,.25);border:1px solid var(--ld-ctl-hair);border-radius:9px;padding:7px 11px;cursor:pointer;display:inline-flex;align-items:center;gap:7px;transition:border-color .15s,background .15s,color .15s,transform .08s}
.ld-ctl-btn:hover{border-color:rgba(79,240,216,.45);background:rgba(79,240,216,.07)}
.ld-ctl-btn:active{transform:scale(.97)}
.ld-ctl-btn:focus-visible{outline:none;border-color:var(--ld-ctl-teal);box-shadow:0 0 0 3px var(--ld-ctl-teal-dim)}
.ld-ctl-btn svg{flex:none}
.ld-ctl-restore{width:100%;justify-content:center;margin-top:8px;padding:6px 11px;color:var(--ld-ctl-mute);font-size:12px}
.ld-ctl-restore:hover{color:var(--ld-ctl-text)}
.ld-ctl-powers{display:grid;grid-template-columns:1fr 1fr;gap:7px}
.ld-ctl-power{--c:79,240,216;position:relative;overflow:hidden;justify-content:flex-start;padding:9px 10px;font-size:12.5px;line-height:1.15;text-align:left;min-height:42px}
.ld-ctl-power svg{color:rgb(var(--c));filter:drop-shadow(0 0 4px rgba(var(--c),.6))}
.ld-ctl-power:hover{border-color:rgba(var(--c),.5);background:rgba(var(--c),.08)}
.ld-ctl-power[data-power=redtide],.ld-ctl-power[data-power=plague]{--c:255,96,128}
.ld-ctl-power[data-power=predators]{--c:255,150,90}
.ld-ctl-power[data-power=ice]{--c:159,216,255}
.ld-ctl-power[data-power=bloom]{--c:150,255,140}
.ld-ctl-power::after{content:"";position:absolute;left:var(--rx,50%);top:var(--ry,50%);width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:radial-gradient(circle,rgba(var(--c),.55),rgba(var(--c),0) 70%);opacity:0;transform:scale(0);pointer-events:none}
.ld-ctl-power.ld-ctl-fire::after{animation:ld-ctl-ripple .65s ease-out}
.ld-ctl-power.ld-ctl-fire{animation:ld-ctl-glow .65s ease-out}
@keyframes ld-ctl-ripple{0%{opacity:1;transform:scale(0)}100%{opacity:0;transform:scale(34)}}
@keyframes ld-ctl-glow{0%{box-shadow:0 0 0 0 rgba(var(--c),.6),0 0 24px rgba(var(--c),.55);border-color:rgba(var(--c),.9)}100%{box-shadow:0 0 0 10px rgba(var(--c),0),0 0 0 rgba(var(--c),0)}}
.ld-ctl-power.ld-ctl-active{border-color:rgba(var(--c),.7);background:linear-gradient(90deg,rgba(var(--c),.18) var(--prog,100%),rgba(var(--c),.04) var(--prog,100%));box-shadow:0 0 16px rgba(var(--c),.25) inset}
.ld-ctl-power .ld-ctl-sub{display:block;font:500 10.5px 'JetBrains Mono',ui-monospace,monospace;color:rgba(var(--c),.95);margin-top:2px}
.ld-ctl-status{min-height:17px;margin-top:9px;font-size:11.5px;color:var(--ld-ctl-mute);transition:opacity .4s}
.ld-ctl-status b{color:var(--ld-ctl-text);font-weight:600}
.ld-ctl-status.ld-ctl-fade{opacity:0}
.ld-ctl-grip{display:none}
@media (max-width:699px){
  .ld-ctl{left:0;right:0;top:auto;bottom:0;width:auto;max-height:min(62vh,calc(100% - var(--ld-top,150px)));border-radius:16px 16px 0 0;border-bottom:0;padding-bottom:env(safe-area-inset-bottom)}
  .ld-ctl-select{min-height:40px}
  .ld-ctl-range{height:32px}
  .ld-ctl-restore{min-height:40px}
  .ld-ctl-toggle{min-height:44px}
  .ld-ctl-power{min-height:48px}
  .ld-ctl[hidden]{transform:translateY(24px)}
  .ld-ctl-head{position:relative;padding-top:16px}
  .ld-ctl-grip{display:block;position:absolute;top:6px;left:50%;width:38px;height:4px;margin-left:-19px;border-radius:2px;background:rgba(160,230,224,.28)}
  .ld-ctl-powers{grid-template-columns:1fr 1fr 1fr}
  .ld-ctl-power{font-size:12px;padding:8px}
  .ld-ctl-power svg{width:16px;height:16px}
  .ld-ctl.ld-ctl-collapsed .ld-ctl-collapse{transform:rotate(180deg)}
}
@media (max-width:380px){.ld-ctl-powers{grid-template-columns:1fr 1fr}}
@media (prefers-reduced-motion:reduce){.ld-ctl,.ld-ctl *{animation:none!important;transition:none!important}}
`;

function injectStyles() {
  if (document.getElementById('ld-ctl-styles')) return;
  const s = document.createElement('style');
  s.id = 'ld-ctl-styles';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const POWERS = [
  { id: 'bloom', label: 'Plankton bloom' },
  { id: 'redtide', label: 'Red tide' },
  { id: 'plague', label: 'Predator plague' },
  { id: 'grazers', label: 'Release grazers' },
  { id: 'predators', label: 'Release predators' },
  { id: 'ice', label: 'Ice age' },
];

export function createControls(container, { getWorld, onPower } = {}) {
  injectStyles();
  const root = document.createElement('section');
  root.className = 'ld-ctl';
  root.setAttribute('aria-label', 'Environment controls');
  root.hidden = true;
  root.inert = true;

  root.innerHTML = `
    <header class="ld-ctl-head" title="Collapse / expand">
      <span class="ld-ctl-grip"></span>
      <span class="ld-ctl-dot"></span>
      <span class="ld-ctl-title">Environment</span>
      <button type="button" class="ld-ctl-iconbtn ld-ctl-collapse" aria-label="Collapse panel" aria-expanded="true">${ICONS.chevron}</button>
      <button type="button" class="ld-ctl-iconbtn ld-ctl-close" aria-label="Close environment panel" title="Close (E)">&times;</button>
    </header>
    <div class="ld-ctl-body">
      <div class="ld-ctl-sec">Preset</div>
      <div class="ld-ctl-preset">
        <select class="ld-ctl-select" aria-label="Environment preset">
          ${PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}
          <option value="custom" hidden>Custom</option>
        </select>
      </div>
      <div class="ld-ctl-sec">Conditions</div>
      <div class="ld-ctl-sliders">
        ${SLIDERS.map((s) => {
          const [lo, hi] = PARAM_RANGES[s.key];
          return `<div class="ld-ctl-row" data-key="${s.key}">
            <label class="ld-ctl-lab" for="ld-ctl-${s.key}"><span class="ld-ctl-name">${s.label}</span><span class="ld-ctl-val"></span></label>
            <input id="ld-ctl-${s.key}" class="ld-ctl-range" type="range" min="${lo}" max="${hi}" step="${s.step}">
            <div class="ld-ctl-hint">${s.hint}</div>
          </div>`;
        }).join('')}
        <label class="ld-ctl-toggle ld-ctl-row">
          <input type="checkbox" data-key="immigration">
          <span class="ld-ctl-switch"></span>
          <span class="ld-ctl-tlab"><span class="ld-ctl-name">Immigration from the deep</span>
            <span class="ld-ctl-hint" style="display:block">Newcomers arrive if life dies out.</span></span>
          <span class="ld-ctl-val"></span>
        </label>
        <label class="ld-ctl-toggle ld-ctl-row">
          <input type="checkbox" data-key="seasons">
          <span class="ld-ctl-switch"></span>
          <span class="ld-ctl-tlab"><span class="ld-ctl-name">Seasons</span>
            <span class="ld-ctl-hint" style="display:block">Plankton waxes and wanes over a slow cycle.</span></span>
          <span class="ld-ctl-val"></span>
        </label>
      </div>
      <button type="button" class="ld-ctl-btn ld-ctl-restore">${ICONS.reset}Restore defaults</button>
      <div class="ld-ctl-sec">God powers</div>
      <div class="ld-ctl-powers">
        ${POWERS.map((p) => `<button type="button" class="ld-ctl-btn ld-ctl-power" data-power="${p.id}">${ICONS[p.id]}<span><span class="ld-ctl-plab">${p.label}</span><span class="ld-ctl-sub" hidden></span></span></button>`).join('')}
      </div>
      <div class="ld-ctl-status" aria-live="polite"></div>
    </div>`;
  container.appendChild(root);

  const $ = (sel) => root.querySelector(sel);
  const body = $('.ld-ctl-body');
  const select = $('.ld-ctl-select');
  const status = $('.ld-ctl-status');
  const immig = $('input[data-key=immigration]');
  const immigVal = immig.closest('label').querySelector('.ld-ctl-val');
  const seasonsIn = $('input[data-key=seasons]');
  const seasonsVal = seasonsIn.closest('label').querySelector('.ld-ctl-val');
  const rows = SLIDERS.map((s) => {
    const row = root.querySelector(`.ld-ctl-row[data-key=${s.key}]`);
    return { ...s, row, input: row.querySelector('input'), val: row.querySelector('.ld-ctl-val') };
  });
  const powerBtn = Object.fromEntries(POWERS.map((p) => [p.id, root.querySelector(`[data-power=${p.id}]`)]));

  let boundWorld = null;
  let lastSync = 0;
  let dragging = null;
  let ice = null; // { world, endAt, timer, prev }
  let statusTimer = 0;

  const world = () => (getWorld ? getWorld() : null);

  // ---------------------------------------------------------------- sliders
  function paintRow(r, v) {
    const [lo, hi] = PARAM_RANGES[r.key];
    r.input.style.setProperty('--p', `${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`);
    r.val.textContent = r.fmt(v);
    r.row.classList.toggle('ld-ctl-iced', !!ice && r.key in ICE_PARAMS && v === ICE_PARAMS[r.key]);
  }

  function matchPreset(P) {
    for (const p of PRESETS) {
      const target = { ...DEFAULT_PARAMS, ...p.params };
      if (SLIDERS.every((s) => Math.abs(target[s.key] - P[s.key]) < 1e-6) && P.immigration === target.immigration) return p.id;
    }
    return 'custom';
  }

  function sync(force = false) {
    const w = world();
    if (!w) return;
    const P = w.params;
    for (const r of rows) {
      if (!force && dragging === r.input) continue;
      const v = P[r.key];
      if (String(r.input.valueAsNumber) !== String(v)) r.input.value = v;
      paintRow(r, v);
    }
    immig.checked = !!P.immigration;
    immigVal.textContent = P.immigration ? 'on' : 'off';
    immigVal.classList.toggle('ld-ctl-off', !P.immigration);
    const seasonsOn = P.seasons !== false;   // missing on old saves => on (the sim's default)
    seasonsIn.checked = seasonsOn;
    seasonsVal.textContent = seasonsOn ? 'on' : 'off';
    seasonsVal.classList.toggle('ld-ctl-off', !seasonsOn);
    const m = ice ? 'custom' : matchPreset(P);
    if (select.value !== m) select.value = m;
  }

  for (const r of rows) {
    r.input.addEventListener('input', () => {
      const w = world();
      if (!w) return;
      const [lo, hi] = PARAM_RANGES[r.key];
      const v = Math.min(hi, Math.max(lo, r.input.valueAsNumber));
      w.params[r.key] = Math.round(v * 1000) / 1000;
      paintRow(r, w.params[r.key]);
      if (!ice) select.value = matchPreset(w.params);
    });
    r.input.addEventListener('pointerdown', () => { dragging = r.input; });
  }
  window.addEventListener('pointerup', () => { dragging = null; });

  immig.addEventListener('change', () => {
    const w = world();
    if (!w) return;
    w.params.immigration = immig.checked;
    sync(true);
  });

  seasonsIn.addEventListener('change', () => {
    const w = world();
    if (!w) return;
    w.params.seasons = seasonsIn.checked;
    sync(true);
    flashStatus(seasonsIn.checked ? '<b>Seasons</b> resume their slow turning' : '<b>Seasons</b> paused — plankton holds steady');
  });

  function applyParams(next, label) {
    const w = world();
    if (!w) return;
    endIce(false);
    Object.assign(w.params, next);
    sync(true);
    if (label) flashStatus(label);
  }

  select.addEventListener('change', () => {
    const p = PRESETS.find((x) => x.id === select.value);
    if (!p) return;
    // Presets describe conditions only: the Seasons toggle is left as the user set it.
    const w = world();
    const seasons = w ? w.params.seasons !== false : DEFAULT_PARAMS.seasons !== false;
    applyParams({ ...DEFAULT_PARAMS, ...p.params, seasons }, `Preset: <b>${p.name}</b>`);
    onPower?.('preset', { preset: p.id, name: p.name, count: 0 });
  });

  $('.ld-ctl-restore').addEventListener('click', () => {
    applyParams({ ...DEFAULT_PARAMS, seasons: true }, 'Environment restored to <b>defaults</b>');
    onPower?.('restore', { count: 0 });
  });

  // ---------------------------------------------------------------- collapse
  const collapseBtn = $('.ld-ctl-collapse');
  function setCollapsed(c) {
    root.classList.toggle('ld-ctl-collapsed', c);
    collapseBtn.setAttribute('aria-expanded', String(!c));
    collapseBtn.setAttribute('aria-label', c ? 'Expand panel' : 'Collapse panel');
    try { localStorage.setItem('ld-ctl-collapsed', c ? '1' : '0'); } catch { /* ignore */ }
  }
  $('.ld-ctl-close').addEventListener('click', (e) => { e.stopPropagation(); api.hide(); });
  // Layout convention (see style.css header): announce opening, yield to other panels on compact
  // screens (except 'inspector', which only claims the right-hand slot), mirror as body.ld-ctl-open.
  const COMPACT = matchMedia('(max-width: 1199px)');
  window.addEventListener('ld:panel-open', (e) => {
    if (e.detail !== 'controls' && e.detail !== 'inspector' && !root.hidden && COMPACT.matches) api.hide();
  });
  $('.ld-ctl-head').addEventListener('click', () => setCollapsed(!root.classList.contains('ld-ctl-collapsed')));
  try { if (localStorage.getItem('ld-ctl-collapsed') === '1') setCollapsed(true); } catch { /* ignore */ }

  // Keep keys typed into panel widgets from reaching global shortcuts (Space = pause, digits = speed).
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.target.blur?.(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return; // let Ctrl+S etc. through
    const t = e.target;
    const isRange = t.matches('input[type=range]');
    const navKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];
    if ((isRange && navKeys.includes(e.key)) || (t.matches('select') && navKeys.includes(e.key))) { e.stopPropagation(); return; }
    // Anything else: hand focus back to the page so global shortcuts work and
    // Space/Enter don't re-trigger the last clicked power button.
    if (t.matches('input,select,button')) { t.blur(); }
  });

  // ---------------------------------------------------------------- feedback
  function flashStatus(html) {
    status.innerHTML = html;
    status.classList.remove('ld-ctl-fade');
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => status.classList.add('ld-ctl-fade'), 4000);
  }
  function fire(btn, e) {
    if (e && e.clientX) {
      const r = btn.getBoundingClientRect();
      btn.style.setProperty('--rx', `${e.clientX - r.left}px`);
      btn.style.setProperty('--ry', `${e.clientY - r.top}px`);
    } else {
      btn.style.removeProperty('--rx'); btn.style.removeProperty('--ry');
    }
    btn.classList.remove('ld-ctl-fire');
    void btn.offsetWidth;
    btn.classList.add('ld-ctl-fire');
  }
  for (const btn of Object.values(powerBtn)) btn.addEventListener('animationend', () => btn.classList.remove('ld-ctl-fire'));

  // ---------------------------------------------------------------- god powers
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  const actions = {
    bloom(w) {
      for (let i = 0; i < 6; i++) spawnFood(w, 80 + Math.random() * (w.width - 160), 80 + Math.random() * (w.height - 160), 40);
      return { count: 240, msg: '<b>Plankton bloom</b> — six glowing clouds drift in' };
    },
    redtide(w) {
      const n = cull(w, 0.6, null, null, Infinity, 'red tide');
      return { count: n, msg: `<b>Red tide</b> claimed ${plural(n, 'creature')}` };
    },
    plague(w) {
      let n = 0;
      for (const c of w.creatures) {
        if (c._alive === false || !(c.diet > 0.5)) continue;
        if (Math.random() < 0.7) { c._alive = false; c._cause = 'plague'; n++; }
      }
      return { count: n, msg: n ? `<b>Predator plague</b> struck down ${plural(n, 'hunter')}` : 'No predators left for the plague to find' };
    },
    grazers(w) {
      const n = introduce(w, 6, 0.1).length;
      return { count: n, msg: `Released ${plural(n, 'grazer')} — each a new species` };
    },
    predators(w) {
      const n = introduce(w, 3, 0.9).length;
      return { count: n, msg: `Released ${plural(n, 'predator')} into the dark` };
    },
    ice(w) {
      if (ice) { endIce(true); return { count: 0, msg: 'The ice age ends early — waters warm again', name: 'ice-end' }; }
      startIce(w);
      return { count: 0, msg: `<b>Ice age</b> — food scarce, metabolism soaring for ${ICE_SECONDS}s` };
    },
  };

  for (const p of POWERS) {
    powerBtn[p.id].addEventListener('click', (e) => {
      const w = world();
      if (!w) return;
      const res = actions[p.id](w);
      fire(powerBtn[p.id], e);
      flashStatus(res.msg);
      sync(true);
      onPower?.(res.name || p.id, { count: res.count, label: p.label });
    });
  }

  // ---------------------------------------------------------------- ice age
  function startIce(w) {
    const prev = {};
    for (const k in ICE_PARAMS) prev[k] = w.params[k];
    Object.assign(w.params, ICE_PARAMS);
    ice = { world: w, prev, endAt: performance.now() + ICE_SECONDS * 1000, timer: setInterval(tickIce, 250) };
    powerBtn.ice.classList.add('ld-ctl-active');
    tickIce();
  }
  function tickIce() {
    if (!ice) return;
    if (world() !== ice.world) { endIce(false); return; }
    const left = Math.max(0, ice.endAt - performance.now());
    if (left <= 0) { endIce(true); flashStatus('The ice retreats — <b>waters warm</b> again'); onPower?.('ice-end', { count: 0 }); return; }
    const sub = powerBtn.ice.querySelector('.ld-ctl-sub');
    sub.hidden = false;
    sub.textContent = `${Math.ceil(left / 1000)}s left`;
    powerBtn.ice.title = 'Click to end the ice age early';
    powerBtn.ice.style.setProperty('--prog', `${((left / (ICE_SECONDS * 1000)) * 100).toFixed(1)}%`);
  }
  // restore=true puts back the pre-ice values (only for params the user hasn't since changed).
  function endIce(restore) {
    if (!ice) return;
    clearInterval(ice.timer);
    // On a world swap (rewind/load) the new world may carry the ice params from a
    // snapshot taken mid-ice: thaw it too, or it stays frozen forever.
    const target = restore ? (world() === ice.world ? ice.world : null) : world();
    if (target && target.params) {
      for (const k in ice.prev) if (target.params[k] === ICE_PARAMS[k]) target.params[k] = ice.prev[k];
    }
    ice = null;
    powerBtn.ice.classList.remove('ld-ctl-active');
    powerBtn.ice.style.removeProperty('--prog');
    powerBtn.ice.querySelector('.ld-ctl-sub').hidden = true;
    powerBtn.ice.title = '';
    sync(true);
  }

  // ---------------------------------------------------------------- api
  const api = {
    get visible() { return !root.hidden; },
    show() {
      const was = root.hidden;
      root.hidden = false; root.inert = false; sync(true);
      document.body.classList.add('ld-ctl-open');
      if (was) window.dispatchEvent(new CustomEvent('ld:panel-open', { detail: 'controls' }));
    },
    hide() {
      if (root.contains(document.activeElement)) document.activeElement.blur();
      root.hidden = true; root.inert = true;
      document.body.classList.remove('ld-ctl-open');
    },
    toggle() { if (root.hidden) api.show(); else api.hide(); return !root.hidden; },
    update(w) {
      w = w || world();
      if (w !== boundWorld) {
        boundWorld = w;
        if (ice && ice.world !== w) endIce(false);
        sync(true);
        lastSync = performance.now();
        return;
      }
      if (root.hidden) return;
      const now = performance.now();
      if (now - lastSync < 250) return;
      lastSync = now;
      sync();
    },
    collapse(c = true) { setCollapsed(c); },
    destroy() { endIce(false); document.body.classList.remove('ld-ctl-open'); root.remove(); },
    el: root,
  };
  sync(true);
  boundWorld = world();
  return api;
}
