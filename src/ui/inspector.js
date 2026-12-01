// Creature inspector panel body.

import { el, icon, iconEl, setText, setClass, setStyle, setAttr, fmtTime, fmtNum } from './dom.js';
import { drawRadar } from './radar.js';

const TICK_DT = 1 / 30; // mirrors sim TICK_DT (UI must not import sim)
const AXES = ['SPD', 'SNS', 'SIZE', 'DIET', 'GLOW', 'NRG'];

export function createInspector({ onFollow, onClose, onSelectSpecies }) {
  const swatch = el('span', { class: 'swatch swatch-lg' });
  const spName = el('button', { class: 'insp-species', title: 'Highlight this species' });
  const closeBtn = el('button', { class: 'icon-btn ld-close insp-close', 'aria-label': 'Deselect (Esc)', title: 'Deselect (Esc)', html: icon('close') });
  const idLine = el('div', { class: 'insp-sub mono' });
  const status = el('div', { class: 'insp-status' });
  const habitatIco = el('span', { class: 'insp-habitat-ico' });
  const habitatText = el('span');
  const habitat = el('div', { class: 'insp-habitat hidden' }, habitatIco, habitatText);

  const energyFill = el('div', { class: 'bar-fill' });
  const energyVal = el('span', { class: 'mono' });
  const dietMarker = el('div', { class: 'bar-marker' });
  const dietVal = el('span', { class: 'mono' });

  const stat = (label) => {
    const v = el('span', { class: 'kv-v mono' });
    return [el('div', { class: 'kv' }, el('span', { class: 'kv-k' }, label), v), v];
  };
  const [sSpeed, vSpeed] = stat('Speed');
  const [sSense, vSense] = stat('Sense');
  const [sRadius, vRadius] = stat('Radius');
  const [sAge, vAge] = stat('Age');
  const [sKills, vKills] = stat('Kills');
  const [sKids, vKids] = stat('Offspring');

  const radar = el('canvas', { class: 'radar', width: 140, height: 140 });
  const followBtn = el('button', { class: 'btn btn-follow' });
  followBtn.append(iconEl('follow'), el('span', { text: 'Follow' }));
  const followLabel = followBtn.lastChild;

  const body = el('div', { class: 'insp' },
    el('div', { class: 'insp-head' },
      swatch,
      el('div', { class: 'insp-titles' }, spName, idLine),
      closeBtn),
    status,
    habitat,
    el('div', { class: 'meter' },
      el('div', { class: 'meter-row' }, el('span', { class: 'meter-k' }, 'Energy'), energyVal),
      el('div', { class: 'bar bar-energy' }, energyFill)),
    el('div', { class: 'meter' },
      el('div', { class: 'meter-row' },
        el('span', { class: 'meter-k diet-k' }, iconEl('grazer'), 'Grazer'),
        dietVal,
        el('span', { class: 'meter-k diet-k' }, 'Predator', iconEl('predator'))),
      el('div', { class: 'bar bar-diet' }, dietMarker)),
    el('div', { class: 'insp-grid' },
      el('div', { class: 'kv-list' }, sSpeed, sSense, sRadius, sAge, sKills, sKids),
      el('div', { class: 'radar-wrap' }, radar, el('div', { class: 'radar-cap' }, 'population mean'))),
    followBtn,
  );
  const empty = el('div', { class: 'empty' },
    iconEl('inspect'),
    el('p', {}, 'No creature selected. Click one in the water to inspect it.'),
    el('p', { class: 'dim' }, 'Its diet, traits and lineage will show here.'));

  let current = null;      // last creature object shown (kept after death)
  let deadId = null;
  let deathCause = null;
  let following = null;
  let speciesMap = null;
  let refMax = null;       // population maxima for radar normalisation
  let refMean = null;

  closeBtn.addEventListener('click', () => onClose());
  followBtn.addEventListener('click', () => {
    if (!current || deadId === current.id) return;
    onFollow(following === current.id ? null : current.id);
  });
  spName.addEventListener('click', () => { if (current) onSelectSpecies(current.speciesId); });

  function computeRef(world) {
    const cs = (world && world.creatures) || [];
    const max = { speed: 1e-6, sense: 1e-6, radius: 1e-6, maxEnergy: 1e-6 };
    const sum = { speed: 0, sense: 0, radius: 0, diet: 0, glow: 0, maxEnergy: 0 };
    for (const c of cs) {
      for (const k in max) if (c[k] > max[k]) max[k] = c[k];
      for (const k in sum) sum[k] += c[k] || 0;
    }
    refMax = max;
    const n = Math.max(1, cs.length);
    refMean = vec({
      speed: sum.speed / n, sense: sum.sense / n, radius: sum.radius / n,
      diet: sum.diet / n, glow: sum.glow / n, maxEnergy: sum.maxEnergy / n,
    });
  }

  function vec(c) {
    const m = refMax || { speed: 1, sense: 1, radius: 1, maxEnergy: 1 };
    return [c.speed / m.speed, c.sense / m.sense, c.radius / m.radius, c.diet, c.glow, c.maxEnergy / m.maxEnergy];
  }

  function render(world) {
    if (!current) return;
    const c = current;
    const dead = deadId === c.id;
    const sp = speciesMap && speciesMap.get ? speciesMap.get(c.speciesId) : null;
    const hue = c.hue ?? (sp ? sp.hue : 190);

    setStyle(swatch, '--h', String(hue));
    setText(spName, sp ? sp.name : `Species ${c.speciesId}`);
    setText(idLine, `No. ${c.id}, generation ${c.generation}`);
    setClass(body, 'is-dead', dead);
    setText(status, dead ? `Died${deathCause ? `: ${deathCause}` : ''}` : '');
    setClass(status, 'show', dead);

    renderHabitat(world, c, dead);

    const e = c.maxEnergy ? Math.max(0, Math.min(1, c.energy / c.maxEnergy)) : 0;
    setStyle(energyFill, 'width', `${(dead ? 0 : e * 100).toFixed(1)}%`);
    setClass(energyFill, 'low', e < 0.25);
    setText(energyVal, dead ? '0%' : `${Math.round(e * 100)}%`);
    setStyle(dietMarker, 'left', `${(Math.max(0, Math.min(1, c.diet)) * 100).toFixed(1)}%`);
    setText(dietVal, c.diet.toFixed(2));

    setText(vSpeed, fmtNum(c.speed, c.speed < 10 ? 1 : 0));
    setText(vSense, fmtNum(c.sense));
    setText(vRadius, fmtNum(c.radius, 1));
    setText(vAge, fmtTime(c.age * TICK_DT));
    setText(vKills, fmtNum(c.kills || 0));
    setText(vKids, fmtNum(c.children || 0));

    const isFollowing = !dead && following === c.id;
    setClass(followBtn, 'active', isFollowing);
    setText(followLabel, isFollowing ? 'Following' : 'Follow');
    setAttr(followBtn, 'disabled', dead);
    setAttr(followBtn, 'aria-pressed', isFollowing ? 'true' : 'false');

    computeRef(world);
    drawRadar(radar, { values: vec(c), ref: refMean, labels: AXES, hue, dim: dead });
  }

  let habitatKind = '';
  function renderHabitat(world, c, dead) {
    const kind = dead ? '' : habitatOf(world, c);
    setClass(habitat, 'hidden', !kind);
    if (kind === habitatKind) return;
    habitatKind = kind;
    if (!kind) return;
    habitat.dataset.kind = kind;
    habitatIco.replaceChildren(iconEl(kind));
    setText(habitatText, kind === 'vent' ? 'Basking at a vent' : 'Sheltering by a reef');
  }

  return {
    body, empty,
    get current() { return current; },
    get id() { return current ? current.id : null; },
    setSpecies(map) { speciesMap = map; },
    setFollowing(id) { following = id; },
    /** Returns 'live' | 'dead' | 'none'. */
    set(creature, selectedId) {
      if (creature) {
        if (!current || current.id !== creature.id) { deadId = null; deathCause = null; }
        current = creature;
        return 'live';
      }
      if (current && (selectedId === current.id || (selectedId === undefined && deadId === current.id))) {
        deadId = current.id;
        return 'dead';
      }
      if (current && selectedId === undefined && deadId == null) {
        // main didn't tell us the selection: assume the creature died
        deadId = current.id;
        return 'dead';
      }
      current = null; deadId = null; deathCause = null;
      return 'none';
    },
    clear() { current = null; deadId = null; deathCause = null; },
    noteDeath(id, cause) { if (current && current.id === id) { deathCause = cause || null; deadId = id; } },
    render,
  };
}

const VENT_NEAR = 80;   // heat radius around a vent mouth (SPEC: world.vents)
const REEF_PAD = 30;    // "near a rock" = within rock.r + 30 (SPEC: world.rocks)

/** 'vent' | 'reef' | '' — where the creature is loitering (vent wins when both). */
export function habitatOf(world, c) {
  if (!world || !c) return '';
  const vents = world.vents, rocks = world.rocks;
  if (vents) for (const v of vents) {
    const dx = v.x - c.x, dy = v.y - c.y;
    if (dx * dx + dy * dy < VENT_NEAR * VENT_NEAR) return 'vent';
  }
  if (rocks) for (const o of rocks) {
    const dx = o.x - c.x, dy = o.y - c.y, rr = o.r + REEF_PAD;
    if (dx * dx + dy * dy < rr * rr) return 'reef';
  }
  return '';
}
