// Population chart: stacked areas per species (from world.history) + a food line.
// Traits view: normalized trait means over time (all / predators / grazers) + a faint
// mean-generation line. `computeTraitSeries` is DOM-free so tests can exercise it.

import { el, speciesColor } from './dom.js';
import { TRAITS } from '../sim/genome.js';
import { tideOf } from '../timeline/timeline.js';

export const TRAIT_KEYS = ['speed', 'size', 'sense', 'diet', 'glow', 'fertility'];
const TRAIT_LABEL = { speed: 'speed', size: 'size', sense: 'sense', diet: 'diet', glow: 'glow', fertility: 'fert' };
// Categorical slots 1–6 (dataviz reference palette, dark steps), validated on the panel glass.
export const TRAIT_COLORS = { speed: '#338ced', size: '#e76624', sense: '#00a888', diet: '#d28e05', glow: '#e24d8b', fertility: '#9887ef' };

/** Map a raw trait mean onto 0..1 using its TRAITS bounds (NaN if missing). */
export function normTrait(key, v) {
  if (typeof v !== 'number' || !isFinite(v)) return NaN;
  const [a, b] = TRAITS[key];
  return (v - a) / (b - a);
}

/**
 * History -> per-trait normalized series. Samples without trait data (old saves,
 * empty ocean) yield NaN at that index; drawing breaks the line there.
 * Returns { n, ticks, all, P, G, gen, genMax, genPeak, hasAny }.
 */
export function computeTraitSeries(history) {
  const hist = Array.isArray(history) ? history : [];
  const n = hist.length;
  const mk = () => Object.fromEntries(TRAIT_KEYS.map((k) => [k, new Float64Array(n).fill(NaN)]));
  const all = mk(), P = mk(), G = mk();
  const ticks = new Array(n);
  const gen = new Float64Array(n).fill(NaN);
  const genMax = new Float64Array(n).fill(NaN);
  let genPeak = 0, hasAny = false;
  for (let i = 0; i < n; i++) {
    const s = hist[i] || {};
    ticks[i] = s.tick ?? 0;
    for (const [src, dst] of [[s.traits, all], [s.traitsP, P], [s.traitsG, G]]) {
      if (!src || typeof src !== 'object') continue;
      for (const k of TRAIT_KEYS) {
        const v = normTrait(k, src[k]);
        dst[k][i] = v;
        if (dst === all && !isNaN(v)) hasAny = true;
      }
    }
    if (typeof s.gen === 'number') { gen[i] = s.gen; if (s.gen > genPeak) genPeak = s.gen; }
    if (typeof s.genMax === 'number') genMax[i] = s.genMax;
  }
  return { n, ticks, all, P, G, gen, genMax, genPeak, hasAny };
}

const MONO = '"IBM Plex Sans Condensed", "IBM Plex Sans", system-ui, sans-serif'; // chart ticks: tabular sans, not mono
const lsGet = (k, d) => { try { const v = localStorage.getItem('lumen.chart.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem('lumen.chart.' + k, JSON.stringify(v)); } catch { /* ignore */ } };

export function createPopulationChart(canvas) {
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1;
  let lastKey = '';
  let lastWorld = null;
  let mode = lsGet('mode', 'pop') === 'traits' ? 'traits' : 'pop';
  let split = !!lsGet('split', false);
  const hidden = new Set((lsGet('hidden', []) || []).filter((k) => TRAIT_KEYS.includes(k)));
  let series = null, seriesKey = '';
  let hoverX = null;          // css px within the canvas, or null
  let geom = null;            // last traits-plot geometry for hit-testing

  // ---- controls (header seg + body bar + hover layer)
  const segBtn = (m, label) => el('button', { type: 'button', class: 'seg-btn', 'data-mode': m, 'aria-pressed': 'false' }, label);
  const makeSeg = (extraClass) => {
    const node = el('div', { class: 'seg seg-mini chart-mode ' + extraClass, role: 'group', 'aria-label': 'Chart view' },
      segBtn('pop', 'Population'), segBtn('traits', 'Traits'));
    node.addEventListener('click', (e) => {
      e.stopPropagation();   // header click collapses the panel
      const b = e.target.closest('.seg-btn');
      if (b) setMode(b.dataset.mode);
    });
    return node;
  };
  const modeSeg = makeSeg('chart-mode-head');
  const modeSegBody = makeSeg('chart-mode-body');   // shown in the phone sheet (header is hidden there)
  const legendBtns = {};
  const traitLegend = el('div', { class: 'tr-legend', role: 'group', 'aria-label': 'Traits' },
    TRAIT_KEYS.map((k) => {
      const b = el('button', { type: 'button', class: 'tr-lg', 'data-key': k, title: `Show / hide ${k}`, style: `--c:${TRAIT_COLORS[k]}` }, el('i'), TRAIT_LABEL[k]);
      legendBtns[k] = b;
      return b;
    }));
  traitLegend.addEventListener('click', (e) => {
    const b = e.target.closest('.tr-lg');
    if (!b) return;
    const k = b.dataset.key;
    hidden.has(k) ? hidden.delete(k) : hidden.add(k);
    lsSet('hidden', [...hidden]);
    syncControls(); redraw();
  });
  const makeSplit = (extraClass) => {
    const b = el('button', { type: 'button', class: 'chip tr-split ' + extraClass, 'aria-pressed': 'false', title: 'Split by diet: solid = grazers, dotted = predators' }, 'split by diet');
    b.addEventListener('click', (e) => { e.stopPropagation(); split = !split; lsSet('split', split); syncControls(); redraw(); });
    return b;
  };
  const splitHead = makeSplit('tr-split-head');   // header (desktop, traits view)
  const splitBtn = makeSplit('tr-split-body');    // phone sheet
  const styleKey = el('span', { class: 'tr-key' }, el('i', { class: 'tr-key-g' }), 'grazers', el('i', { class: 'tr-key-p' }), 'predators');
  const bar = el('div', { class: 'chart-bar' }, modeSegBody,
    el('div', { class: 'tr-bar' }, traitLegend, el('div', { class: 'tr-opts' }, styleKey, splitBtn)));
  const tip = el('div', { class: 'chart-tip', role: 'status', 'aria-hidden': 'true' });
  canvas.parentNode?.removeChild(canvas);
  const wrap = el('div', { class: 'chart-wrap' }, canvas, tip);
  const node = el('div', { class: 'chart-root' }, bar, wrap);

  function syncControls() {
    for (const seg of [modeSeg, modeSegBody]) for (const b of seg.children) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    for (const k of TRAIT_KEYS) {
      legendBtns[k].classList.toggle('off', hidden.has(k));
      legendBtns[k].setAttribute('aria-pressed', String(!hidden.has(k)));
    }
    for (const b of [splitHead, splitBtn]) {
      b.classList.toggle('active', split);
      b.setAttribute('aria-pressed', String(split));
    }
    node.classList.toggle('split', split);
    node.dataset.mode = mode;
    const p = node.closest('.panel');
    if (p) p.dataset.chartMode = mode;
  }
  function setMode(m) {
    m = m === 'traits' ? 'traits' : 'pop';
    if (m === mode) return;
    mode = m; lsSet('mode', mode);
    hoverX = null; hideTip();
    syncControls(); redraw();
  }
  function redraw() { lastKey = ''; if (lastWorld) draw(lastWorld, true); }
  syncControls();

  // ---- hover (traits view only; redraw coalesced to one per frame)
  let hoverRaf = 0;
  function onMove(e) {
    if (mode !== 'traits') return;
    const r = canvas.getBoundingClientRect();
    hoverX = e.clientX - r.left;
    if (!hoverRaf) hoverRaf = requestAnimationFrame(() => { hoverRaf = 0; redraw(); });
  }
  function onLeave(e) { if (hoverX == null || (e && e.pointerType && e.pointerType !== 'mouse')) return; hoverX = null; hideTip(); redraw(); }
  function hideTip() { tip.classList.remove('show'); }
  wrap.addEventListener('pointermove', onMove);
  wrap.addEventListener('pointerdown', onMove);
  wrap.addEventListener('pointerleave', onLeave);

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw; canvas.height = ch;
    }
    w = r.width; h = r.height;
    return true;
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { lastKey = ''; if (lastWorld) draw(lastWorld, true); }).observe(canvas);
  }

  function draw(world, force = false) {
    lastWorld = world;
    const hist = (world && world.history) || [];
    const last = hist[hist.length - 1];
    const key = `${mode}:${hist.length}:${last ? last.tick : -1}:${world && world.seed}`;
    if (!force && key === lastKey) return;
    if (!resize()) return;
    lastKey = key;
    const panelNode = node.closest('.panel');
    if (panelNode && panelNode.dataset.chartMode !== mode) panelNode.dataset.chartMode = mode;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (mode === 'traits') { drawTraits(hist, key); return; }

    const padL = 4, padR = 34, padT = 8, padB = 14;
    const pw = w - padL - padR, ph = h - padT - padB;

    // grid
    ctx.strokeStyle = '#1F2C37';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = Math.round(padT + (ph * i) / 3) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    }

    if (hist.length < 2) {
      ctx.fillStyle = '#84929A';
      ctx.font = `11px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText('Sampling the water…', w / 2, padT + ph / 2 + 4);
      return;
    }

    const n = hist.length;
    const xAt = (i) => padL + (pw * i) / (n - 1);

    // collect species ids that appear, oldest (lowest id) at the bottom of the stack
    const idSet = new Set();
    let maxPop = 1, maxFood = 1;
    for (const s of hist) {
      if (s.species) for (const k in s.species) if (s.species[k] > 0) idSet.add(+k);
      let tot = 0;
      if (s.species) for (const k in s.species) tot += s.species[k];
      maxPop = Math.max(maxPop, tot, s.population || 0);
      maxFood = Math.max(maxFood, s.food || 0);
    }
    const ids = [...idSet].sort((a, b) => a - b);
    const yMax = niceCeil(maxPop * 1.08);
    const yAt = (v) => padT + ph - (v / yMax) * ph;

    const base = new Float32Array(n);
    const speciesMap = world.species;
    for (const id of ids) {
      const sp = speciesMap && speciesMap.get ? speciesMap.get(id) : null;
      const hue = sp ? sp.hue : (id * 47) % 360;
      const top = new Float32Array(n);
      let any = false;
      for (let i = 0; i < n; i++) {
        const c = (hist[i].species && hist[i].species[id]) || 0;
        top[i] = base[i] + c;
        if (c) any = true;
      }
      if (!any) continue;
      ctx.beginPath();
      ctx.moveTo(xAt(0), yAt(top[0]));
      for (let i = 1; i < n; i++) ctx.lineTo(xAt(i), yAt(top[i]));
      for (let i = n - 1; i >= 0; i--) ctx.lineTo(xAt(i), yAt(base[i]));
      ctx.closePath();
      ctx.fillStyle = speciesColor(hue, sp && sp.extinctTick != null ? 0.32 : 0.5);
      ctx.fill();
      // bright top edge
      ctx.beginPath();
      ctx.moveTo(xAt(0), yAt(top[0]));
      for (let i = 1; i < n; i++) ctx.lineTo(xAt(i), yAt(top[i]));
      ctx.strokeStyle = speciesColor(hue, 0.85);
      ctx.lineWidth = 1;
      ctx.stroke();
      base.set(top);
    }

    // food line on its own scale
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const y = padT + ph - ((hist[i].food || 0) / (maxFood * 1.08)) * ph;
      i ? ctx.lineTo(xAt(i), y) : ctx.moveTo(xAt(i), y);
    }
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(205, 213, 216, 0.7)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    // direct labels at line ends: total population (top of the stack) and food
    ctx.font = `11px ${MONO}`;
    ctx.textAlign = 'left';
    const lastTop = base[n - 1];
    const yPop = Math.max(padT + 8, yAt(lastTop) + 4);
    let yFood = padT + ph - ((hist[n - 1].food || 0) / (maxFood * 1.08)) * ph + 4;
    if (Math.abs(yFood - yPop) < 11) yFood = yPop + (yFood >= yPop ? 11 : -11);
    ctx.fillStyle = '#CDD5D8';
    ctx.fillText(String(Math.round(lastTop)), w - padR + 4, yPop);
    ctx.fillStyle = '#84929A';
    ctx.fillText('food', w - padR + 4, Math.min(padT + ph + 4, Math.max(padT + 8, yFood)));

    // labels
    ctx.font = `11px ${MONO}`;
    ctx.fillStyle = '#84929A';
    ctx.textAlign = 'left';
    ctx.fillText(String(yMax), padL + 2, padT + 9);
    const spanSec = ((hist[n - 1].tick - hist[0].tick) || 0) / 30;
    ctx.fillText(spanLabel(spanSec), padL + 2, h - 3);
    ctx.textAlign = 'right';
    ctx.fillText('now', w - padR - 2, h - 3);
  }

  function drawTraits(hist, key) {
    const padL = 4, padR = 30, padT = 8, padB = 14;
    const pw = w - padL - padR, ph = h - padT - padB;
    if (seriesKey !== key.slice(key.indexOf(':') + 1)) {
      series = computeTraitSeries(hist);
      seriesKey = key.slice(key.indexOf(':') + 1);
    }
    const S = series;

    // grid: 0, ½, 1 of each trait's range
    ctx.strokeStyle = '#1F2C37';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 2; i++) {
      const y = Math.round(padT + (ph * i) / 2) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    }

    if (S.n < 2 || !S.hasAny) {
      geom = null;
      ctx.fillStyle = '#84929A';
      ctx.font = `11px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(S.n < 2 ? 'Sampling the water…' : 'No trait samples yet', padL + pw / 2, padT + ph / 2 + 4);
      return;
    }

    const n = S.n;
    const xAt = (i) => padL + (pw * i) / (n - 1);
    const yAt = (v) => padT + ph - Math.min(1, Math.max(0, v)) * ph;
    const genTop = niceCeil(Math.max(1, S.genPeak) * 1.05);
    geom = { padL, pw, n };

    const line = (arr, scale) => {
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < n; i++) {
        const v = arr[i];
        if (isNaN(v)) { pen = false; continue; }
        const x = xAt(i), y = scale(v);
        pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        pen = true;
      }
      ctx.stroke();
    };

    // mean generation: faint, own scale (labelled on the right edge)
    ctx.strokeStyle = 'rgba(205, 213, 216, 0.2)';
    ctx.lineWidth = 1;
    line(S.gen, (v) => padT + ph - (v / genTop) * ph);

    ctx.lineJoin = 'round';
    const keys = TRAIT_KEYS.filter((k) => !hidden.has(k));
    for (const k of keys) {
      ctx.strokeStyle = TRAIT_COLORS[k];
      if (split) {
        ctx.lineWidth = 1.5;
        line(S.G[k], yAt);
        ctx.setLineDash([1.5, 2.5]);
        ctx.lineWidth = 1.6;
        line(S.P[k], yAt);
        ctx.setLineDash([]);
      } else {
        ctx.lineWidth = 1.6;
        line(S.all[k], yAt);
      }
    }

    // labels: trait axis on the left (range bounds), generation axis on the right
    ctx.font = `11px ${MONO}`;
    ctx.fillStyle = '#84929A';
    ctx.textAlign = 'left';
    ctx.fillText('max', padL + 2, padT + 9);
    const spanSec = ((S.ticks[n - 1] - S.ticks[0]) || 0) / 30;
    ctx.fillText(spanLabel(spanSec), padL + 2, h - 3);
    ctx.textAlign = 'right';
    ctx.fillText('now', w - padR - 2, h - 3);
    ctx.fillStyle = '#84929A';
    ctx.fillText(String(genTop), w - 3, padT + 9);
    ctx.fillText('gen', w - 3, padT + ph + 1);

    // hover crosshair + dots + tooltip
    if (hoverX == null) { hideTip(); return; }
    const i = Math.max(0, Math.min(n - 1, Math.round(((hoverX - padL) / pw) * (n - 1))));
    const x = Math.round(xAt(i)) + 0.5;
    ctx.strokeStyle = 'rgba(205, 213, 216, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
    for (const k of keys) {
      for (const arr of split ? [S.G[k], S.P[k]] : [S.all[k]]) {
        const v = arr[i];
        if (isNaN(v)) continue;
        ctx.beginPath();
        ctx.arc(x, yAt(v), 2.6, 0, Math.PI * 2);
        ctx.fillStyle = TRAIT_COLORS[k];
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#0D151D';
        ctx.stroke();
      }
    }
    renderTip(hist[i] || {}, keys, x);
  }

  function renderTip(s, keys, x) {
    const fmt = (src, k) => (src && typeof src[k] === 'number' ? src[k].toFixed(2) : '—');
    // split: one entry per trait, "grazers / predators"
    const val = (k) => (split ? `${fmt(s.traitsG, k)}/${fmt(s.traitsP, k)}` : fmt(s.traits, k));
    const row = () => el('div', { class: 'tip-row' },
      keys.map((k) => el('span', { style: `--c:${TRAIT_COLORS[k]}` }, el('i'), `${TRAIT_LABEL[k]} ${val(k)}`)));
    const head = el('div', { class: 'tip-head' },
      el('span', {}, `tide ${tideOf(s.tick || 0)}`),
      typeof s.gen === 'number' ? el('span', {}, `gen ${s.gen.toFixed(1)}${typeof s.genMax === 'number' ? ` · max ${s.genMax}` : ''}`) : null);
    const rows = !s.traits ? [el('div', { class: 'tip-row dim' }, 'no trait data')]
      : split ? [el('div', { class: 'tip-sub' }, 'grazers / predators'), row()] : [row()];
    tip.replaceChildren(head, ...rows);
    tip.classList.add('show');
    const tw = tip.offsetWidth;
    const left = x + 10 + tw > w ? Math.max(0, x - 10 - tw) : x + 10;
    tip.style.transform = `translate(${Math.round(left)}px, 0)`;
  }

  return { draw, invalidate() { lastKey = ''; }, node, modeSeg, splitHead, setMode, get mode() { return mode; } };
}

function niceCeil(v) {
  if (v <= 10) return Math.max(5, Math.ceil(v));
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * mag >= v) return Math.round(m * mag);
  return Math.ceil(v);
}

function spanLabel(sec) {
  if (sec < 90) return `−${Math.round(sec)}s`;
  if (sec < 5400) return `−${Math.round(sec / 60)}m`;
  return `−${(sec / 3600).toFixed(1)}h`;
}
