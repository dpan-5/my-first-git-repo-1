# Lumen Deep

**A deep-sea evolution sandbox that runs in the browser. Glowing creatures graze, hunt, mutate and split into new species.**

![screenshot](docs/screenshot.png)

## What is this

Lumen Deep simulates an ecosystem of small glowing sea creatures. Each creature has a **genome**, which sets its body (size, speed, sensing range, colour, glow, diet), and a **tiny neural-net brain** that decides how it steers and swims.

- **Grazers** drift through clouds of plankton. **Predators** hunt other creatures. Diet is a continuous trait, so anything in between can evolve too.
- Creatures that gather enough energy **reproduce**, and their offspring inherit a **mutated** copy of the parent's genome and brain.
- When a lineage drifts far enough from its ancestors by **genetic distance**, it becomes a **new species** and gets its own procedural Latin name, such as *Vela lucens*.
- Species that lose their last member go **extinct**. Every split and extinction is recorded in a **tree of life**.
- A **generative audio** layer turns births, kills, blooms and population changes into an ambient soundscape.

You don't control the creatures directly. You can watch them, inspect individuals, drop food into the water, or change the environment and see how the ecosystem responds.

**Also in the box**

- **The Chronicle** (`J`): a field journal written as the run goes: founding lineages, new species, extinctions, population crashes, monocultures.
- **Cinema mode** (`C`): an automatic camera. Letterboxed, captioned shots cut between hunts, new species, blooms and long lineages. If the subject is eaten mid-shot, the camera switches to the predator.
- **Field Guide** (`G`): a drawn plate for every species, living or extinct, with a generated common name, ancestry, trait bars and description, plus a records page. **Save card** exports a PNG.
- **Tree of Life** (`T`): a zoomable phylogeny of every species in the run.
- **Environment** (`E`): live sliders for plankton, mutation rate, speciation threshold, metabolism and predator lethality, presets ("Cambrian explosion", "Arms race"…), and interventions: plankton bloom, red tide, predator plague, ice age, and releasing new grazers or predators.
- **Timeline** (`Y`): rewind to an earlier tide. The simulation is deterministic, so rewinding and doing nothing replays the same history exactly. Feeding, changing a slider or using an intervention starts a new branch; old branches stay on the scrubber so you can switch back.
- **Challenges & Discoveries** (`A`): discoveries recorded when evolution produces them (*Apex*, *Leviathan*, *Deep time* and others), kept across runs, and per-run challenges (*Pacifist sea*, *Balance of power*, *Hands off*), with a notice when one is met.
- **Genome Lab** (`L`): design your own creature. Set size, speed, senses, diet, glow, fertility, colour and temperament with a live animated preview and an energy-budget warning, name your species, and release it to see whether it survives.
- **Lenses** (`V`, `Shift+V` to cycle): recolour the ocean by diet, speed, size, senses, generation, age, energy or kinship, or overlay population density and species territories.
- **Photo mode** (`K`): pause, hide the UI, frame (16:9, 1:1, 9:16), pick a look (Noir, Abyss, Ember), add a caption, and export a 2× PNG.
- **A living geography**: warm **thermal vents** pour rich food and heat into the water, **basalt reefs** split populations apart (good for speciation), and slow **seasons** of bloom and scarcity rearrange who thrives.
- **Save / load** (`Ctrl/⌘+S`, `Ctrl/⌘+O`): worlds save to a small gzipped `.lumen` file and resume exactly where they left off, with autosave and "Resume previous dive" on start.
- **Scenarios**: six preset starting worlds on the start screen (*The long peace*, *Red ocean*, *Cambrian explosion*, *The great thinning*, *Island reefs*, *Lone survivors*), each picked by simulating hundreds of seeds and described only by what was measured. Link one directly with `?scenario=red-ocean`.
- **Installable & offline**: a service worker and web manifest let you install Lumen Deep and run it offline.
- **Mini-map** (`N`) and **spatial audio**: a sonar overview of the whole ocean; selecting a creature plays a sonar ping, each species has its own timbre, and sounds pan and fade with the camera.
- **Clips & reports**: record a WebM clip of the ocean (`R`, also during cinema mode), or export a self-contained, printable HTML expedition report (`X`) with charts, a species table, the phylogeny and the Chronicle.
- **Seeds**: every world is reproducible. Share `?seed=1234` in the URL.

| | |
| --- | --- |
| ![start screen with curated scenarios](docs/start.png) | ![cinema mode](docs/cinema.png) |
| ![Genome Lab](docs/lab.png) | ![territory lens](docs/lens-territory.png) |
| ![Tree of Life](docs/tree.png) | ![Environment and Chronicle panels](docs/panels.png) |

## Controls

**Mouse / touch**

| Action | Effect |
| --- | --- |
| Drag | Pan the camera |
| Wheel / pinch | Zoom |
| Click | Use the current tool (Inspect: select a creature; Feed: scatter plankton) |

**Tools:** **Inspect** (select a creature and see its stats, traits and lineage) and **Feed** (click to drop plankton).

**Keyboard**

| Key | Action |
| --- | --- |
| `Space` | Pause / resume |
| `1`–`5` | Simulation speed (0.5×, 1×, 2×, 4×, 8×) |
| `F` | Feed tool |
| `I` | Inspect tool |
| `M` | Mute / unmute audio |
| `T` | Tree of life |
| `E` | Environment panel |
| `J` | The Chronicle |
| `G` | Field Guide |
| `A` | Challenges & discoveries |
| `Y` | Timeline (rewind / branch) |
| `L` | Genome Lab |
| `V` / `Shift V` | Lens picker / cycle lenses |
| `K` | Photo mode |
| `N` | Mini-map |
| `R` | Record a WebM clip (works during cinema) |
| `X` | Export an expedition report (HTML) |
| `C` | Cinema mode |
| `H` | Hide the interface |
| `Ctrl/⌘ S` / `Ctrl/⌘ O` | Save / load a world |
| `Esc` | Close panel / deselect |

## Run locally

There is no build step and there are no dependencies. Any static file server works:

```sh
git clone <this repo>
cd lumen-deep
npm start            # same as: python3 -m http.server 8000
```

Then open <http://localhost:8000> and press **Dive in**. You need a server because browsers won't load ES modules from `file://`.

## How it works

The simulation (`src/sim/`) is pure JavaScript with no DOM access, so it runs both in the browser and in Node. It advances in fixed ticks of 1/30 s of simulated time and is seeded, so a given seed gives a reproducible world.

### Genome

The genome holds a creature's heritable traits: radius, max speed, sensing radius, hue, glow, diet (0 = pure grazer, 1 = pure predator) and the weights of its brain. These traits involve trade-offs. For example, bigger and faster bodies cost more energy to run.

### Brain

Each creature carries a small feed-forward neural network that it evaluates every tick.

- **Inputs (14):** direction and nearness of the most valuable nearby food; direction, nearness, relative size, diet and kinship of the nearest creature; its own energy; a wall/obstacle warning; a memory value fed back from the previous tick; an internal clock; and a bias.
- **Network:** 8 tanh hidden units, plus a direct input→output path. First-generation genomes start with simple instincts on that path (steer toward food, chase or flee), and evolution reshapes them from there.
- **Outputs:** **turn**, **thrust**, and the next **memory** value.

Behaviour such as chasing, fleeing or schooling around food is not programmed. It emerges as selection favours useful brains.

### Energy model

Creatures spend energy every tick just to live, plus more for moving, so faster, bigger and longer-sighted bodies burn more. Grazers gain energy from plankton, and predators gain it by catching other creatures. A creature that runs out of energy starves, dead creatures leave carcasses that others can eat, and old creatures eventually die of age. Plankton regrows over time, sometimes appears in **blooms**, and waxes and wanes with the **seasons**. Thermal vents emit richer food but cost extra heat to linger near; reefs are solid obstacles creatures must steer around (the brain's wall sense also fires for rocks ahead).

### Reproduction & mutation

Once a creature has enough energy, it splits off a child and hands over part of its energy. The child's genome is a copy of the parent's with small random mutations to its traits and brain weights. Generation counts, parent links, kill counts and child counts are tracked for every creature.

### Speciation

Every creature belongs to a species. When a newborn's genome is far enough from its species' founder by **genetic distance** (a weighted difference across traits and brain weights), it founds a new species that records its parent species. Each species tracks its current and peak population, its birth tick and its extinction tick, and together these make up the tree of life and the population charts.

## Design

The interface is meant to read like a research submersible's instrument console. The chrome stays quiet so the creatures are the only living light:

- **Colour.** The surfaces are solid dark hull colours with hairline rules. There's one warm accent, sodium `#E3A857`, used only for active and primary states. Bioluminescent colour is kept for creatures and data.
- **Type.** IBM Plex Sans Condensed with tabular figures for the instruments, and Spectral italic for species names, titles and the journal.
- **Avoided.** Common AI-template tells: gradient headline text, glass on every surface, glows, tracked uppercase micro-labels, identical card grids, pill-everything buttons. Token contract and layout conventions are at the top of `style.css`.

## Performance

The simulation uses a flat counting-sort spatial grid, allocation-free inner loops and an unrolled brain evaluation, and runs about 3–4k ticks/s for ~240 creatures in Node. Optimizations were checked to leave each seed's history bit-identical. The renderer batches halo/body passes, caches colour styles, uses level-of-detail, and adjusts quality (2/1/0) on its own when frames run long. The main loop gives the simulation a fixed time budget each frame, so 8× speed doesn't stall rendering.

## Project structure

```
index.html          page shell
style.css           styles
src/main.js         wiring + fixed-timestep game loop
src/sim/            simulation: world, creatures, genome, brain, species (pure, runs in Node)
src/render/         canvas renderer + camera (pan / zoom / follow)
src/audio/          WebAudio generative sound
src/ui/             HUD, top bar, charts, species list, inspector, event feed
src/lineage/        Tree of Life view
src/chronicle/      auto-written natural history + journal panel
src/cinema/         cinematic auto-director
src/fieldguide/     species plates, records, PNG cards
src/controls/       environment sliders, presets, god powers
src/persist/        save/load files, autosave (gzip)
src/timeline/       snapshots, rewind and branching histories
src/challenges/     discoveries, challenges, achievement toasts
src/tour/           first-run guided tour
src/lab/            Genome Lab creature designer
src/lens/           lens picker (renderer does the recolouring)
src/photo/          photo mode + high-res PNG export
src/scenarios/      curated starting worlds
tests/*.test.mjs    unit tests (node --test)
tests/e2e/          browser smoke test (Playwright)
SPEC.md             module contracts between the pieces
```

## Tests

```sh
npm test             # unit tests for the simulation (Node 22+, no dependencies)
npm run e2e          # headless browser smoke test
npm run e2e:panels   # every panel, shortcut and the phone More sheet (23 checks)
```

The e2e smoke test starts a small static server, opens the page in Chromium at desktop (1440×900) and mobile (390×844) sizes, and presses **Dive**. After letting the sim run for a few seconds, it saves screenshots to `tests/e2e/out/` and checks that the canvas isn't blank and that no page errors occurred. It uses Playwright if Playwright is installed and skips cleanly if it isn't.

CI runs the unit tests on every push and pull request. Pushes to `master` deploy the site to GitHub Pages (Settings → Pages → Source: GitHub Actions).

## License

[MIT](LICENSE) © Lumen Deep contributors
