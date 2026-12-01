// Expedition report: a self-contained HTML document summarising a run.
//   buildReport(world, { chronicle, challenges }) -> string   (pure; Node-compatible)
//   downloadReport(world, opts)                                (browser; saves lumen-deep-report-seed<N>-t<tick>.html)
import { commonName } from '../fieldguide/fieldguide.js';
import { TIDE, tideOf } from '../timeline/timeline.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const UNESC = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" };
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, k) => UNESC[k]);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const fmt = (v) => Math.round(fin(v)).toLocaleString('en-US');
const fx = (v, n = 2) => fin(v).toFixed(n);
const hueOf = (h) => ((Math.round(fin(h, 190)) % 360) + 360) % 360;
const safeCommon = (sp) => { try { return commonName(sp); } catch { return ''; } };

// Keep only bare <i> / </i>; everything else is escaped (input may already contain entities).
export function sanitizeEntry(html) {
  return String(html ?? '').split(/(<\/?i(?:\s[^>]*)?>)/i).map((part, i) => {
    if (i % 2) return /^<\//.test(part) ? '</i>' : '<i>';
    return esc(unesc(part));
  }).join('');
}

const W = 760, H = 220, PL = 40, PR = 130, PT = 10, PB = 26;

function timeAxis(t0, t1, y) {
  const span = Math.max(1, t1 - t0);
  const tides = span / TIDE;
  const stepT = Math.max(1, Math.ceil(tides / 6)) * TIDE;
  let out = '';
  for (let t = Math.ceil(t0 / stepT) * stepT; t <= t1; t += stepT) {
    const x = PL + ((t - t0) / span) * (W - PL - PR);
    out += `<line x1="${fx(x, 1)}" y1="${PT}" x2="${fx(x, 1)}" y2="${y}" class="grid"/><text x="${fx(x, 1)}" y="${y + 16}" class="tick" text-anchor="middle">${t / TIDE}</text>`;
  }
  out += `<text x="${W - PR}" y="${y + 16}" class="tick" text-anchor="start" dx="6">tides</text>`;
  return out;
}

function populationChart(world, hist) {
  if (hist.length < 2) return '<p class="empty">Not enough samples yet for a population chart.</p>';
  const t0 = hist[0].tick, t1 = hist[hist.length - 1].tick, span = Math.max(1, t1 - t0);
  // Top lineages by peak count in history; the rest pooled as "other".
  const peak = new Map();
  for (const s of hist) for (const [id, n] of Object.entries(s.species || {})) peak.set(+id, Math.max(peak.get(+id) || 0, n));
  const top = [...peak.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([id]) => id);
  const series = [...top, 'other'];
  const maxPop = Math.max(1, ...hist.map((s) => fin(s.population)));
  const step = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((v) => v * 4 >= maxPop) || Math.ceil(maxPop / 4);
  const yMax = step * 4;
  const ix = (t) => PL + ((t - t0) / span) * (W - PL - PR);
  const iy = (v) => H - PB - (v / yMax) * (H - PT - PB);
  const base = hist.map(() => 0);
  let bands = '', labels = '';
  const lastY = [];
  for (const id of series) {
    const vals = hist.map((s) => {
      const sp = s.species || {};
      if (id !== 'other') return fin(sp[id]);
      let tot = 0; for (const [k, n] of Object.entries(sp)) if (!top.includes(+k)) tot += fin(n);
      return tot;
    });
    if (!vals.some((v) => v > 0)) continue;
    const upper = vals.map((v, i) => base[i] + v);
    const pts = hist.map((s, i) => `${fx(ix(s.tick), 1)},${fx(iy(upper[i]), 1)}`);
    const back = hist.map((s, i) => `${fx(ix(s.tick), 1)},${fx(iy(base[i]), 1)}`).reverse();
    const sp = world.species.get(id);
    const h = sp ? hueOf(sp.hue) : null;
    const col = h == null ? 'var(--ink-3)' : `hsl(${h} 55% 58%)`;
    bands += `<polygon points="${pts.join(' ')} ${back.join(' ')}" fill="${col}" class="band"><title>${esc(sp ? sp.name : 'Other lineages')}</title></polygon>`;
    const last = vals.length - 1;
    if (vals[last] > 0 && iy(base[last]) - iy(upper[last]) >= 9) {
      lastY.push({ y: (iy(upper[last]) + iy(base[last])) / 2, text: sp ? sp.name : 'other', col, italic: !!sp });
    }
    for (let i = 0; i < base.length; i++) base[i] = upper[i];
  }
  // De-overlap end labels.
  lastY.sort((a, b) => a.y - b.y);
  for (let i = 1; i < lastY.length; i++) if (lastY[i].y - lastY[i - 1].y < 12) lastY[i].y = lastY[i - 1].y + 12;
  for (const l of lastY) labels += `<text x="${W - PR + 6}" y="${fx(l.y + 4, 1)}" class="lbl${l.italic ? ' sp' : ''}" fill="${l.col}">${esc(l.text)}</text>`;
  let yt = '';
  for (let v = 0; v <= yMax; v += yMax / 4) yt += `<line x1="${PL}" x2="${W - PR}" y1="${fx(iy(v), 1)}" y2="${fx(iy(v), 1)}" class="grid"/><text x="${PL - 6}" y="${fx(iy(v) + 4, 1)}" class="tick" text-anchor="end">${Math.round(v)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Population by lineage over time">${yt}${timeAxis(t0, t1, H - PB)}${bands}<line x1="${PL}" x2="${W - PR}" y1="${H - PB}" y2="${H - PB}" class="axis"/>${labels}</svg>`;
}

const TRAITS = ['speed', 'size', 'sense', 'diet', 'glow', 'fertility'];
function traitCharts(hist) {
  const rows = hist.filter((s) => s.traits);
  if (rows.length < 2) return '<p class="empty">No trait samples in this run (older save format or too short).</p>';
  const t0 = rows[0].tick, t1 = rows[rows.length - 1].tick, span = Math.max(1, t1 - t0);
  const w = 240, h = 74, pr = 52, pl = 4, pt = 16, pb = 6;
  return '<div class="traits">' + TRAITS.map((k) => {
    const v = rows.map((s) => fin(s.traits[k], NaN));
    const ok = v.filter(Number.isFinite);
    if (!ok.length) return '';
    let lo = Math.min(...ok), hi = Math.max(...ok);
    if (hi - lo < 1e-6) { lo -= 0.05; hi += 0.05; }
    const x = (t) => pl + ((t - t0) / span) * (w - pl - pr);
    const y = (val) => pt + (1 - (val - lo) / (hi - lo)) * (h - pt - pb);
    const pts = rows.map((s, i) => (Number.isFinite(v[i]) ? `${fx(x(s.tick), 1)},${fx(y(v[i]), 1)}` : null)).filter(Boolean);
    const lastV = ok[ok.length - 1], first = ok[0];
    const lx = x(t1), ly = y(lastV);
    const d = lastV - first;
    return `<figure><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Mean ${k} over time">
<text x="${pl}" y="11" class="tname">${k}</text><text x="${w - pr}" y="11" class="tick" text-anchor="end">${fx(lo)}–${fx(hi)}</text>
<line x1="${pl}" x2="${w - pr}" y1="${h - pb}" y2="${h - pb}" class="axis"/>
<polyline points="${pts.join(' ')}" class="tline"/><circle cx="${fx(lx, 1)}" cy="${fx(ly, 1)}" r="2.5" class="tdot"/>
<text x="${fx(lx + 6, 1)}" y="${fx(ly + 4, 1)}" class="lbl">${fx(lastV)}</text>
<text x="${fx(lx + 6, 1)}" y="${fx(ly + 16, 1)}" class="tick">${d >= 0 ? '+' : '−'}${fx(Math.abs(d))}</text></svg></figure>`;
  }).join('') + '</div>';
}

function speciesTable(world) {
  const all = [...world.species.values()];
  all.sort((a, b) => ((b.extinctTick == null) - (a.extinctTick == null)) || (fin(b.peak) - fin(a.peak)));
  if (!all.length) return '<p class="empty">No species recorded.</p>';
  const rows = all.map((sp) => {
    const alive = sp.extinctTick == null;
    const diet = Math.max(0, Math.min(1, fin(sp.diet ?? sp.founder?.traits?.diet)));
    const parent = sp.parentId != null ? world.species.get(sp.parentId) : null;
    return `<tr class="${alive ? 'alive' : 'gone'}"><td><span class="sw" style="background:hsl(${hueOf(sp.hue)} 55% 58%)"></span></td>
<td><span class="sp">${esc(sp.name)}</span>${sp.designed ? ' <span class="tag">designed</span>' : ''}${parent ? `<div class="sub">from <span class="sp">${esc(parent.name)}</span></div>` : ''}</td>
<td>${esc(safeCommon(sp))}</td><td class="num">${tideOf(fin(sp.bornTick))}</td><td class="num">${alive ? '<span class="live">living</span>' : tideOf(fin(sp.extinctTick))}</td>
<td class="num">${fmt(sp.peak)}</td><td><span class="diet" title="${diet < 0.4 ? 'grazer' : diet > 0.6 ? 'hunter' : 'omnivore'} (${fx(diet)})"><span style="width:${fx(diet * 100, 0)}%"></span></span></td></tr>`;
  });
  return `<table class="species"><thead><tr><th></th><th>Species</th><th>Common name</th><th class="num">Born</th><th class="num">Extinct</th><th class="num">Peak</th><th>Diet <span class="sub">graze–hunt</span></th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function phylogeny(world) {
  const kids = new Map();
  const roots = [];
  for (const sp of world.species.values()) {
    if (sp.parentId != null && world.species.has(sp.parentId)) {
      if (!kids.has(sp.parentId)) kids.set(sp.parentId, []);
      kids.get(sp.parentId).push(sp);
    } else roots.push(sp);
  }
  const seen = new Set();
  const node = (sp) => {
    if (seen.has(sp.id)) return '';
    seen.add(sp.id);
    const ch = (kids.get(sp.id) || []).sort((a, b) => fin(a.bornTick) - fin(b.bornTick));
    const alive = sp.extinctTick == null;
    return `<li class="${alive ? 'alive' : 'gone'}"><span class="sw" style="background:hsl(${hueOf(sp.hue)} 55% 58%)"></span><span class="sp">${esc(sp.name)}</span> <span class="sub">tide ${tideOf(fin(sp.bornTick))}${alive || tideOf(fin(sp.extinctTick)) === tideOf(fin(sp.bornTick)) ? '' : `–${tideOf(fin(sp.extinctTick))}`}</span>${ch.length ? `<ul>${ch.map(node).join('')}</ul>` : ''}</li>`;
  };
  if (!roots.length) return '<p class="empty">No lineages recorded.</p>';
  return `<ul class="tree">${roots.sort((a, b) => fin(a.bornTick) - fin(b.bornTick)).map(node).join('')}</ul>`;
}

function chronicleSection(chronicle) {
  const entries = (chronicle && chronicle.entries) || [];
  if (!entries.length) return '<p class="empty">The chronicle is empty for this run.</p>';
  return '<ol class="chron">' + entries.map((e) => `<li><div class="era">${esc(e.era || `Tide ${tideOf(fin(e.tick))}`)}</div><div>${e.title ? `<h4>${sanitizeEntry(e.title)}</h4>` : ''}<p>${sanitizeEntry(e.text)}</p></div></li>`).join('') + '</ol>';
}

function challengesSection(challenges) {
  let list = [];
  try { list = (challenges && challenges.list && challenges.list()) || []; } catch { list = []; }
  const done = list.filter((c) => c.done);
  if (!done.length) return '<p class="empty">No discoveries or challenges completed yet.</p>';
  return '<ul class="done">' + done.map((c) => `<li><strong>${esc(c.title)}</strong> <span class="sub">${c.category === 'discovery' ? 'Discovery' : 'Challenge'}${c.doneAtTick != null ? `, tide ${tideOf(fin(c.doneAtTick))}` : ''}</span><div class="sub">${esc(c.desc)}</div></li>`).join('') + '</ul>';
}

const CSS = `
:root{--abyss:#060B11;--hull:#0D151D;--hull-2:#131E28;--rule:#1F2C37;--rule-2:#2A3A47;--ink:#CDD5D8;--ink-2:#84929A;--ink-3:#4E5C65;--accent:#E3A857;--alarm:#D4634F;
--font-ui:"IBM Plex Sans Condensed","IBM Plex Sans",system-ui,sans-serif;--font-serif:"Spectral",Georgia,serif;--font-mono:"IBM Plex Mono",ui-monospace,monospace}
*{box-sizing:border-box}
html{background:var(--abyss)}
body{margin:0;background:var(--abyss);color:var(--ink);font:14px/1.5 var(--font-ui);font-variant-numeric:tabular-nums}
main{max-width:860px;margin:0 auto;padding:40px 16px 64px}
h1{font:400 32px/1.15 var(--font-serif);margin:0 0 6px}
h2{font:600 17px/1.3 var(--font-ui);margin:40px 0 12px;padding-top:16px;border-top:1px solid var(--rule)}
h4{font:600 14px/1.3 var(--font-ui);margin:0 0 2px}
.lede{color:var(--ink-2);margin:0 0 24px}
.mono{font-family:var(--font-mono)}
.stats{display:flex;flex-wrap:wrap;gap:12px 32px;margin:0;padding:0}
.stats div{display:flex;flex-direction:column}
.stats dt{color:var(--ink-2);font-size:12.5px;order:2}
.stats dd{margin:0;font-size:22px;order:1}
svg{display:block;width:100%;height:auto;overflow:visible}
svg text{font-family:var(--font-ui)}
.grid{stroke:var(--rule);stroke-width:1}
.axis{stroke:var(--ink-3);stroke-width:1}
.tick{fill:var(--ink-2);font-size:11px}
.lbl{font-size:12px;fill:var(--ink)}
.lbl.sp{font-family:var(--font-serif);font-style:italic}
.band{stroke:var(--abyss);stroke-width:.5}
.traits{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px 24px}
.traits figure{margin:0}
.tname{fill:var(--ink);font-size:12.5px}
.tline{fill:none;stroke:var(--accent);stroke-width:1.5}
.tdot{fill:var(--accent)}
.traits .lbl{fill:var(--accent)}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th{text-align:left;font-weight:500;color:var(--ink-2);border-bottom:1px solid var(--rule-2);padding:6px 8px}
td{padding:6px 8px;border-bottom:1px solid var(--rule);vertical-align:top}
.num{text-align:right}
tr.gone td{color:var(--ink-2)}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
.sp,i{font-family:var(--font-serif);font-style:italic}
.sp{font-size:14px}
.sub{color:var(--ink-2);font-size:11px}
.live{color:var(--accent)}
.tag{font-size:11px;color:var(--ink-2);border:1px solid var(--rule-2);border-radius:2px;padding:0 4px}
.diet{display:inline-block;width:64px;height:6px;background:var(--rule);border-radius:2px;vertical-align:middle;overflow:hidden}
.diet span{display:block;height:100%;background:var(--ink-2)}
.tree,.tree ul{list-style:none;margin:0;padding:0}
.tree ul{padding-left:18px;border-left:1px solid var(--rule);margin-left:4px}
.tree li{padding:2px 0}
.tree li.gone>.sp{color:var(--ink-2)}
.chron{list-style:none;margin:0;padding:0}
.chron li{display:grid;grid-template-columns:72px 1fr;gap:12px;padding:10px 0;border-bottom:1px solid var(--rule)}
.chron .era{color:var(--ink-2);font-size:12.5px;padding-top:1px}
.chron p{margin:0;font:15px/1.55 var(--font-serif)}
.done{list-style:none;margin:0;padding:0}
.done li{padding:8px 0;border-bottom:1px solid var(--rule)}
.empty{color:var(--ink-2)}
footer{margin-top:48px;color:var(--ink-3);font-size:11px}
@media (max-width:560px){.chron li{grid-template-columns:1fr;gap:2px}.species th:nth-child(3),.species td:nth-child(3){display:none}}
@media print{
:root{--abyss:#fff;--hull:#fff;--rule:#ddd;--rule-2:#bbb;--ink:#111;--ink-2:#555;--ink-3:#888;--accent:#8a5a12}
html,body{background:#fff;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{max-width:none;padding:0}
h2{break-after:avoid}
table,.chron li,.done li,figure,svg,.stats{break-inside:avoid}
tr{break-inside:avoid}
.band{stroke:#fff}
@page{margin:16mm}
}`;

export function buildReport(world, { chronicle = null, challenges = null } = {}) {
  const hist = Array.isArray(world.history) ? world.history : [];
  const species = world.species instanceof Map ? world.species : new Map(Object.entries(world.species || {}));
  const w = { ...world, species };
  const totals = world.totals || {};
  const alive = [...species.values()].filter((s) => s.extinctTick == null).length;
  const tick = fin(world.tick);
  const tides = Math.floor(tick / TIDE);
  const seed = esc(world.seed);
  const title = `Lumen Deep — Expedition report · seed ${seed}`;
  const scen = world.scenario ? `<div><dd>${esc(String(world.scenario).replace(/-/g, ' '))}</dd><dt>Scenario</dt></div>` : '';
  const stat = (v, l) => `<div><dd>${v}</dd><dt>${l}</dt></div>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono&family=IBM+Plex+Sans+Condensed:wght@400;500;600&family=Spectral:ital,wght@0,400;1,400;1,600&display=swap">
<style>${CSS}</style></head>
<body><main>
<header><h1>Expedition report</h1>
<p class="lede">Lumen Deep, seed <span class="mono">${seed}</span>, ${tides === 1 ? '1 tide' : `${fmt(tides)} tides`} observed (tick ${fmt(tick)}).</p>
<dl class="stats">${stat(`<span class="mono">${seed}</span>`, 'Seed')}${scen}${stat(fmt(tides), 'Tides')}${stat(fmt(totals.births), 'Births')}${stat(fmt(totals.deaths), 'Deaths')}${stat(fmt(totals.speciesEver ?? species.size), 'Species ever')}${stat(fmt(alive), 'Species alive')}${stat(fmt(world.creatures?.length), 'Creatures now')}</dl>
</header>
<section><h2>Population by lineage</h2>${populationChart(w, hist)}</section>
<section><h2>Mean traits</h2>${traitCharts(hist)}</section>
<section><h2>Species</h2>${speciesTable(w)}</section>
<section><h2>Phylogeny</h2>${phylogeny(w)}</section>
<section><h2>Chronicle</h2>${chronicleSection(chronicle)}</section>
<section><h2>Discoveries and challenges</h2>${challengesSection(challenges)}</section>
<footer>Generated by Lumen Deep at tick ${fmt(tick)}.</footer>
</main></body></html>`;
}

export function reportFilename(world) {
  return `lumen-deep-report-seed${String(world.seed).replace(/[^\w-]/g, '')}-t${fin(world.tick)}.html`;
}

export function downloadReport(world, opts = {}) {
  const html = buildReport(world, opts);
  const name = reportFilename(world);
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
