// Species list panel body.

import { el, iconEl, setText, setClass, setStyle, fmtNum } from './dom.js';

const MAX_ALIVE = 40;
const MAX_EXTINCT = 24;

export function createSpeciesList({ onSelect }) {
  const list = el('ol', { class: 'species-list', role: 'list' });
  const empty = el('div', { class: 'empty small' }, el('p', { class: 'dim' }, 'No species yet.'));
  const body = el('div', { class: 'species-body' },
    el('div', { class: 'species-cols mono' },
      el('span', {}, 'Species'), el('span', {}, 'Now'), el('span', {}, 'Peak')),
    list, empty);
  const rows = new Map(); // id -> { li, ... }
  let orderKey = '';
  let showExtinct = false;
  let highlight = null;

  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li) onSelect(Number(li.dataset.id));
  });

  function row(sp) {
    let r = rows.get(sp.id);
    if (r) return r;
    const sw = el('span', { class: 'swatch' });
    const name = el('span', { class: 'sp-name' });
    const diet = el('span', { class: 'sp-diet' });
    const count = el('span', { class: 'sp-count mono' });
    const peak = el('span', { class: 'sp-peak mono' });
    const li = el('li', { class: 'sp-row', 'data-id': sp.id, tabindex: 0, role: 'button' },
      el('span', { class: 'sp-main' }, sw, name, diet), count, peak);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') onSelect(sp.id); });
    r = { li, sw, name, diet, count, peak, dietKind: null };
    rows.set(sp.id, r);
    return r;
  }

  function render(world) {
    const map = world && world.species;
    const all = map ? [...map.values()] : [];
    const alive = all.filter((s) => s.extinctTick == null).sort((a, b) => b.count - a.count || a.id - b.id).slice(0, MAX_ALIVE);
    let shown = alive;
    if (showExtinct) {
      const dead = all.filter((s) => s.extinctTick != null).sort((a, b) => b.extinctTick - a.extinctTick).slice(0, MAX_EXTINCT);
      shown = alive.concat(dead);
    }
    const key = shown.map((s) => s.id).join(',');
    for (const sp of shown) {
      const r = row(sp);
      const extinct = sp.extinctTick != null;
      setStyle(r.sw, '--h', String(sp.hue));
      setText(r.name, extinct ? `† ${sp.name}` : sp.name);
      setText(r.count, extinct ? '—' : fmtNum(sp.count));
      setText(r.peak, fmtNum(sp.peak));
      setClass(r.li, 'extinct', extinct);
      setClass(r.li, 'selected', highlight === sp.id);
      const kind = sp.diet >= 0.5 ? 'predator' : 'grazer';
      if (r.dietKind !== kind) {
        r.dietKind = kind;
        r.diet.replaceChildren(iconEl(kind));
        r.diet.className = `sp-diet ${kind}`;
        r.diet.title = kind === 'predator' ? 'Predator' : 'Grazer';
      }
    }
    if (key !== orderKey) {
      orderKey = key;
      list.replaceChildren(...shown.map((s) => rows.get(s.id).li));
      // forget rows no longer shown so the map can't grow unbounded
      const keep = new Set(shown.map((s) => s.id));
      for (const id of rows.keys()) if (!keep.has(id)) rows.delete(id);
    }
    setClass(empty, 'show', shown.length === 0);
    return alive.length;
  }

  return {
    body,
    render,
    reset() { rows.clear(); orderKey = ''; list.replaceChildren(); },
    setShowExtinct(v) { showExtinct = v; },
    get showExtinct() { return showExtinct; },
    setHighlight(id) { highlight = id; },
  };
}
