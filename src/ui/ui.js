// Lumen Deep — HUD / panels / inspector / event feed.
//
// const ui = createUI({
//   world,                              // initial world (replace later with ui.setWorld)
//   onStart(),                          // "Dive in" clicked (a user gesture: start audio here)
//   onTogglePause(), onSpeed(n),        // n in {0.5, 1, 2, 4, 8}
//   onReset(seed),                      // seed: uint32 (text seeds are hashed)
//   onToggleAudio(),
//   onToolChange(tool),                 // 'inspect' | 'feed'
//   onSelectSpecies(id),
//   onFollow(creatureId | null),
//   onTogglePanel(name),                // name: 'tree' | 'controls' | 'chronicle' | 'guide' | 'challenges' | 'cinema' (top-bar
//                                       //   buttons; main binds T/E/J/G/A/C itself). 'tree' falls back to onToggleTree().
//   onSave(), onLoad(),                 // optional: top-bar + "Ocean" popover buttons (main binds Ctrl/Cmd+S / +O)
//   onResume(),                         // optional: "Resume previous dive" on the start overlay (called INSTEAD of
//                                       //   onStart); the button only appears after ui.setResumeInfo({...}).
//   onDeselect(),                       // optional: inspector close button. If absent, the UI dispatches a
//                                       //   synthetic Escape keydown on window (main binds Esc = deselect).
//   showStart: true,                    // optional: false skips the start overlay (onStart not called)
//   onScenario(id),                     // optional: a scenario card on the start overlay was clicked (called INSTEAD
//                                       //   of onStart; a user gesture). Cards only render when this is given.
//   scenario: id,                       // optional: id of a scenario already loaded (?scenario=) -> card marked current
// });
// ui.update(world, { paused, speed, selectedId, following, audioOn, tool, fps,
//                    panels? });        // optional panels: { tree, controls, chronicle, guide, challenges, cinema } booleans -> button highlight
// ui.handleEvents(events, world);
// ui.showInspector(creature | null);    // every frame; null after a live creature + same selectedId => "deceased"
// ui.setWorld(world);
// ui.setResumeInfo({ tick, seed, savedAt } | null);  // show/hide the resume button on the start overlay
// body.ld-cinema-on (set by main) fades the whole HUD out.
// extras: ui.toast(msg, ms), ui.notify(text, {kind, hue}), ui.started, ui.isTyping()

import { el, icon, iconEl, setText, setClass, setAttr, fmtTime, fmtNum, toSeed, randomSeed } from './dom.js';
import { createPopulationChart } from './chart.js';
import { createSpeciesList } from './species.js';
import { createInspector } from './inspector.js';
import { createFeed } from './feed.js';
import { createSeasonDial } from './season.js';
import { SCENARIOS } from '../scenarios/scenarios.js';   // pure data, no sim import

const SPEEDS = [0.5, 1, 2, 4, 8];
const TICK_DT = 1 / 30; // mirrors sim TICK_DT (UI must not import sim)
const GEN_MILESTONES = [10, 25, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000];
const NARROW = '(max-width: 699px)';
const COMPACT = '(max-width: 1199px)';       // panels are mutually exclusive below this (see style.css header)
const PANEL_EVENT = 'ld:panel-open';

const HZ = { stats: 8, species: 4, chart: 4, inspector: 10, milestones: 2 };

export function createUI(opts = {}) {
  const call = (name, ...a) => { const f = opts[name]; return typeof f === 'function' ? f(...a) : undefined; };
  const store = {
    get(k, d) { try { const v = localStorage.getItem('lumen.ui.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('lumen.ui.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
  };
  const mq = window.matchMedia ? window.matchMedia(NARROW) : { matches: false, addEventListener() {} };
  const mqCompact = window.matchMedia ? window.matchMedia(COMPACT) : { matches: false };
  const announce = (name) => window.dispatchEvent(new CustomEvent(PANEL_EVENT, { detail: name }));

  let world = opts.world || null;
  let state = { paused: false, speed: 1, selectedId: null, following: null, audioOn: false, tool: 'inspect', fps: 0 };
  let started = opts.showStart === false;
  const last = {};               // last-run timestamps per throttled job
  let prevTool = null;
  let genMilestone = 0;          // index into GEN_MILESTONES of next milestone
  let lastBloomNote = -1e9;
  let lastInspectedId = null;

  // ---------- root ----------
  const root = el('div', { class: 'hud' + (started ? '' : ' is-prestart') });
  document.body.append(root);

  // ---------- top bar ----------
  const statTime = stat('Time', 'T+');
  const statTick = el('span', { class: 'stat-sub mono' });
  statTime.node.append(statTick);
  const statPop = stat('Population');
  const statSp = stat('Species');
  const statFps = stat('FPS');
  statFps.node.classList.add('stat-fps');
  const seasonDial = createSeasonDial({ onTap: (msg) => toast(msg) });

  const pauseBtn = el('button', { class: 'icon-btn primary', 'aria-label': 'Pause (Space)', title: 'Pause / play · Space' });

  const speedSeg = el('div', { class: 'seg seg-speed', role: 'group', 'aria-label': 'Simulation speed' });
  const speedBtns = SPEEDS.map((s, i) => {
    const b = el('button', { class: 'seg-btn mono', title: `${s}× speed · ${i + 1}`, 'aria-label': `${s}× speed`, 'aria-pressed': 'false' }, `${s}×`);
    b.addEventListener('click', () => call('onSpeed', s));
    speedSeg.append(b);
    return b;
  });
  if (SPEEDS[0] === 0.5) setText(speedBtns[0], '½×');

  const toolSeg = el('div', { class: 'seg seg-tool', role: 'group', 'aria-label': 'Tool' });
  const toolBtns = {
    inspect: el('button', { class: 'seg-btn', title: 'Inspect tool · I', 'aria-label': 'Inspect tool (I)', 'aria-pressed': 'false', html: icon('inspect') + '<span class="seg-label">Inspect</span>' }),
    feed: el('button', { class: 'seg-btn', title: 'Feed tool · F', 'aria-label': 'Feed tool (F)', 'aria-pressed': 'false', html: icon('feed') + '<span class="seg-label">Feed</span>' }),
  };
  for (const [t, b] of Object.entries(toolBtns)) { b.addEventListener('click', () => call('onToolChange', t)); toolSeg.append(b); }

  const PANEL_BTNS = [
    ['tree', 'Tree of Life', 'Tree', 'T', 'tree'],
    ['controls', 'Environment', 'Environment', 'E', 'sliders'],
    ['chronicle', 'Chronicle', 'Chronicle', 'J', 'book'],
    ['guide', 'Field Guide', 'Guide', 'G', 'guide'],
    ['lab', 'Genome Lab — design a creature', 'Lab', 'L', 'flask'],
    ['challenges', 'Challenges', 'Challenges', 'A', 'trophy'],
    ['timeline', 'Timeline — rewind & branch', 'Timeline', 'Y', 'history'],
    ['lens', 'Lenses — recolour by trait', 'Lenses', 'V', 'lens'],
    ['cinema', 'Cinema mode', 'Cinema', 'C', 'film'],
  ];
  const panelBtns = {};
  const panelGroup = el('div', { class: 'panel-btns', role: 'group', 'aria-label': 'Panels' });
  for (const [name, title, short, key, ico] of PANEL_BTNS) {
    const b = el('button', { class: `icon-btn panel-btn panel-btn-${name}`, 'aria-label': `${title} (${key})`, title: `${title} · ${key}`, 'aria-pressed': 'false',
      html: icon(ico) + `<span class="btn-label">${short}</span><span class="btn-short">${name === 'controls' ? 'Env' : name === 'chronicle' ? 'Log' : name === 'challenges' ? 'Goal' : name === 'guide' ? 'Taxa' : name === 'timeline' ? 'Time' : name === 'cinema' ? 'Film' : short}</span>` });
    b.addEventListener('click', () => {
      if (typeof opts.onTogglePanel === 'function') opts.onTogglePanel(name);
      else if (name === 'tree') call('onToggleTree');
    });
    panelBtns[name] = b;
    panelGroup.append(b);
  }

  const audioBtn = el('button', { class: 'icon-btn', 'aria-label': 'Toggle sound (M)', title: 'Sound · M' });

  // reset popover
  const seedInput = el('input', { class: 'input mono', type: 'text', inputmode: 'numeric', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Seed', maxlength: 24 });
  const diceBtn = el('button', { class: 'icon-btn sm', title: 'Random seed', 'aria-label': 'Random seed', html: icon('dice') });
  const doResetBtn = el('button', { class: 'btn btn-primary btn-block' }, 'Reset ocean');
  const resetPop = el('div', { class: 'popover glass', role: 'dialog', 'aria-label': 'Reset world' },
    el('div', { class: 'pop-title' }, 'Ocean'),
    el('p', { class: 'pop-text' }, 'Same seed, same history. Leave a number or any word.'),
    el('label', { class: 'field' }, el('span', { class: 'field-k' }, 'Seed'),
      el('div', { class: 'field-row' }, seedInput, diceBtn)),
    doResetBtn,
    (opts.onSave || opts.onLoad) ? el('div', { class: 'pop-sep' }) : null,
    (opts.onSave || opts.onLoad) ? el('div', { class: 'pop-row' },
      opts.onSave ? el('button', { class: 'btn', onclick: () => { openPop(null, false); call('onSave'); } }, iconEl('save'), 'Save dive') : null,
      opts.onLoad ? el('button', { class: 'btn', onclick: () => { openPop(null, false); call('onLoad'); } }, iconEl('load'), 'Load dive') : null) : null,
    el('button', { class: 'btn btn-block', onclick: () => { openPop(null, false); call('onTogglePanel', 'photo'); } }, iconEl('camera'), 'Photo mode'),
    el('button', { class: 'btn btn-block', onclick: () => { openPop(null, false); call('onTogglePanel', 'record'); } }, 'Record clip (R)'),
    el('button', { class: 'btn btn-block', onclick: () => { openPop(null, false); call('onTogglePanel', 'report'); } }, 'Export report (X)'),
    el('button', { class: 'btn btn-block lens-open', onclick: () => { openPop(null, false); call('onTogglePanel', 'lens'); } }, iconEl('lens'), 'Lenses'),
    opts.onReplayTour ? el('button', { class: 'btn btn-block tour-replay', onclick: () => { openPop(null, false); call('onReplayTour'); } }, 'Replay tour') : null);
  const saveBtn = opts.onSave ? el('button', { class: 'icon-btn io-btn', 'aria-label': 'Save dive (Ctrl+S)', title: 'Save dive · Ctrl/⌘ S', html: icon('save'), onclick: () => call('onSave') }) : null;
  const loadBtn = opts.onLoad ? el('button', { class: 'icon-btn io-btn', 'aria-label': 'Load dive (Ctrl+O)', title: 'Load dive · Ctrl/⌘ O', html: icon('load'), onclick: () => call('onLoad') }) : null;
  const resetBtn = el('button', { class: 'icon-btn', 'aria-label': 'Reset world', title: 'Reset / save / load…', html: icon('reset') });
  const resetWrap = el('div', { class: 'pop-anchor' }, resetBtn, resetPop);

  // help popover
  const keys = [
    ['Space', 'Pause / play'], ['1 – 5', 'Speed ½× to 8×'], ['I', 'Inspect tool'], ['F', 'Feed tool'],
    ['M', 'Mute / unmute'], ['T', 'Tree of life'], ['E', 'Environment'], ['J', 'Chronicle'], ['G', 'Field guide'], ['L', 'Genome Lab'], ['A', 'Challenges'], ['Y', 'Timeline (rewind)'],
    ['V', 'Lenses (⇧V cycles)'], ['C', 'Cinema mode'], ['K', 'Photo mode'], ['N', 'Mini-map'], ['R', 'Record clip'], ['X', 'Export report'], ['Ctrl S', 'Save dive'], ['Ctrl O', 'Load dive'], ['Esc', 'Close panel / deselect'], ['H', 'Hide interface'], ['?', 'This help'],
  ];
  const helpPop = el('div', { class: 'popover glass popover-help', role: 'dialog', 'aria-label': 'Keyboard shortcuts' },
    el('div', { class: 'pop-title' }, 'Shortcuts'),
    el('dl', { class: 'keys' }, keys.flatMap(([k, d]) => [el('dt', {}, ...k.split(' ').map((p) => p === '–' ? ' – ' : el('kbd', {}, p))), el('dd', {}, d)])),
    el('div', { class: 'pop-sep' }),
    el('p', { class: 'pop-text' }, 'Drag to pan, scroll or pinch to zoom, click a creature to inspect it.'),
    opts.onReplayTour ? el('button', { class: 'btn btn-block', onclick: () => { openPop(null, false); call('onReplayTour'); } }, 'Replay tour') : null);
  const helpBtn = el('button', { class: 'icon-btn help-btn', 'aria-label': 'Keyboard shortcuts (?)', title: 'Shortcuts · ?' }, '?');
  const helpWrap = el('div', { class: 'pop-anchor' }, helpBtn, helpPop);

  // ---------- phone "More" sheet (< 700px) ----------
  // The phone bar keeps pause / speed / tool / sound; every panel, reset, save and load move
  // into a bottom sheet. Both nodes are display:none at >= 700px (style.css, end of file).
  const toolToggle = el('button', { class: 'icon-btn tool-toggle', 'aria-label': 'Switch to Feed tool (F)', title: 'Inspect / Feed tool' });
  toolToggle.addEventListener('click', () => call('onToolChange', state.tool === 'feed' ? 'inspect' : 'feed'));
  const moreBtn = el('button', { class: 'icon-btn more-btn', 'aria-label': 'More: panels, reset, save, load', title: 'More', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'ld-more-sheet',
    html: `<svg class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg><span class="more-dot" aria-hidden="true"></span>` });
  const moreItems = {};
  const moreGrid = el('div', { class: 'more-grid', role: 'group', 'aria-label': 'Panels' });
  const moreActions = el('div', { class: 'more-actions', role: 'group', 'aria-label': 'Dive' });
  const moreItem = (key, label, ico, fn, ariaLabel, into = moreGrid) => {
    const b = el('button', { class: 'more-item', 'data-name': key, 'aria-label': ariaLabel || label, html: icon(ico) + `<span class="more-label">${label}</span>` });
    b.addEventListener('click', () => { setMoreOpen(false, false); fn(); });
    moreItems[key] = b;
    into.append(b);
    return b;
  };
  const MORE_LABELS = { tree: 'Tree', controls: 'Environment', chronicle: 'Chronicle', guide: 'Field guide', lab: 'Genome lab', challenges: 'Challenges', timeline: 'Timeline', lens: 'Lenses', cinema: 'Cinema' };
  for (const [name, title, , , ico] of PANEL_BTNS) {
    const b = moreItem(name, MORE_LABELS[name] || title, ico, () => {
      if (typeof opts.onTogglePanel === 'function') opts.onTogglePanel(name);
      else if (name === 'tree') call('onToggleTree');
    }, title);
    setAttr(b, 'aria-pressed', 'false');
  }
  moreItem('photo', 'Photo', 'camera', () => call('onTogglePanel', 'photo'), 'Photo mode', moreActions);
  moreItem('reset', 'Reset', 'reset', () => openPop(resetWrap, true), 'Reset world (choose a seed)', moreActions);
  if (opts.onSave) moreItem('save', 'Save', 'save', () => call('onSave'), 'Save dive', moreActions);
  if (opts.onLoad) moreItem('load', 'Load', 'load', () => call('onLoad'), 'Load dive', moreActions);
  const moreClose = el('button', { class: 'more-close', 'aria-label': 'Close', html: icon('close') });
  const moreSheet = el('div', { class: 'more-sheet', id: 'ld-more-sheet', role: 'dialog', 'aria-label': 'More', 'aria-hidden': 'true' },
    el('div', { class: 'more-head' }, el('h2', { class: 'more-title' }, 'More'), moreClose), moreGrid, moreActions);
  const moreScrim = el('div', { class: 'more-scrim', 'aria-hidden': 'true' });
  const moreRoot = el('div', { class: 'more-root' }, moreScrim, moreSheet);
  document.body.append(moreRoot);
  const moreOpen = () => moreRoot.classList.contains('open');
  function setMoreOpen(open, restoreFocus = true) {
    if (open === moreOpen()) return;
    setClass(moreRoot, 'open', open);
    setAttr(moreSheet, 'aria-hidden', String(!open));
    setAttr(moreBtn, 'aria-expanded', String(open));
    if (open) {
      openPop(null, false);
      announce('more');
      requestAnimationFrame(() => { const f = moreGrid.querySelector('.more-item'); if (f) f.focus({ preventScroll: true }); });
    } else if (restoreFocus && moreSheet.contains(document.activeElement)) moreBtn.focus({ preventScroll: true });
    else if (moreSheet.contains(document.activeElement)) document.activeElement.blur();
  }
  moreBtn.addEventListener('click', () => setMoreOpen(!moreOpen()));
  moreClose.addEventListener('click', () => setMoreOpen(false));
  moreScrim.addEventListener('click', () => setMoreOpen(false, false));
  window.addEventListener(PANEL_EVENT, (e) => { if (e.detail !== 'more') setMoreOpen(false, false); });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && moreOpen()) { e.preventDefault(); e.stopImmediatePropagation(); setMoreOpen(false); }
  }, true);
  moreSheet.addEventListener('keydown', (e) => {   // keep Tab inside the open sheet
    if (e.key !== 'Tab') return;
    const f = [...moreSheet.querySelectorAll('button')];
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  });
  if (mq.addEventListener) mq.addEventListener('change', () => { if (!mq.matches) setMoreOpen(false, false); });

  const topbar = el('header', { class: 'topbar glass' },
    el('div', { class: 'brand' }, el('span', { class: 'brand-mark', 'aria-hidden': 'true' }), el('span', { class: 'brand-name' }, 'Lumen Deep')),
    el('div', { class: 'stats' }, statTime.node, statPop.node, statSp.node, seasonDial.node, statFps.node),
    el('div', { class: 'controls' },
      pauseBtn, speedSeg, el('span', { class: 'divider' }), toolSeg, toolToggle, el('span', { class: 'divider' }), panelGroup, el('span', { class: 'divider' }), audioBtn, saveBtn, loadBtn, resetWrap, helpWrap, moreBtn));
  root.append(topbar);

  // --ld-top: every panel (ours and the injected modules') sits just under the top bar,
  // whose height changes with wrapping (1, 2 or 3 rows).
  const syncTop = () => {
    const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gap')) || 12;
    const bottom = topbar.offsetTop + topbar.offsetHeight;   // offset* ignores the pre-start transform
    if (bottom > 0) document.documentElement.style.setProperty('--ld-top', `${Math.round(bottom + gap)}px`);
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(syncTop).observe(topbar);
  window.addEventListener('resize', syncTop);
  syncTop();

  pauseBtn.addEventListener('click', () => call('onTogglePause'));
  audioBtn.addEventListener('click', () => call('onToggleAudio'));

  // ---------- panels ----------
  const chartCanvas = el('canvas', { class: 'chart' });
  const chart = createPopulationChart(chartCanvas);
  const chartPopVal = el('span', { class: 'mono' });
  const chartFoodVal = el('span', { class: 'mono' });
  // Header: the Population | Traits toggle stands in for the visible title (h2 stays for a11y).
  const chartPanel = panel('chart', 'Population', 'chart',
    el('div', { class: 'panel-extra chart-extra' },
      chart.modeSeg,
      el('div', { class: 'legend' },
        el('span', { class: 'lg lg-pop', title: 'creatures' }, el('i'), chartPopVal),
        el('span', { class: 'lg lg-food', title: 'food (dashed line)' }, el('i'), chartFoodVal)),
      chart.splitHead));
  chartPanel.body.append(chart.node);

  const species = createSpeciesList({ onSelect: (id) => call('onSelectSpecies', id) });
  const extinctBtn = el('button', { class: 'chip', 'aria-pressed': 'false', title: 'Show extinct species' }, '† extinct');
  const speciesCount = el('span', { class: 'panel-count mono' });
  const speciesPanel = panel('species', 'Species', 'species', el('div', { class: 'panel-extra' }, speciesCount, extinctBtn));
  speciesPanel.body.append(species.body);
  extinctBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    species.setShowExtinct(!species.showExtinct);
    store.set('extinct', species.showExtinct);
    syncExtinctBtn();
    species.render(world);
  });
  species.setShowExtinct(store.get('extinct', false));
  const syncExtinctBtn = () => { setClass(extinctBtn, 'active', species.showExtinct); setAttr(extinctBtn, 'aria-pressed', String(species.showExtinct)); };
  syncExtinctBtn();

  const inspector = createInspector({
    onFollow: (id) => call('onFollow', id),
    onClose: () => deselect(),
    onSelectSpecies: (id) => call('onSelectSpecies', id),
  });
  const inspPanel = panel('inspector', 'Inspector', 'eye');
  inspPanel.body.append(inspector.body, inspector.empty);
  inspPanel.node.classList.add('is-empty');

  // mobile bottom-sheet tabs
  const tabs = {
    chart: tabBtn('chart', 'Population', 'chart'),
    species: tabBtn('species', 'Species', 'species'),
    inspector: tabBtn('inspector', 'Inspect', 'eye'),
  };
  const grabber = el('button', { class: 'sheet-grab', 'aria-label': 'Expand or collapse panel', 'aria-expanded': 'false' }, el('span'));
  const sheetTabs = el('nav', { class: 'sheet-tabs' }, Object.values(tabs));
  // All panels live in the right column so the left edge stays free for main's Environment panel.
  const colR = el('div', { class: 'col col-right' }, chartPanel.node, speciesPanel.node, inspPanel.node);
  const dock = el('div', { class: 'dock', 'data-tab': store.get('tab', 'chart') }, grabber, sheetTabs, el('div', { class: 'sheet-body' }, colR));
  root.append(dock);
  grabber.addEventListener('click', () => setSheetOpen(!dock.classList.contains('sheet-open')));

  function tabBtn(key, label, ico) {
    const b = el('button', { class: 'tab', 'data-key': key, 'aria-label': label, html: icon(ico) + `<span>${label}</span>` });
    b.addEventListener('click', () => {
      const open = dock.classList.contains('sheet-open');
      if (open && dock.dataset.tab === key) setSheetOpen(false);
      else { setTab(key); setSheetOpen(true); }
    });
    return b;
  }
  function setTab(key) {
    dock.dataset.tab = key;
    store.set('tab', key);
    for (const [k, b] of Object.entries(tabs)) setClass(b, 'active', k === key);
    if (key === 'chart') requestAnimationFrame(() => chart.draw(world, true));
    if (key === 'species') species.render(world);
  }
  function setSheetOpen(open) {
    const was = dock.classList.contains('sheet-open');
    setClass(dock, 'sheet-open', open);
    setAttr(grabber, 'aria-expanded', String(open));
    if (open && !was && mq.matches) announce('dock');
    if (open && dock.dataset.tab === 'chart') requestAnimationFrame(() => chart.draw(world, true));
  }
  setTab(dock.dataset.tab);
  // One panel at a time on phones: another panel opening folds the bottom sheet away.
  window.addEventListener(PANEL_EVENT, (e) => {
    if (e.detail !== 'dock' && e.detail !== 'inspector' && mq.matches && dock.classList.contains('sheet-open')) setSheetOpen(false);
  });

  function panel(key, title, ico, extra) {
    const collapsed = store.get('collapsed.' + key, false);
    const body = el('div', { class: 'panel-body' });
    const chevron = el('button', { class: 'icon-btn sm panel-chev', 'aria-label': `Collapse ${title}`, 'aria-expanded': String(!collapsed), html: icon('chevron') });
    const head = el('div', { class: 'panel-head' },
      el('span', { class: 'panel-ico', html: icon(ico) }),
      el('h2', { class: 'panel-title' }, title),
      extra || null, chevron);
    const node = el('section', { class: `panel glass panel-${key}` + (collapsed ? ' collapsed' : ''), 'aria-label': title }, head, body);
    head.addEventListener('click', (e) => {
      if (e.target.closest('.chip')) return;
      const c = !node.classList.contains('collapsed');
      setClass(node, 'collapsed', c);
      chevron.setAttribute('aria-expanded', String(!c));
      store.set('collapsed.' + key, c);
      if (!c && key === 'chart') requestAnimationFrame(() => chart.draw(world, true));
    });
    return { node, body, head };
  }

  // ---------- feed, toast ----------
  const feed = createFeed();
  root.append(feed.node);
  // Toasts live on <body> (z 1100) so they can sit above modals; the .hud is its own stacking context.
  const toastNode = el('div', { class: 'toast glass', role: 'status', 'aria-live': 'polite' });
  document.body.append(toastNode);
  let toastTimer = 0;
  function toast(msg, ms = 2600) {
    toastNode.replaceChildren(el('span', { text: msg }));
    toastNode.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastNode.classList.remove('show'), ms);
  }
  const feedPill = el('div', { class: 'mode-pill' }, iconEl('feed'), el('span', { text: 'Feed mode' }), el('kbd', {}, 'I'), el('span', { class: 'dim', text: 'to exit' }));
  root.append(feedPill);

  // ---------- start overlay ----------
  let overlay = null;
  let resumeBtn = null;
  if (!started) {
    resumeBtn = el('button', { class: 'btn btn-ghost btn-resume hidden' }, iconEl('load'), el('span', { class: 'resume-text' }, 'Resume previous dive'));
    resumeBtn.addEventListener('click', () => start(true));
    const dive = el('button', { class: 'btn btn-primary btn-dive' }, el('span', {}, 'Dive in'));
    overlay = el('div', { class: 'start', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lumen-start-title' },
      el('div', { class: 'start-card' },
        el('h1', { id: 'lumen-start-title' }, 'Lumen Deep'),
        el('p', { class: 'tagline' }, 'Four thousand metres down, glowing creatures graze, hunt and divide. Every birth copies a genome with small mistakes, and over time new species form and others die out. You watch, feed and keep the log.'),
        el('div', { class: 'start-actions' }, dive, resumeBtn),
        typeof opts.onScenario === 'function' ? scenarioPicker() : null,
        el('p', { class: 'start-hint' }, 'Drag to pan, scroll or pinch to zoom. Sound is on.')));
    root.append(overlay);
    dive.addEventListener('click', start);
    // loose focus trap: Tab cycles between the overlay's buttons
    overlay.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const f = [...overlay.querySelectorAll('button')].filter((b) => !b.classList.contains('hidden'));
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      const n = f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length];
      e.preventDefault(); n.focus();
    });
    requestAnimationFrame(() => dive.focus({ preventScroll: true }));
  }
  // Curated starting worlds: a grid of cards (a horizontal scroll row on phones) under "Dive in".
  function scenarioPicker() {
    const list = el('ul', { class: 'scn-list', role: 'list' });
    for (const sc of SCENARIOS) {
      const current = opts.scenario === sc.id;
      const b = el('button', {
        class: 'scn-card' + (current ? ' is-current' : ''), type: 'button', style: `--scn-hue:${sc.hue}`,
        'data-scenario': sc.id, title: `${sc.title}, seed ${sc.seed}`,
        'aria-label': `${sc.title}: ${sc.blurb}${current ? ' (loaded)' : ''}`,
        html: `<svg class="scn-ico" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${sc.icon}</svg>`
          + '<span class="scn-text"><span class="scn-title"></span><span class="scn-blurb"></span></span>',
      });
      b.querySelector('.scn-title').textContent = sc.title;
      b.querySelector('.scn-blurb').textContent = sc.blurb;
      b.addEventListener('click', () => start(false, sc.id));
      list.append(el('li', {}, b));
    }
    // Arrow keys move between cards (Tab still cycles through every overlay button).
    list.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      const cards = [...list.querySelectorAll('.scn-card')];
      const i = cards.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      cards[(i + d + cards.length) % cards.length].focus();
    });
    return el('section', { class: 'scn', 'aria-labelledby': 'lumen-scn-title' },
      el('h2', { class: 'scn-head', id: 'lumen-scn-title' }, 'Or start from a prepared sea'),
      list);
  }
  function start(resume = false, scenarioId = null) {
    if (started) return;
    started = true;
    root.classList.remove('is-prestart');
    if (overlay) {
      overlay.classList.add('leaving');
      setTimeout(() => overlay && overlay.remove(), 900);
    }
    if (scenarioId && typeof opts.onScenario === 'function') opts.onScenario(scenarioId);
    else if (resume === true && typeof opts.onResume === 'function') opts.onResume();
    else call('onStart');
    requestAnimationFrame(() => { chart.draw(world, true); species.render(world); });
  }

  // ---------- popovers ----------
  function openPop(wrap, open) {
    const a = document.activeElement;
    if (a && a !== document.body && a.closest && a.closest('.popover') && !(wrap && open && wrap.contains(a))) a.blur();
    for (const w of [resetWrap, helpWrap]) setClass(w, 'open', w === wrap ? open : false);
    if (wrap === resetWrap && open) {
      seedInput.value = world ? String(world.seed) : String(randomSeed());
      setTimeout(() => { seedInput.focus(); seedInput.select(); }, 30);
    }
  }
  const anyPopOpen = () => resetWrap.classList.contains('open') || helpWrap.classList.contains('open');
  resetBtn.addEventListener('click', (e) => { e.stopPropagation(); openPop(resetWrap, !resetWrap.classList.contains('open')); });
  helpBtn.addEventListener('click', (e) => { e.stopPropagation(); openPop(helpWrap, !helpWrap.classList.contains('open')); });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest || !e.target.closest('.pop-anchor')) openPop(null, false);
  });
  diceBtn.addEventListener('click', (e) => { e.preventDefault(); seedInput.value = String(randomSeed()); seedInput.focus(); });
  const doReset = () => { const s = toSeed(seedInput.value || randomSeed()); openPop(null, false); call('onReset', s); };
  doResetBtn.addEventListener('click', doReset);
  seedInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); doReset(); }
    if (e.key === 'Escape') { e.preventDefault(); openPop(null, false); }
  });

  // ---------- keyboard ----------
  const isTyping = () => {
    const a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
  };
  function deselect() {
    if (typeof opts.onDeselect === 'function') opts.onDeselect();
    else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    inspector.clear();
    syncInspectorVisibility('none');
  }
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping()) return;
    if (!started) {
      if (e.key === 'Enter' || e.key === ' ') {
        // a focused overlay button (Dive in / Resume) handles its own activation natively
        const a = document.activeElement;
        if (a && a.tagName === 'BUTTON' && overlay && overlay.contains(a)) return;
        e.preventDefault(); start();
      }
      return;
    }
    const k = e.key;
    if (k === ' ' || k === 'Spacebar') {
      e.preventDefault();
      if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
      call('onTogglePause');
    } else if (k >= '1' && k <= '5') call('onSpeed', SPEEDS[+k - 1]);
    else if (k === 'f' || k === 'F') call('onToolChange', 'feed');
    else if (k === 'i' || k === 'I') call('onToolChange', 'inspect');
    else if (k === 'm' || k === 'M') call('onToggleAudio');
    else if (k === 'h' || k === 'H') root.classList.toggle('hud-hidden');
    else if (k === '?' || (k === '/' && e.shiftKey)) openPop(helpWrap, !helpWrap.classList.contains('open'));
    // T and Escape are bound by main.js (tree / deselect); we only tidy our own popovers on Esc.
    else if (k === 'Escape' && anyPopOpen()) { e.preventDefault(); e.stopImmediatePropagation(); openPop(null, false); }
  });

  // ---------- state sync ----------
  function syncControls() {
    const s = state;
    pauseBtn.innerHTML !== (s.paused ? PLAY : PAUSE) && (pauseBtn.innerHTML = s.paused ? PLAY : PAUSE);
    setAttr(pauseBtn, 'aria-label', s.paused ? 'Play (Space)' : 'Pause (Space)');
    setClass(pauseBtn, 'is-paused', s.paused);
    setClass(root, 'is-paused', s.paused);
    SPEEDS.forEach((v, i) => { setClass(speedBtns[i], 'active', v === s.speed); setAttr(speedBtns[i], 'aria-pressed', String(v === s.speed)); });
    for (const [t, b] of Object.entries(toolBtns)) { setClass(b, 'active', t === s.tool); setAttr(b, 'aria-pressed', String(t === s.tool)); }
    const tt = s.tool === 'feed' ? FEED_ICO : INSPECT_ICO;
    toolToggle.innerHTML !== tt && (toolToggle.innerHTML = tt);
    setClass(toolToggle, 'is-feed', s.tool === 'feed');
    setAttr(toolToggle, 'aria-label', s.tool === 'feed' ? 'Feed tool on. Switch to Inspect tool (I)' : 'Inspect tool on. Switch to Feed tool (F)');
    const aud = s.audioOn ? SOUND_ON : SOUND_OFF;
    audioBtn.innerHTML !== aud && (audioBtn.innerHTML = aud);
    setClass(audioBtn, 'active', !!s.audioOn);
    setAttr(audioBtn, 'aria-pressed', String(!!s.audioOn));
    setClass(document.body, 'tool-feed', s.tool === 'feed');
    setClass(feedPill, 'show', s.tool === 'feed');
    if (prevTool !== null && prevTool !== s.tool && s.tool === 'feed') toast('Feed tool: click the water to drop plankton');
    prevTool = s.tool;
    inspector.setFollowing(s.following ?? null);
  }

  function renderStats() {
    if (!world) return;
    setText(statTime.value, fmtTime(world.tick * TICK_DT));
    setText(statTick, `#${fmtNum(world.tick)}`);
    setText(statPop.value, fmtNum(world.creatures ? world.creatures.length : 0));
    let alive = 0;
    if (world.species) for (const sp of world.species.values()) if (sp.extinctTick == null) alive++;
    setText(statSp.value, String(alive));
    setText(speciesCount, `${alive} alive`);
    seasonDial.update(world);
    setText(statFps.value, state.fps ? String(Math.round(state.fps)) : '—');
    setClass(statFps.node, 'warn', state.fps && state.fps < 40);
    const h = world.history && world.history[world.history.length - 1];
    setText(chartPopVal, fmtNum(world.creatures ? world.creatures.length : h ? h.population : 0));
    setText(chartFoodVal, fmtNum(world.food ? world.food.length : h ? h.food : 0));
  }

  function checkMilestones() {
    if (!world || !world.creatures) return;
    let g = 0;
    for (const c of world.creatures) if (c.generation > g) g = c.generation;
    while (genMilestone < GEN_MILESTONES.length && g >= GEN_MILESTONES[genMilestone]) {
      feed.push({ kind: 'milestone', hue: 48, parts: [`Generation ${GEN_MILESTONES[genMilestone]} reached`] });
      genMilestone++;
    }
  }
  function primeMilestones() {
    let g = 0;
    if (world && world.creatures) for (const c of world.creatures) if (c.generation > g) g = c.generation;
    genMilestone = 0;
    while (genMilestone < GEN_MILESTONES.length && g >= GEN_MILESTONES[genMilestone]) genMilestone++;
  }

  function syncInspectorVisibility(mode) {
    const empty = mode === 'none';
    setClass(inspPanel.node, 'is-empty', empty);
    setClass(inspector.body, 'hidden', empty);
    setClass(inspector.empty, 'hidden', !empty);
    setClass(tabs.inspector, 'has-selection', !empty);
  }

  const due = (job, now) => {
    if (now - (last[job] || 0) < 1000 / HZ[job]) return false;
    last[job] = now;
    return true;
  };

  // ---------- public API ----------
  const ui = {
    get started() { return started; },
    isTyping,
    toast,
    notify(text, { kind = 'info', hue = 190 } = {}) { feed.push({ kind, hue, parts: [String(text)] }); },

    setResumeInfo(info) {
      if (!resumeBtn) return;
      setClass(resumeBtn, 'hidden', !info);
      if (info) {
        let txt = 'Resume previous dive';
        if (info.tick != null) txt += ` at T+${fmtTime(info.tick * TICK_DT)}`;
        if (info.seed != null) txt += ` (seed ${info.seed})`;
        resumeBtn.querySelector('.resume-text').textContent = txt;
        resumeBtn.title = info.savedAt ? `Saved ${new Date(info.savedAt).toLocaleString()}` : '';
      }
    },

    setWorld(w) {
      world = w;
      species.reset();
      chart.invalidate();
      inspector.clear();
      inspector.setSpecies(w && w.species);
      syncInspectorVisibility('none');
      lastInspectedId = null;
      primeMilestones();
      feed.clear();
      if (w && started) feed.push({ kind: 'info', hue: 190, parts: ['New ocean charted, seed ', String(w.seed)] });
      for (const k in last) last[k] = 0;
    },

    update(w, s = {}) {
      if (w && w !== world) { world = w; inspector.setSpecies(w.species); }
      const prev = state;
      state = { ...state, ...s };
      if (prev.paused !== state.paused || prev.speed !== state.speed || prev.tool !== state.tool ||
          prev.audioOn !== state.audioOn || prev.following !== state.following || prevTool === null) syncControls();
      if (state.panels) {
        let anyOn = false;
        for (const k in panelBtns) {
          const on = !!state.panels[k];
          anyOn = anyOn || on;
          setClass(panelBtns[k], 'active', on);
          setAttr(panelBtns[k], 'aria-pressed', String(on));
          setClass(moreItems[k], 'active', on);
          setAttr(moreItems[k], 'aria-pressed', String(on));
        }
        setClass(moreBtn, 'has-active', anyOn);
      }
      if (prev.selectedId !== state.selectedId && state.selectedId == null && inspector.current) {
        inspector.clear();
        syncInspectorVisibility('none');
      }
      const now = performance.now();
      if (due('stats', now)) renderStats();
      if (due('milestones', now)) checkMilestones();
      const narrow = mq.matches;
      const sheetOpen = dock.classList.contains('sheet-open');
      const visible = (key) => !root.classList.contains('hud-hidden') && (narrow
        ? sheetOpen && dock.dataset.tab === key
        : !document.querySelector(`.panel-${key}.collapsed`));
      if (due('chart', now) && visible('chart')) chart.draw(world);
      if (due('species', now) && visible('species')) {
        species.setHighlight(inspector.current ? inspector.current.speciesId : null);
        species.render(world);
      }
      if (due('inspector', now) && inspector.current) inspector.render(world);
    },

    handleEvents(events, w) {
      if (!events || !events.length) return;
      const wd = w || world;
      let blooms = 0, bloomHue = 150;
      for (const ev of events) {
        switch (ev.type) {
          case 'speciation': {
            const sp = wd && wd.species && ev.speciesId != null ? wd.species.get(ev.speciesId) : null;
            const parent = sp && sp.parentId != null && wd.species.get(sp.parentId);
            const name = ev.name || (sp && sp.name) || 'A new species';
            const parentName = ev.parentName || (parent && parent.name);
            const parts = ev.designed
              ? [{ em: name }, ' released from the Genome Lab']
              : ev.immigrant
              ? [{ em: name }, ' drifted in from the abyss']
              : parentName ? [{ em: name }, ' diverged from ', { em: parentName }] : [{ em: name }, ' emerged'];
            if (sp && sp.diet >= 0.6) parts.push(', a predator');
            feed.push({ kind: 'speciation', hue: ev.hue ?? (sp ? sp.hue : 190), parts });
            break;
          }
          case 'extinction': {
            const sp = wd && wd.species && ev.speciesId != null ? wd.species.get(ev.speciesId) : null;
            const name = ev.name || (sp && sp.name) || 'A species';
            const span = sp && sp.extinctTick != null && sp.bornTick != null ? (sp.extinctTick - sp.bornTick) * TICK_DT : 0;
            const lived = span >= 10 ? ` after ${fmtTime(span)}` : '';
            feed.push({ kind: 'extinction', hue: ev.hue ?? (sp ? sp.hue : 0), parts: [{ em: name }, ` went extinct${lived}`] });
            break;
          }
          case 'power': {
            const label = ev.label || ev.name || 'A strange force';
            const n = ev.count ? ` (${ev.count})` : '';
            feed.push({ kind: 'power', hue: ev.hue ?? 0, parts: [String(label), ' unleashed', n] });
            break;
          }
          case 'season': {
            if (!ev.name) break;
            feed.push({ kind: 'season', hue: ev.hue ?? 190, parts: [`The ${ev.name} begins`, SEASON_TAILS[ev.name] || ''] });
            seasonDial.update(wd);
            break;
          }
          case 'bloom': blooms++; if (ev.hue != null) bloomHue = ev.hue; break;
          case 'death':
            if (ev.creatureId != null) inspector.noteDeath(ev.creatureId, ev.cause);
            break;
          default: break; // birth / eat / kill: too frequent for the feed
        }
      }
      const now = performance.now();
      if (blooms && now - lastBloomNote > 25000) {
        lastBloomNote = now;
        feed.push({ kind: 'bloom', hue: bloomHue, parts: ['A plankton bloom drifts in'] });
      }
    },

    showInspector(c) {
      const mode = inspector.set(c || null, state.selectedId);
      syncInspectorVisibility(mode);
      if (mode === 'none') { lastInspectedId = null; return; }
      const id = inspector.id;
      if (id !== lastInspectedId) {
        lastInspectedId = id;
        if (mode === 'live') {
          // new selection: render immediately, reveal panel
          if (inspPanel.node.classList.contains('collapsed')) inspPanel.head.click();
          if (mq.matches) { setTab('inspector'); setSheetOpen(true); }
          else if (mqCompact.matches) announce('inspector');   // reclaim the right-hand slot
          inspector.render(world);
          last.inspector = performance.now();
        }
      }
    },
  };

  if (world) ui.setWorld(world);
  syncControls();
  renderStats();
  return ui;
}

const SEASON_TAILS = {
  Bloom: '. Plankton is thickening',
  Waning: '. Plankton is thinning',
  Scarcity: '. Food will be scarce',
  Return: '. Plankton is returning',
};

const PLAY = icon('play');
const PAUSE = icon('pause');
const INSPECT_ICO = icon('inspect');
const FEED_ICO = icon('feed');
const SOUND_ON = icon('soundOn');
const SOUND_OFF = icon('soundOff');

function stat(label, prefix) {
  const value = el('span', { class: 'stat-value mono' }, '—');
  const node = el('div', { class: 'stat' }, el('span', { class: 'stat-label' }, label), el('span', { class: 'stat-line' }, prefix ? el('span', { class: 'stat-prefix mono' }, prefix) : null, value));
  return { node, value };
}
