// Lumen Deep — Scenarios: curated starting worlds offered on the start overlay.
//
// Pure data plus one helper; no DOM and no sim import (the caller injects createWorld), so both
// main.js and the UI can import it. Each scenario is a fixed seed + param overrides + createWorld
// options, so it replays identically every time. Seeds were chosen by simulating 40 seeds x 10
// sim-minutes headless per configuration and picking ones whose measured character matches the
// blurb (see the notes on each entry: averages are over minutes 2-10 of that seed).
//
//   SCENARIOS                      [{ id, title, blurb, seed, params, worldOpts, hue, icon }]
//                                  icon: inner markup of a 32x32 stroke SVG (currentColor), hue: tint
//   createScenarioWorld(id, createWorld) -> world   (world.scenario = id; throws on an unknown id)

export const SCENARIOS = [
  {
    id: 'long-peace', title: 'The long peace', hue: 165, seed: 22, params: { plankton: 1.6, predation: 0.5, metabolism: 0.85 }, worldOpts: {},
    // measured: species alive 8 -> ~21 (avg 17.4), predator share 22%, population 223-681, no crash
    blurb: 'Rich plankton and blunt-toothed hunters: grazers outnumber predators three to one and some twenty species share a swelling sea.',
    // calm swell over a school of grazers
    icon: '<path d="M3 9c3-2 5-2 8 0s5 2 8 0 5-2 8 0" opacity=".55"/><ellipse cx="10" cy="19" rx="4" ry="2.2"/><path d="M14 19l2.5-1.8v3.6z"/><ellipse cx="20" cy="24.5" rx="3.4" ry="1.9"/><path d="M23.4 24.5l2.2-1.5v3z"/><ellipse cx="21" cy="15" rx="2.8" ry="1.6"/><path d="M23.8 15l1.8-1.2v2.4z"/>',
  },
  {
    id: 'red-ocean', title: 'Red ocean', hue: 352, seed: 34, params: { predation: 1.8, mutation: 1.5 }, worldOpts: {},
    // measured: predator share avg 64% (default seeds avg ~40%), 348 species ever / 337 extinct in 10 min
    blurb: 'Lethal hunters and restless genes: predators make up two-thirds of the sea, and over 300 species rise and fall in ten minutes.',
    // open jaws closing on a small grazer
    icon: '<path d="M4 16c4-6 10-8 16-6l4-4v8"/><path d="M4 16c4 6 10 8 16 6l4 4v-8"/><path d="M9 13.2l1.5 2M12.5 11.8l1.4 2.3M9 18.8l1.5-2M12.5 20.2l1.4-2.3"/><circle cx="25.5" cy="16" r="2.2"/>',
  },
  {
    id: 'cambrian', title: 'Cambrian explosion', hue: 48, seed: 36, params: { mutation: 3, speciation: 0.4 }, worldOpts: {},
    // measured: species alive 8 -> 59 at 3 min, peak 131, ~1040 species ever (default seeds: avg ~7 alive)
    blurb: 'Sloppy copying and a hair-trigger species line: eight founders become sixty species in three minutes, over a hundred at the peak.',
    // one stem bursting into many branches
    icon: '<path d="M16 29V19"/><path d="M16 19l-7-6M16 19l7-6M16 19v-9"/><path d="M9 13l-4-2M9 13l-1-6M23 13l4-2M23 13l1-6M16 10l-3-5M16 10l3-5"/><circle cx="5" cy="11" r="1"/><circle cx="8" cy="7" r="1"/><circle cx="27" cy="11" r="1"/><circle cx="24" cy="7" r="1"/><circle cx="13" cy="5" r="1"/><circle cx="19" cy="5" r="1"/>',
  },
  {
    id: 'great-thinning', title: 'The great thinning', hue: 210, seed: 16, params: { plankton: 0.4, metabolism: 1.5 }, worldOpts: {},
    // measured: population 159 -> 54 -> 126 -> 69 -> 166 (two crashes, two recoveries), mean 107 vs ~240 default
    blurb: 'Scant plankton and costly bodies: each lean season halves the population or worse, and each bloom brings it surging back.',
    // a population line that crashes and climbs back
    icon: '<path d="M3 26h26" opacity=".4"/><path d="M3 8c3 0 4 1 6 3s2 12 4 12 3-7 5-7 2 6 4 6 3-11 7-12"/><circle cx="13" cy="23" r="1.2"/>',
  },
  {
    id: 'island-reefs', title: 'Island reefs', hue: 190, seed: 11, params: {}, worldOpts: {},
    // measured: 8 rocks (max), species alive avg 11 (peak 20), largest species only 35% of the population (2nd lowest
    // of 40 default seeds), members cluster more tightly than in most seeds (spread ratio 0.85)
    blurb: 'Eight reefs, the most a sea can hold, break the water into pockets where species stay patchy and none of them rules.',
    // reefs with separate little colonies between them
    icon: '<path d="M6 8c3-2 7-1 7 2s-2 5-5 5-5-5-2-7z"/><path d="M19 17c4-2 9 0 8 4s-4 5-7 4-4-6-1-8z"/><path d="M8 22c2-1 4 0 4 2s-2 3-4 2-2-3 0-4z"/><circle cx="20" cy="8" r="1.1"/><circle cx="23" cy="10" r="1.1"/><circle cx="16" cy="25" r="1.1"/><circle cx="4" cy="19" r="1.1"/><circle cx="14" cy="16" r="1.1"/>',
  },
  {
    id: 'lone-survivors', title: 'Lone survivors', hue: 280, seed: 32, params: {}, worldOpts: { creatures: 12 },
    // measured: 12 -> ~480 creatures, 2 species for 3.5 min then 30 alive by 10 min, predator share 0% throughout
    blurb: 'Twelve grazers from two lineages and not one predator: they fill the empty sea, then branch into some thirty species.',
    // a single glowing creature in a wide empty dark
    icon: '<circle cx="16" cy="16" r="3"/><circle cx="16" cy="16" r="8" opacity=".45" stroke-dasharray="2 3"/><circle cx="16" cy="16" r="13" opacity=".25" stroke-dasharray="1.5 4"/>',
  },
];

export function getScenario(id) {
  return SCENARIOS.find((s) => s.id === id) || null;
}

export function createScenarioWorld(id, createWorld) {
  const sc = getScenario(id);
  if (!sc) throw new Error(`Unknown scenario: ${id}`);
  const world = createWorld({ ...sc.worldOpts, seed: sc.seed });
  // Params are applied after creation (creation itself never reads them except the season flag,
  // which step() re-evaluates every tick).
  Object.assign(world.params, sc.params);
  world.scenario = sc.id;
  return world;
}
