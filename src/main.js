// Lumen Deep — wiring and main loop.
import { createWorld, step, spawnFood, creatureAt, drainEvents, TICK_DT } from './sim/world.js';
import { createRenderer } from './render/renderer.js';
import { createAudio } from './audio/audio.js';
import { createUI } from './ui/ui.js';
import { createTreeView } from './lineage/tree.js';
import { createControls } from './controls/controls.js';
import { createFieldGuide } from './fieldguide/fieldguide.js';
import { createDirector } from './cinema/director.js';
import { createChallenges } from './challenges/challenges.js';
import { createChallengesPanel, createUnlockToaster } from './challenges/panel.js';
import { createTimeline } from './timeline/timeline.js';
import { createTimelinePanel } from './timeline/panel.js';
import { createLab } from './lab/lab.js';
import { createLensPicker } from './lens/lens.js';
import { createPhotoMode } from './photo/photo.js';
import { createMinimap } from './minimap/minimap.js';
import { createRecorder } from './recorder/recorder.js';
import { downloadReport } from './report/report.js';
import { createTour } from './tour/tour.js';
import { createChronicle } from './chronicle/chronicle.js';
import { createChroniclePanel } from './chronicle/panel.js';
import { SCENARIOS, createScenarioWorld } from './scenarios/scenarios.js';
import { saveToFile, loadFromFile, autosave, autosaveSync, loadAutosave, clearAutosave, autosaveInfo } from './persist/persist.js';

const params = new URLSearchParams(location.search);
const initialSeed = params.has('seed') ? (parseInt(params.get('seed'), 10) || 1) : (Math.random() * 1e9) | 0;
// ?scenario=<id> preselects a curated starting world (wins over ?seed=; the scenario fixes its own seed).
const initialScenario = SCENARIOS.find((s) => s.id === params.get('scenario')) || null;
if (params.has('scenario') && !initialScenario) {   // unknown id: drop it so the URL matches the world
  const u = new URL(location.href); u.searchParams.delete('scenario'); history.replaceState(null, '', u);
}

const canvas = document.getElementById('view');
const renderer = createRenderer(canvas);
const audio = createAudio();

const state = {
  world: initialScenario ? createScenarioWorld(initialScenario.id, createWorld) : createWorld({ seed: initialSeed }),
  paused: false,
  speed: 1,
  started: false,
  selectedId: null,
  following: null,
  tool: 'inspect',
  fps: 60,
};

const ui = createUI({
  world: state.world,
  scenario: initialScenario?.id,
  onStart() {
    state.started = true;
    tour.maybeAutoStart();
    audio.start().catch(() => {});
  },
  onTogglePause() { state.paused = !state.paused; },
  onSpeed(n) { state.speed = n; },
  onReset(seed) { reset(seed); },
  onResume() { resume(); },
  onScenario(id) { startScenario(id); },
  onReplayTour() { tour.start(); },
  onDeselect() { select(null); setFollow(null); },
  onSave() { save(); },
  onLoad() { load(); },
  onToggleAudio() {
    if (!audio.started) audio.start().catch(() => {});
    else audio.setEnabled(!audio.enabled);
  },
  onToolChange(tool) { state.tool = tool; canvas.style.cursor = tool === 'feed' ? 'copy' : ''; },
  onSelectSpecies(id) { selectSpecies(id); },
  onFollow(id) { setFollow(id); },
  onToggleTree() { tree.toggle(); },
  onTogglePanel(name) { panels[name]?.toggle(); },
});

if (initialScenario) {   // keep ?seed= in step with the scenario's own seed
  const u = new URL(location.href); u.searchParams.set('seed', state.world.seed); history.replaceState(null, '', u);
}
renderer.onFollowChange?.((id) => { state.following = id; });

const treeHost = document.createElement('div');
treeHost.id = 'tree-host';
document.body.appendChild(treeHost);
const tree = createTreeView(treeHost, {
  onSelectSpecies(id) { tree.hide(); selectSpecies(id); },
  onClose() { tree.hide(); },
});

const ctlHost = document.createElement('div');
ctlHost.id = 'controls-host';
document.body.appendChild(ctlHost);
const controls = createControls(ctlHost, {
  getWorld: () => state.world,
  onPower(name, info) {
    // Presets and slider resets aren't interventions; only god powers break "Hands off".
    if (!['preset', 'restore', 'ice-end'].includes(name)) challenges.notePower(name);
    if (['redtide', 'plague', 'bloom', 'grazers', 'predators', 'ice'].includes(name)) {
      ui.handleEvents?.([{ type: 'power', name, label: info?.label, count: info?.count, x: 0, y: 0, hue: 180 }], state.world);
    }
  },
});

const guide = createFieldGuide(document.body, {
  onSelectSpecies(id) { selectSpecies(id); },
});
const director = createDirector({ renderer, overlayParent: document.body, canvas });
director.onStop(() => { state.following = null; });

const challenges = createChallenges();
const chalPanel = createChallengesPanel(document.body, challenges);
const toaster = createUnlockToaster(document.body, challenges);

const tour = createTour({
  ui, renderer, getWorld: () => state.world,
  onSelect(id) { select(id); setFollow(id); },
});

const timeline = createTimeline({ every: 1800, max: 40 });
const tlPanel = createTimelinePanel(document.body, timeline, {
  onRestore(w) { swapWorld(w, { rewind: true }); notify('Rewound. The run replays exactly until you change something'); },
});

const chronicle = createChronicle();
const chronHost = document.createElement('div');
chronHost.id = 'chronicle-host';
document.body.appendChild(chronHost);
const chronPanel = createChroniclePanel(chronHost, chronicle, { onSelectSpecies(id) { selectSpecies(id); } });
const lab = createLab(document.body, {
  getWorld: () => state.world,
  getDropPoint: () => ({ x: renderer.camera.x, y: renderer.camera.y }),
  onRelease(creatures, species) {
    if (creatures[0]) { select(creatures[0].id); setFollow(creatures[0].id); }
    notify(`Released ${creatures.length} ${species.name}`);
  },
});
const lenses = createLensPicker(document.body, { renderer, getWorld: () => state.world });
const photo = createPhotoMode({
  renderer, canvas,
  getWorld: () => state.world,
  getState: () => state,
  setPaused: (b) => { state.paused = b; },
  notify: (m) => notify(m),
});
const togglePhoto = () => { if (!state.started) return; if (director.enabled) director.toggle(); photo.toggle(); };
const minimap = createMinimap({ renderer, getWorld: () => state.world, getCanvas: () => canvas, getSelectedId: () => state.selectedId });
minimap.hide(); // revealed once the dive starts (desktop/tablet only)
let minimapRevealed = false;
const recorder = createRecorder({ canvas, notify: (m) => notify(m) });
const toggleRecord = () => { if (recorder.supported) recorder.toggle(); else notify('Recording is not supported in this browser'); };
function exportReport() {
  try { const name = downloadReport(state.world, { chronicle, challenges }); notify(`Report saved as ${name}`); }
  catch (err) { notify(`Report failed: ${err.message}`); }
}
const selectedSpeciesId = () => state.world.creatures.find((c) => c.id === state.selectedId)?.speciesId;

const panels = {
  tree, controls, chronicle: chronPanel, challenges: chalPanel, timeline: tlPanel, lab, lens: lenses, photo: { toggle: togglePhoto }, record: { toggle: toggleRecord }, report: { toggle: exportReport },
  cinema: { toggle: () => { if (state.started) director.toggle(); } },
  guide: { toggle: () => guide.toggle(selectedSpeciesId()) },
};

function reset(seed) {
  swapWorld(createWorld({ seed: Number.isFinite(seed) ? seed : (Math.random() * 1e9) | 0 }));
}

function startScenario(id) {
  const sc = SCENARIOS.find((s) => s.id === id);
  if (!sc) return;
  state.started = true;
  audio.start().catch(() => {});
  swapWorld(createScenarioWorld(id, createWorld));
  const url = new URL(location.href);
  url.searchParams.set('scenario', id);
  history.replaceState(null, '', url);
  notify(`Scenario: ${sc.title}`);
  tour.maybeAutoStart();
}

function swapWorld(w, { rewind = false } = {}) {
  state.world = w;
  acc = 0;
  tree.update(w);
  if (!rewind) { challenges.resetRun(); timeline.reset(); }
  else { chronicle.rewind(w); challenges.adopt(w); }
  select(null);
  setFollow(null);
  ui.setWorld(state.world);
  const url = new URL(location.href);
  url.searchParams.set('seed', state.world.seed);
  url.searchParams.delete('scenario');   // startScenario() re-adds it; any other world is not that scenario
  history.replaceState(null, '', url);
}

function select(id) {
  state.selectedId = id;
  audio.select?.(id ? state.world.creatures.find((c) => c.id === id) || null : null, state.world);
  renderer.setSelected(id);
  tree.setSelected(id ? state.world.creatures.find((c) => c.id === id)?.speciesId ?? null : null);
  if (!id) ui.showInspector(null);
}

function setFollow(id) {
  state.following = id;
  renderer.follow(id);
}

function selectSpecies(id) {
  // Pick the most energetic living member and follow it.
  let best = null;
  for (const c of state.world.creatures) if (c.speciesId === id && (!best || c.energy > best.energy)) best = c;
  tree.setSelected(id);
  if (best) { select(best.id); setFollow(best.id); }
}

// ---- pointer: click (not drag) on canvas
// Track whole gestures so pinches, non-left buttons and the click that exits
// cinema mode never count as a tap. Registered at load, so it runs before the
// director's own (later-registered) window capture listener.
const gesture = { active: 0, multi: false, ignore: false };
window.addEventListener('pointerdown', (e) => {
  if (e.target !== canvas) return;
  if (gesture.active === 0) { gesture.multi = false; gesture.ignore = director.enabled || (e.pointerType === 'mouse' && e.button !== 0); }
  gesture.active++;
  if (gesture.active > 1) gesture.multi = true;
}, true);
const endPointer = () => { gesture.active = Math.max(0, gesture.active - 1); };
canvas.addEventListener('pointercancel', endPointer);

canvas.addEventListener('pointerup', (e) => {
  endPointer();
  if (gesture.active > 0 || gesture.multi || gesture.ignore) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (!state.started || renderer.wasDrag()) return;
  const r = canvas.getBoundingClientRect();
  const p = renderer.screenToWorld(e.clientX - r.left, e.clientY - r.top);
  if (state.tool === 'feed') {
    spawnFood(state.world, p.x, p.y, 30);
    renderer.handleEvents([{ type: 'bloom', x: p.x, y: p.y, hue: 170 }]);
    return;
  }
  const c = creatureAt(state.world, p.x, p.y, 24 / renderer.camera.zoom);
  if (c) select(c.id);
  else { select(null); setFollow(null); }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const r = canvas.getBoundingClientRect();
  const p = renderer.screenToWorld(e.clientX - r.left, e.clientY - r.top);
  const c = creatureAt(state.world, p.x, p.y, 18 / renderer.camera.zoom);
  renderer.setHover(c ? c.id : null);
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!state.started) return;
  const k = e.key.toLowerCase();
  if (k === 't') { tree.toggle(); e.preventDefault(); }
  if (k === 'e') { controls.toggle(); e.preventDefault(); }
  if (k === 'c') { if (state.started && !photo.active) director.toggle(); e.preventDefault(); }
  if (k === 'k') { togglePhoto(); e.preventDefault(); }
  if (k === 'x') { exportReport(); e.preventDefault(); }
  if (k === 'r') { toggleRecord(); e.preventDefault(); }
  if (k === 'n') { minimap.toggle(); e.preventDefault(); }
  if (k === 'v') { if (e.shiftKey) lenses.cycle(); else lenses.toggle(); e.preventDefault(); }
  if (k === 'l') { lab.toggle(); e.preventDefault(); }
  if (k === 'y') { tlPanel.toggle(); e.preventDefault(); }
  if (k === 'a') { chalPanel.toggle(); e.preventDefault(); }
  if (k === 'j') { chronPanel.toggle(); e.preventDefault(); }
  if (k === 'g') { guide.toggle(selectedSpeciesId()); e.preventDefault(); }
  if (e.key === 'Escape') {
    if (e.defaultPrevented) return;
    if (tree.visible) tree.hide();
    else if (chronPanel.visible) chronPanel.hide();
    else if (controls.visible) controls.hide();
    else if (lenses.visible) lenses.hide();
    else { select(null); setFollow(null); }
  }
});

// ---- persistence
function notify(label) {
  if (ui.toast) ui.toast(label, 3000);
}
async function save() {
  try { const name = await saveToFile(state.world); notify(name ? `Run saved as ${name}` : 'Run saved'); } catch (err) { notify(`Save failed: ${err.message}`); }
}
async function load() {
  try { const w = await loadFromFile(); if (w) { swapWorld(w); notify(`Run loaded: seed ${w.seed}, tick ${w.tick}`); } }
  catch (err) { notify(err.message); }
}
async function resume() {
  audio.start().catch(() => {}); // still inside the click gesture
  const w = await loadAutosave().catch(() => null);
  if (w) swapWorld(w); else clearAutosave();
  // Only now let timeline/chronicle/challenges observe, so they never see the throwaway world.
  state.started = true;
  tour.maybeAutoStart();
}
let lastAutosaveTick = -1;
function doAutosave() {
  if (!state.started || state.world.tick === lastAutosaveTick) return;
  lastAutosaveTick = state.world.tick;
  autosave(state.world);
}
setInterval(doAutosave, 30000);
// On hide/close the page may die before async gzip finishes, so write synchronously.
function doAutosaveSync() {
  if (!state.started) return;
  lastAutosaveTick = state.world.tick;
  autosaveSync(state.world);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) doAutosaveSync(); });
window.addEventListener('pagehide', doAutosaveSync);
try { ui.setResumeInfo?.(autosaveInfo()); } catch { /* storage unavailable */ }

window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === 's') { e.preventDefault(); save(); }
  if (k === 'o') { e.preventDefault(); load(); }
});

// ---- main loop
let last = performance.now();
let acc = 0;
let fpsAcc = 0, fpsFrames = 0;
// Sim stepping is bounded by a time budget rather than a fixed step count: at high speeds we
// step until the accumulator is drained or SIM_BUDGET_MS of this frame have been spent, so a slow
// device runs the sim slower instead of dropping frames. Ticks themselves stay fixed-size and
// deterministic; only how many run per frame varies. MAX_STEPS_PER_FRAME is a safety cap.
const MAX_STEPS_PER_FRAME = 60;
const SIM_BUDGET_MS = 10;

function frame(now) {
  const frameStart = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 0.5) { state.fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }

  const world = state.world;
  if (!state.paused) {
    // Before "Dive in" the sim idles gently behind the overlay.
    acc += dt * (state.started ? state.speed : 0.5);
    let n = 0;
    while (acc >= TICK_DT && n < MAX_STEPS_PER_FRAME) {
      step(world); acc -= TICK_DT; n++;
      if (performance.now() - frameStart > SIM_BUDGET_MS) break;
    }
    // Can't keep up: keep at most one tick of backlog and drop the rest rather than spiral.
    if (acc > TICK_DT) acc = TICK_DT;
  }

  const events = drainEvents(world);
  chronicle.observe(events, world);
  challenges.observe(events, world);
  if (state.started) timeline.observe(world);
  if (events.length) {
    renderer.handleEvents(events);
    if (state.started) { audio.handleEvents(events, world); ui.handleEvents(events, world); }
  }
  director.observe(events, world, dt);
  audio.setListener?.({ x: renderer.camera.x, y: renderer.camera.y, zoom: renderer.camera.zoom, width: innerWidth, height: innerHeight });
  audio.update(world);

  let selected = null;
  if (state.selectedId) {
    selected = world.creatures.find((c) => c.id === state.selectedId) || null;
    if (!selected && state.following === state.selectedId) setFollow(null);
    ui.showInspector(selected);
  }

  renderer.render(world, dt);
  if (state.started && !minimapRevealed) { minimapRevealed = true; if (innerWidth >= 700) minimap.show(); }
  minimap.update(world, dt);
  ui.update(world, {
    paused: state.paused, speed: state.speed, selectedId: state.selectedId, following: state.following,
    audioOn: audio.started && audio.enabled, cinema: director.enabled,
    panels: { tree: tree.visible, controls: controls.visible, chronicle: chronPanel.visible, guide: guide.visible, cinema: director.enabled, challenges: chalPanel.visible, timeline: tlPanel.visible, lab: lab.visible, lens: lenses.visible },
    tool: state.tool, fps: state.fps,
  });
  if (tree.visible) tree.update(world);
  controls.update(world);
  guide.update(world);
  chronPanel.update(world);
  chalPanel.update(world);
  lab.update(world);
  lenses.update(world);
  tlPanel.update(world);
  if (state.started) toaster.update();
  renderer.noteFrameTime?.(performance.now() - frameStart);   // drives adaptive render quality
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Debug handle for the console / e2e tests.
window.lumen = { state, renderer, audio, ui, tree, controls, guide, chronicle, director, challenges, timeline, tour, lab, lenses, photo, minimap, recorder, chronPanel, chalPanel, tlPanel, step, drainEvents };
