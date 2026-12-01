// Population chart: stacked areas per species (from world.history) + a food line.

import { speciesColor } from './dom.js';

export function createPopulationChart(canvas) {
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1;
  let lastKey = '';
  let lastWorld = null;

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
    const key = `${hist.length}:${last ? last.tick : -1}:${world && world.seed}`;
    if (!force && key === lastKey) return;
    if (!resize()) return;
    lastKey = key;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padL = 4, padR = 4, padT = 8, padB = 14;
    const pw = w - padL - padR, ph = h - padT - padB;

    // grid
    ctx.strokeStyle = 'rgba(140, 210, 255, 0.07)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = Math.round(padT + (ph * i) / 3) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    }

    if (hist.length < 2) {
      ctx.fillStyle = 'rgba(160, 200, 225, 0.45)';
      ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('sampling the deep…', w / 2, padT + ph / 2 + 4);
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
    ctx.strokeStyle = 'rgba(190, 245, 225, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    // labels
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(170, 205, 228, 0.6)';
    ctx.textAlign = 'left';
    ctx.fillText(String(yMax), padL + 2, padT + 9);
    const spanSec = ((hist[n - 1].tick - hist[0].tick) || 0) / 30;
    ctx.fillText(spanLabel(spanSec), padL + 2, h - 3);
    ctx.textAlign = 'right';
    ctx.fillText('now', w - padR - 2, h - 3);
  }

  return { draw, invalidate() { lastKey = ''; } };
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
