// Top-bar season indicator: a tiny dial whose hand follows world.season.phase.
// Quarters (clockwise from 12 o'clock): Bloom, Waning, Scarcity, Return.
// Hidden when world.season is missing (old saves before the first step) or disabled.

import { el, setText, setClass, setAttr } from './dom.js';

export const SEASON_COLORS = {
  Bloom: '#7cf0a2',     // green
  Waning: '#45d9c4',    // teal
  Scarcity: '#4f7dff',  // deep blue
  Return: '#7fe9ff',    // aqua
};
const ORDER = ['Bloom', 'Waning', 'Scarcity', 'Return'];
const NS = 'http://www.w3.org/2000/svg';
const R = 8;          // ring radius in a 20×20 viewBox centred on 0,0

function svgEl(tag, attrs) {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}
const pt = (t, r = R) => {
  const a = t * Math.PI * 2 - Math.PI / 2;
  return [(Math.cos(a) * r).toFixed(3), (Math.sin(a) * r).toFixed(3)];
};
function arcPath(t0, t1, r = R) {
  const [x0, y0] = pt(t0, r), [x1, y1] = pt(t1, r);
  return `M${x0} ${y0}A${r} ${r} 0 0 1 ${x1} ${y1}`;
}

export function createSeasonDial({ onTap } = {}) {
  const svg = svgEl('svg', { class: 'season-dial', viewBox: '-10 -10 20 20', width: '20', height: '20', 'aria-hidden': 'true' });
  const arcs = ORDER.map((name, i) => {
    // a hair of gap between quarters
    const p = svgEl('path', { d: arcPath(i / 4 + 0.012, (i + 1) / 4 - 0.012), stroke: SEASON_COLORS[name], class: 'season-arc' });
    svg.append(p);
    return p;
  });
  const progress = svgEl('path', { class: 'season-prog', d: '' });
  const hand = svgEl('line', { class: 'season-hand', x1: '0', y1: '0', x2: '0', y2: String(-R + 1.5) });
  const hub = svgEl('circle', { class: 'season-hub', cx: '0', cy: '0', r: '1.6' });
  const tip = svgEl('circle', { class: 'season-tip', cx: '0', cy: String(-R), r: '2' });
  svg.append(progress, hand, hub, tip);

  const name = el('span', { class: 'stat-value season-name' }, '—');
  const shortName = el('span', { class: 'season-k-name' }, '—');   // phones: the label carries the name
  const node = el('div', { class: 'stat stat-season hidden', role: 'img', 'aria-label': 'Season' },
    el('span', { class: 'stat-label' }, el('span', { class: 'season-k' }, 'Season'), shortName),
    el('span', { class: 'stat-line' }, svg, name));

  // touch has no tooltips: a tap reports the season and plankton level
  node.addEventListener('click', () => { if (onTap && node.title) onTap(`${name.textContent} · ${node.title}`); });

  let lastKey = '';
  function update(world) {
    const s = world && world.season;
    const show = !!(s && s.enabled !== false && typeof s.phase === 'number');
    setClass(node, 'hidden', !show);
    if (!show) { lastKey = ''; return; }
    const phase = ((s.phase % 1) + 1) % 1;
    const idx = Number.isInteger(s.index) ? s.index : Math.min(3, (phase * 4) | 0);
    const season = s.name || ORDER[idx];
    const color = SEASON_COLORS[season] || '#66e8ff';
    const key = `${season}|${phase.toFixed(3)}|${(s.plankton ?? 1).toFixed(2)}`;
    if (key === lastKey) return;
    lastKey = key;
    const deg = (phase * 360).toFixed(1);
    hand.setAttribute('transform', `rotate(${deg})`);
    tip.setAttribute('transform', `rotate(${deg})`);
    // bright arc from the start of the current quarter up to the hand
    const q0 = idx / 4;
    progress.setAttribute('d', phase - q0 > 0.004 ? arcPath(q0, phase) : '');
    node.style.setProperty('--season', color);
    arcs.forEach((a, i) => setClass(a, 'is-current', i === idx));
    setText(name, season);
    setText(shortName, season);
    const tipText = `Plankton ×${(s.plankton ?? 1).toFixed(1)}`;
    if (node.title !== tipText) node.title = tipText;
    setAttr(node, 'aria-label', `Season: ${season} · ${tipText}`);
  }

  return { node, update };
}
