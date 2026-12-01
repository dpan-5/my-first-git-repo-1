# Lumen Deep — module contracts

Plain ES modules, no build step, no dependencies. Served statically (`python3 -m http.server`).
Every module must work when imported by `src/main.js`. Do not import across modules except
where listed. All coordinates are **world units** unless stated otherwise.

```
index.html          page shell (owned by UI agent)
style.css           all styles (owned by UI agent)
src/main.js         wiring + game loop (owner: lead)
src/sim/*.js        simulation (owner: lead) — pure, no DOM, runs in Node too
src/render/*.js     canvas renderer + camera (owner: render agent)
src/audio/*.js      WebAudio generative sound (owner: audio agent)
src/ui/*.js         HUD, panels, charts, inspector (owner: UI agent)
tests/*.test.mjs    node --test (sim tests by lead)
```

## Simulation (`src/sim/world.js`)

```js
import { createWorld, step, spawnFood, creatureAt, drainEvents, TICK_DT } from './sim/world.js';
const world = createWorld({ seed: 12345, width: 3200, height: 2000, creatures: 60 });
step(world);                 // advances exactly one fixed tick (TICK_DT = 1/30 s of sim time)
spawnFood(world, x, y, n);   // scatter n plankton near (x,y)
creatureAt(world, x, y, r);  // nearest alive creature within r, or null
drainEvents(world);          // returns and clears the events array
```

### world
```js
{
  seed, width, height,
  tick,                       // integer, increments per step
  creatures: Creature[],      // alive creatures only
  food: Food[],
  species: Map<number, Species>,
  events: Event[],            // accumulate until drainEvents()
  history: Sample[],          // one sample every 30 ticks, capped at 600 entries
  totals: { births, deaths, speciesEver }
}
```

### Creature
```js
{
  id, x, y, vx, vy,
  angle,          // radians, heading
  radius,         // world units, ~4..14
  energy,         // 0..maxEnergy
  maxEnergy,
  age,            // ticks
  generation,
  parentId,       // or null
  speciesId,
  hue,            // 0..360  body/glow colour
  glow,           // 0..1    brightness of bioluminescence
  diet,           // 0 = pure grazer (eats plankton) .. 1 = pure predator (eats creatures)
  speed, sense,   // traits (max speed units/s, sensing radius units)
  thrust,         // 0..1 last output, useful for animating tails
  pulse,          // 0..1 brightness flash, decays; set to 1 on eat / birth
  kills, children,
  genome          // opaque-ish object; renderer/UI may read genome.traits (same fields as above)
}
```

### Food
```js
{ id, x, y, energy, kind: 'plankton' | 'carcass', hue }
```

### Species
```js
{
  id, name,           // procedural binomial e.g. "Vela lucens"
  hue,                // representative hue
  parentId,           // species it split from, or null
  bornTick, extinctTick,  // extinctTick null while alive
  count, peak,        // current & peak population
  diet                // mean diet of founder
}
```

### Event
```js
{ type: 'birth' | 'death' | 'eat' | 'kill' | 'speciation' | 'extinction' | 'bloom',
  x, y, hue, creatureId?, speciesId?, name?, cause? }
// death.cause: 'starvation' | 'predation' | 'age'
// speciation/extinction have name = species name
// bloom: a plankton bloom spawned at x,y
```

### Sample (history)
```js
{ tick, population, food, grazers, predators, species: { [speciesId]: count } }
// plus (newer saves): traits / traitsP / traitsG = mean genome traits {speed,size,sense,diet,glow,fertility}
// for everyone / predators (diet>0.5) / grazers (null if empty), gen = mean generation, genMax
```

## Renderer (`src/render/renderer.js`)

```js
import { createRenderer } from './render/renderer.js';
const renderer = createRenderer(canvas);   // canvas fills the window; handles DPR + resize itself
renderer.render(world, frameDt);            // draw one frame (frameDt = real seconds since last frame)
renderer.handleEvents(events);              // spawn particle bursts / ripples for events
renderer.camera;                            // { x, y, zoom } world-space centre + zoom
renderer.screenToWorld(sx, sy)  -> { x, y }  // sx,sy = CSS pixels relative to canvas
renderer.worldToScreen(wx, wy)  -> { x, y }
renderer.follow(creatureId | null);         // camera smoothly tracks creature
renderer.setSelected(creatureId | null);    // draw selection ring
renderer.setHover(creatureId | null);
renderer.pan(dxCss, dyCss); renderer.zoomAt(sx, sy, factor);
```
Renderer installs its own pointer handlers for drag-to-pan and wheel/pinch zoom on the canvas.
It must NOT handle click selection (main.js does, using screenToWorld + creatureAt) — but should
distinguish click from drag by exposing `renderer.wasDrag()` → true if last pointerup ended a drag.

## Audio (`src/audio/audio.js`)

```js
import { createAudio } from './audio/audio.js';
const audio = createAudio();
await audio.start();          // must be called from a user gesture; creates AudioContext
audio.setEnabled(bool); audio.enabled;
audio.setVolume(0..1);
audio.handleEvents(events, world);  // react to events (rate-limited!)
audio.update(world);                // ~once per frame; drive ambient layer from population etc.
```
Must be safe to call handleEvents/update before start() (no-op).

## UI (`src/ui/ui.js`)

```js
import { createUI } from './ui/ui.js';
const ui = createUI({
  world,                         // initial world (may be replaced via ui.setWorld)
  onTogglePause(), onSpeed(n),   // n in {0.5,1,2,4,8}
  onReset(seed), onToggleAudio(), onToolChange(tool), // tool: 'inspect' | 'feed'
  onSelectSpecies(id), onFollow(creatureId|null),
});
ui.setWorld(world);
ui.update(world, { paused, speed, selectedId, following, audioOn, tool, fps });  // per frame; throttle DOM work internally
ui.handleEvents(events, world);      // event feed ("Vela lucens went extinct")
ui.showInspector(creature | null);
```
UI owns index.html markup (except `<canvas id="view">`) and style.css. index.html loads
`src/main.js` as `type="module"`.
Keyboard: Space pause, 1–5 speeds, F feed tool, I inspect tool, M mute, Esc deselect — UI binds
these and calls callbacks.

## main.js
Fixed-timestep loop: accumulates real time × speed, calls `step` up to N times per frame,
drains events once per frame, passes to renderer/audio/ui. Click on canvas (not drag):
inspect tool → select creature; feed tool → spawnFood.

## World features (geography & seasons — `src/sim/world.js`)

All plain data (serialized generically by `serialize.js`), generated from the world seed.
Saves made before these existed load fine: `step()` treats missing `vents`/`rocks` as empty and
recreates `season`.

```js
world.vents  = [{ x, y, r, strength, hue, phase, output }]
// 3–5 thermal vents away from edges/rocks. r = food scatter radius (140). hue 30..50.
// output 0.35..1 = current slow pulse (24 s period), updated every step; drives emission rate.
// Vents continuously emit food {kind:'vent'} within r (energy ≈1.6× plankton, dissolves after 45 s)
// and raise metabolism by up to +30% within 80 units of the mouth (heat).

world.rocks  = [{ x, y, r, pts: [[x, y], ...] }]
// 4–8 reef obstacles. Collision is the circle (x,y,r); pts is a convex-ish outline inside it for
// drawing. Creatures slide around rocks (pushed out along the normal, inward velocity removed);
// food never spawns inside. The brain's WALL input also fires when the look-ahead hits a rock
// (steers away from the rock centre) — no new inputs, genomes unchanged.

world.season = { phase, name, plankton, index, enabled }
// phase 0..1 over 7200 ticks (4 sim-minutes); name = SEASONS[index]:
// 'Bloom' | 'Waning' | 'Scarcity' | 'Return'. plankton = spawn multiplier 0.45..1.55
// (peak mid-Bloom, trough mid-Scarcity); 1 when params.seasons === false.
```

- `Food.kind` gains `'vent'` (warm hue, eaten like plankton — grazers benefit most).
- `Event` gains `{ type: 'season', name, x: width/2, y: height/2, hue }`, emitted when the named
  quarter changes (not while `params.seasons` is false).
- `DEFAULT_PARAMS.seasons = true` (toggle).
- Extra exports: `SEASONS` (names in order), `insideRock(world, x, y, pad = 0)`.

## Module index (as built)

All feature modules are mounted by `src/main.js`, which owns the world object, the
fixed-timestep loop and keyboard routing. Each panel module injects its own styles
(class prefix in brackets) and follows the layout conventions documented at the top
of `style.css` (`--ld-top`, z-index scale, `ld:panel-open` events, compact < 1200px,
phone < 700px).

| Module | Key | Entry point | Notes |
| --- | --- | --- | --- |
| `src/sim/world.js` | – | `createWorld`, `step`, `spawnFood`, `cull`, `introduce`, `introduceGenome` | deterministic per seed; vents, rocks, seasons |
| `src/sim/serialize.js` | – | `serializeWorld`, `deserializeWorld` | versioned, bit-exact round trip |
| `src/render/renderer.js` | – | `createRenderer(canvas)` | adaptive quality, `setLens`, `drawCreatureFigure` |
| `src/audio/audio.js` | M | `createAudio()` | generative WebAudio, season mood |
| `src/ui/` | – | `createUI(opts)` | top bar, charts, species, inspector, feed, start overlay (`.hud`) |
| `src/lineage/tree.js` | T | `createTreeView` | Tree of Life (`ld-tree-`) |
| `src/controls/controls.js` | E | `createControls` | params, presets, god powers (`ld-ctl-`) |
| `src/chronicle/` | J | `createChronicle`, `createChroniclePanel` | auto-written journal (`ld-chron-`) |
| `src/fieldguide/fieldguide.js` | G | `createFieldGuide` | species plates, records, PNG cards (`ld-guide-`) |
| `src/lab/` | L | `createLab` | Genome Lab designer (`ld-lab-`) |
| `src/challenges/` | A | `createChallenges`, `createChallengesPanel`, `createUnlockToaster` | discoveries & challenges (`ld-chal-`) |
| `src/timeline/` | Y | `createTimeline`, `createTimelinePanel` | snapshots, rewind, branches (`ld-tl-`) |
| `src/lens/lens.js` | V / ⇧V | `createLensPicker` | lens chips + legend (`ld-lens-`) |
| `src/cinema/director.js` | C | `createDirector` | auto camera + captions (`ld-cine-`) |
| `src/photo/photo.js` | K | `createPhotoMode` | framing, filters, 2× PNG (`ld-photo-`) |
| `src/persist/persist.js` | Ctrl S / O | `saveToFile`, `loadFromFile`, `autosave*` | gzip `.lumen` files, localStorage autosave |
| `src/tour/tour.js` | – | `createTour` | first-run coach marks (`ld-tour-`) |
| `src/scenarios/scenarios.js` | – | `SCENARIOS`, `createScenarioWorld` | curated starts, `?scenario=` |

World swaps go through `swapWorld(w, { rewind })` in main.js. A normal swap (reset, load, scenario)
resets the challenges' per-run progress and the timeline. A rewind instead calls `chronicle.rewind(w)` and
`challenges.adopt(w)`, so their history is kept.
