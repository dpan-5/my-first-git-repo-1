# Lumen Deep

**A bioluminescent evolution sandbox in your browser. Watch glowing creatures graze, hunt, mutate and split into new species in the dark of the deep sea.**

![screenshot](docs/screenshot.png)

## What is this

Lumen Deep simulates an ecosystem of small glowing sea creatures. Each creature has a **genome**, which sets its body (size, speed, sensing range, colour, glow, diet), and a **tiny neural-net brain** that decides how it steers and swims.

- **Grazers** drift through clouds of plankton. **Predators** hunt other creatures. Diet is a continuous trait, so anything in between can evolve too.
- Creatures that gather enough energy **reproduce**, and their offspring inherit a **mutated** copy of the parent's genome and brain.
- When a lineage drifts far enough from its ancestors by **genetic distance**, it becomes a **new species** and gets its own procedural Latin name, such as *Vela lucens*.
- Species that lose their last member go **extinct**. Every split and extinction is recorded in a **tree of life**.
- A **generative audio** layer turns births, kills, blooms and population changes into an ambient soundscape.

You don't control the creatures. You can watch them, inspect individuals, and drop food into the water to see how the ecosystem responds.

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
| `T` | Toggle the tree of life |
| `Esc` | Deselect |

## Run locally

There is no build step and there are no dependencies. Any static file server works:

```sh
git clone <this repo>
cd lumen-deep
npm start            # same as: python3 -m http.server 8000
```

Then open <http://localhost:8000> and press **Dive**. You need a server because browsers won't load ES modules from `file://`.

## How it works

The simulation (`src/sim/`) is pure JavaScript with no DOM access, so it runs both in the browser and in Node. It advances in fixed ticks of 1/30 s of simulated time and is seeded, so a given seed gives a reproducible world.

### Genome

The genome holds a creature's heritable traits: radius, max speed, sensing radius, hue, glow, diet (0 = pure grazer, 1 = pure predator) and the weights of its brain. These traits involve trade-offs. For example, bigger and faster bodies cost more energy to run.

### Brain

Each creature carries a small feed-forward neural network that it evaluates every tick.

- **Inputs:** direction and distance to the nearest food; direction, distance, relative size and diet of the nearest creature; its own energy; a constant bias; and a memory value fed back from the previous tick.
- **Outputs:** **turn** (change of heading) and **thrust** (how hard to swim).

Behaviour such as chasing, fleeing or schooling around food is not programmed. It emerges as selection favours useful brains.

### Energy model

Creatures spend energy every tick just to live, plus more for moving, so faster, bigger and longer-sighted bodies burn more. Grazers gain energy from plankton, and predators gain it by catching other creatures. A creature that runs out of energy starves, dead creatures leave carcasses that others can eat, and old creatures eventually die of age. Plankton regrows over time and sometimes appears in **blooms**.

### Reproduction & mutation

Once a creature has enough energy, it splits off a child and hands over part of its energy. The child's genome is a copy of the parent's with small random mutations to its traits and brain weights. Generation counts, parent links, kill counts and child counts are tracked for every creature.

### Speciation

Every creature belongs to a species. When a newborn's genome is far enough from its species' founder by **genetic distance** (a weighted difference across traits and brain weights), it founds a new species that records its parent species. Each species tracks its current and peak population, its birth tick and its extinction tick, and together these make up the tree of life and the population charts.

## Project structure

```
index.html          page shell
style.css           styles
src/main.js         wiring + fixed-timestep game loop
src/sim/            simulation: world, creatures, genome, brain, species (pure, runs in Node)
src/render/         canvas renderer + camera (pan / zoom / follow)
src/audio/          WebAudio generative sound
src/ui/             HUD, panels, charts, inspector, tree of life
tests/*.test.mjs    unit tests (node --test)
tests/e2e/          browser smoke test (Playwright)
SPEC.md             module contracts between the pieces
```

## Tests

```sh
npm test             # unit tests for the simulation (Node 22+, no dependencies)
npm run e2e          # headless browser smoke test
```

The e2e smoke test starts a small static server, opens the page in Chromium at desktop (1440×900) and mobile (390×844) sizes, and presses **Dive**. After letting the sim run for a few seconds, it saves screenshots to `tests/e2e/out/` and checks that the canvas isn't blank and that no page errors occurred. It uses Playwright if Playwright is installed and skips cleanly if it isn't.

CI runs the unit tests on every push and pull request. Pushes to `main` deploy the site to GitHub Pages.

## License

[MIT](LICENSE) © Lumen Deep contributors
