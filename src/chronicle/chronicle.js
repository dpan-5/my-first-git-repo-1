// Lumen Deep — The Chronicle.
// An automatically written natural history of the simulated sea, in the voice of a
// slightly poetic naturalist's field journal. Pure logic, no DOM; runs in Node.
//
//   const chronicle = createChronicle();
//   chronicle.observe(drainedEvents, world);   // once per frame
//   chronicle.entries;  // [{ tick, era, tide, title?, text, kind, hue, speciesId? }] newest last (cap 200)
//   chronicle.version;  // increments whenever entries change (cheap change detection for views)
//   chronicle.reset();
//
// Entry text is HTML-safe: everything is escaped, and species names are wrapped as
// <i data-species="ID">Genus epithet</i> so a view can make them clickable.
// Passing a different world object to observe() resets the chronicle automatically.

export const TIDE = 30 * 60;          // ticks per tide (one sim-minute at TICK_DT 1/30)
const MAX_ENTRIES = 200;
const MIN_GAP = 300;                  // ticks between ordinary entries
const NOTABLE_PEAK = 5;
const EXT_SETTLE = 90;                // ticks of quiet before an extinction burst is written
const GEN_MILESTONES = [10, 25, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000];
const MASS_WINDOW = TIDE;
const MASS_COUNT = 4;

// ---------------------------------------------------------------- text helpers
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// The sim can mint the same binomial twice; later holders get a numeral ("Vela lucens II").
// `NAMES` is the active chronicle's id -> display-name map (set at the top of observe()).
let NAMES = null;
const ROMAN = ['', '', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
export const displayName = (s) => (NAMES && NAMES.get(s.id)) || s.name;
const sp = (s) => (s ? `<i data-species="${s.id | 0}">${escapeHtml(displayName(s))}</i>` : 'an unnamed form');
const tideOf = (tick) => Math.floor(tick / TIDE) + 1;
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const num = (n) => (n >= 0 && n < NUM.length ? NUM[n] : String(n));
const Num = (n) => { const s = num(n); return s[0].toUpperCase() + s.slice(1); };
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function list(items) {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
function listSpecies(arr, max = 5) {
  const names = arr.slice(0, max).map(sp);
  if (arr.length > max) names.push(`${num(arr.length - max)} more`);
  return list(names);
}
function span(ticks) {
  const t = ticks / TIDE;
  if (t < 0.15) return 'a few heartbeats of the sea';
  if (t < 0.4) return 'barely a quarter of a tide';
  if (t < 0.75) return 'scarcely half a tide';
  if (t < 1.25) return 'a single tide';
  if (t < 1.75) return 'a tide and a half';
  if (t < 10) return `some ${num(Math.round(t))} tides`;
  return `${Math.round(t)} tides`;
}
const roleOf = (diet) => (diet > 0.6 ? 'hunter' : diet < 0.4 ? 'grazer' : 'opportunist');

// Small deterministic hash so phrasing varies with the tick but is reproducible.
function hash(a, b = 0) {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

// ---------------------------------------------------------------- templates
// Each template: (ctx) => string. ctx always carries escaped/linked fragments.
const T = {
  founding: [
    (c) => `We lower the lamp into the dark and find it already inhabited. ${c.lineages}. ${c.coda}`,
    (c) => `First entry. The water is cold, black and full of small lights. Founding lineages: ${c.lineages}. ${c.coda}`,
    (c) => `The journal opens on a young sea. ${c.lineages}. ${c.coda}`,
  ],
  foundingCoda: [
    () => 'Let us see what the dark makes of them.',
    () => 'Whatever comes after will descend from these few.',
    () => 'All that follows begins here.',
  ],
  speciation: [
    (c) => `A new form arises: ${c.name}, splitting from ${c.parent}. ${c.traits}`,
    (c) => `${c.name} has broken away from the ${c.parentGenus} stock of ${c.parent}. ${c.traits}`,
    (c) => `Among the descendants of ${c.parent} a distinct shape has settled: ${c.name}. ${c.traits}`,
    (c) => `I name a new species tonight, ${c.name}, born of ${c.parent}. ${c.traits}`,
    (c) => `The lineage of ${c.parent} forks. The new branch, ${c.name}, ${c.traitsLower}`,
  ],
  speciationLate: [
    (c) => ` First seen in ${c.firstSeen}, it now counts ${c.count} among the living.`,
    (c) => ` It has flickered at the edge of notice since ${c.firstSeen}; now it is ${c.count} strong.`,
    (c) => ` I overlooked it in ${c.firstSeen}; I cannot now, with ${c.count} of them about.`,
  ],
  speciationMany: [
    (c) => `${c.N} new forms have taken hold at once: ${c.names}.`,
    (c) => `The tree of life is branching quickly now. Newly established: ${c.names}.`,
    (c) => `A flurry of new species, each now well rooted: ${c.names}.`,
  ],
  radiation: [
    (c) => `${c.oneParent} is radiating. ${c.N} daughter species have established themselves: ${c.names}.`,
    (c) => `The stock of ${c.oneParent} splinters into ${c.n} new forms: ${c.names}.`,
  ],
  immigrant: [
    (c) => `Something new drifts in from the dark beyond: ${c.name}, a ${c.role} kin to nothing here.`,
    (c) => `A stranger, ${c.name}, arrives out of the dark beyond our lamp. It is a ${c.role}, and owes nothing to any lineage I have recorded.`,
    (c) => `From the dark beyond the currents, ${c.name} comes drifting in, a lone ${c.role} with no ancestors in these pages.`,
  ],
  immigrantMany: [
    (c) => `Newcomers drift in from the dark beyond, unrelated to anything recorded here: ${c.names}.`,
    (c) => `The empty water is reseeded from the dark beyond: ${c.names} arrive, strangers all.`,
  ],
  firstPredator: [
    (c) => `A grim first. ${c.name} has turned from plankton to flesh, the first hunter to rise from a grazing line (${c.parent}).`,
    (c) => `Teeth, at last, among the gentle. ${c.name}, child of ${c.parent}, has learned to hunt.`,
  ],
  extinction: [
    (c) => `${c.name} is gone. It lasted ${c.life}, and at its height numbered ${c.peak}.`,
    (c) => `The last of ${c.name} has gone dark. For ${c.life} it drifted here; ${c.peak} at its peak.`,
    (c) => `I record, with some regret, the end of ${c.name}: ${c.life} in the water, never more than ${c.peak} at once.`,
    (c) => `No more lights in the colour of ${c.name}. It endured ${c.life} and once numbered ${c.peak}.`,
    (c) => `${c.name} has passed out of the world, after ${c.life}. At its fullest it was ${c.peak} strong.`,
    (c) => `Extinct: ${c.name}. A ${c.role} that held on for ${c.life}, peaking at ${c.peak}.`,
  ],
  lastPredator: [
    (c) => `With ${c.name} goes the last hunter in the sea. ${c.lifeSentence} The grazers drift unafraid now; the water feels lighter, and lonelier.`,
    (c) => `The final predator lineage, ${c.name}, has died out. ${c.lifeSentence} Nothing here eats anything that moves.`,
  ],
  greatest: [
    (c) => `The mightiest lineage this sea has known, ${c.name}, is extinct. ${c.peak} once swam under its name. ${c.lifeSentence}`,
    (c) => `Even ${c.name} could fall, the most numerous species ever recorded here (${c.peak} at its height). ${c.lifeSentence}`,
  ],
  burst: [
    (c) => `${c.N} lineages vanished in quick succession: ${c.names}.`,
    (c) => `A dark spell. In a few moments ${c.n} species went out like snuffed candles: ${c.names}.`,
    (c) => `${c.names}, all gone within moments of one another.`,
  ],
  fleeting: [
    (c) => `Brief lives, noted for completeness: ${c.names} flickered into being and were gone before I could sketch them.`,
    (c) => `Some forms barely exist before they are lost. ${c.names}, never more than a handful each.`,
    (c) => `Footnotes to the record: ${c.names}. Each came and went within ${c.life}.`,
  ],
  mass: [
    (c) => `A mass extinction. ${c.N} lineages lost within a single tide: ${c.names}. The tree of life is pruned hard.`,
    (c) => `This tide will be remembered as a dying. ${c.N} species ended: ${c.names}.`,
    (c) => `Catastrophe in slow motion. Within one tide the sea lost ${c.names}, ${c.n} lineages in all.`,
  ],
  cataclysm: [
    (c) => `The sea convulsed. ${c.N} creatures perished at once in the cataclysm.${c.ext}`,
    (c) => `A blow from outside the world: ${c.n} lives ended in an instant.${c.ext}`,
    (c) => `Without warning the dark itself turned on its children, and ${c.n} died together.${c.ext}`,
  ],
  record: [
    (c) => `The sea has never been so crowded: ${c.pop} living creatures, a new record.`,
    (c) => `A new high-water mark of life, ${c.pop} souls drifting in the dark at once.`,
    (c) => `Census: ${c.pop}. More life than this water has ever held.`,
    (c) => `Lights everywhere tonight. ${c.pop} creatures, the largest population yet recorded.`,
  ],
  generation: [
    (c) => `Generation ${c.gen} has been born. The founders are distant ancestors now.`,
    (c) => `We have reached the ${c.gen}th generation. ${c.most} is the most numerous of the living.`,
    (c) => `${c.gen} generations since the first lights. Small changes, heaped up, have become large ones.`,
    (c) => `A milestone of descent: generation ${c.gen}. ${c.speciesNow} species share the water.`,
  ],
  predatorsRule: [
    (c) => `The balance has tipped. Hunters (${c.pred}) now outnumber grazers (${c.graz}). Such a sea cannot feed itself for long.`,
    (c) => `More mouths for flesh than for plankton: ${c.pred} predators against ${c.graz} grazers.`,
  ],
  grazersReturn: [
    (c) => `The grazers have reclaimed the sea, ${c.graz} to ${c.pred}. The hunters must make do.`,
    (c) => `Balance returns. Grazers (${c.graz}) again outnumber the predators (${c.pred}).`,
  ],
  crash: [
    (c) => `A crash. The population has fallen from ${c.from} to ${c.to} in under two tides.`,
    (c) => `Fewer lights tonight. Where ${c.from} swam two tides ago, only ${c.to} remain.`,
    (c) => `The dark is emptying: ${c.from} down to ${c.to}, a loss of ${c.pct} percent.`,
  ],
  boom: [
    (c) => `A boom. Life has surged from ${c.from} to ${c.to} in under two tides.`,
    (c) => `The water thickens with young. ${c.from} became ${c.to} almost overnight.`,
  ],
  dominance: [
    (c) => `${c.name} now makes up ${c.pct} percent of all life here. One shape dominates the dark.`,
    (c) => `Monoculture creeps in: ${c.pct} percent of every creature I see is ${c.name}.`,
    (c) => `${c.name} has inherited the sea, for now (${c.count} of ${c.pop} living).`,
  ],
  bloom: [
    (c) => `A plankton bloom spreads along the current, green fire in the water. ${c.most} gathers to feed.`,
    (c) => `The currents bloom. For a while there is more food than mouths.`,
    (c) => `Plankton blooms again, a glowing cloud. The grazers grow fat and slow.`,
  ],
  quiet: [
    (c) => `A quiet tide. ${c.pop} creatures in ${c.speciesNow} species; ${c.most} the most numerous.`,
    (c) => `Little to report. The lights drift on: ${c.pop} of them, ${c.speciesNow} kinds.`,
    (c) => `Calm water. I count ${c.pop} creatures. ${c.most} is everywhere I turn the lamp.`,
  ],
};

function pick(arr, tick, salt) {
  return arr[hash(tick, salt) % arr.length];
}

// ---------------------------------------------------------------- chronicle
export function createChronicle() {
  let st;
  const self = {
    entries: [],
    version: 0,
    observe,
    rewind,
    reset,
  };

  function reset() {
    self.entries = [];
    self.version++;
    st = {
      world: null,
      lastTick: -1,
      lastEntryTick: -Infinity,
      salt: 0,
      founded: false,
      watch: new Map(),          // speciesId -> { tick, immigrant }
      described: new Set(),      // species with an arrival entry
      immigrantsPending: [],     // immigrant species awaiting an entry
      extBuf: [],                // species awaiting an extinction entry
      extLastAdd: 0,
      extRecent: [],             // species extinct within the mass-extinction window
      mourned: new Set(),        // species that already had an extinction entry
      names: new Map(), nameCount: new Map(), namedUpTo: 0,
      fleeting: [],              // minor extinct species awaiting a footnote
      cata: 0, cataTick: 0, cataExt: [],
      blooms: 0,
      popRecord: 0, popMax: 0,
      genIdx: 0,
      predRule: null,            // last reported balance: true = predators lead
      balanceStreak: 0,
      lastCrash: -Infinity, lastRecord: -Infinity, lastFleeting: 0, lastBoom: -Infinity, lastMass: -Infinity, lastQuiet: 0,
      dominant: null, dominantTick: -Infinity,
      firstPredatorSeen: false,
      firstSpeciationSeen: false,
      immigrantSeen: false,
      lastSample: -1,
      maxPeak: 0,
    };
  }

  const CAUSE_TEXT = {
    'red tide': (c) => `A red tide bled through the water. The toxin took ${c.n} creatures before the currents could thin it.`,
    plague: (c) => `A wasting sickness swept the hunters. ${c.N} predators died, and for a while the grazers fed unwatched.`,
  };
  const SEASON_LEAN = [
    ({ pop }) => `The plankton thins. The water clears to an empty black, and ${pop} mouths must share what little drifts down. Lean times sort the swift from the hopeful.`,
    () => 'Scarcity has come. The currents carry less each hour; the grazers cluster at the vents like travellers around a fire.',
    () => 'The great thinning begins. I expect the journal to grow sadder before the bloom returns.',
  ];
  const SEASON_FAT = [
    ({ pop }) => `The bloom returns. Green light thickens in the currents and the ${pop} survivors of the lean months feed without fear for a while.`,
    () => 'Plenty, again. The water is soup; every lineage that endured the scarcity now breeds as if to make up for lost time.',
    () => 'A season of abundance opens. In such times even the clumsy prosper — and the hunters grow fat behind them.',
  ];

  function add(world, kind, text, { hue = 190, speciesId, title, tick = world.tick } = {}) {
    const tide = tideOf(tick);
    const e = { tick, era: `Tide ${tide}`, tide, kind, hue: Math.round(hue) || 0, text };
    if (title) e.title = title;
    if (speciesId != null) e.speciesId = speciesId;
    self.entries.push(e);
    if (self.entries.length > MAX_ENTRIES) self.entries.splice(0, self.entries.length - MAX_ENTRIES);
    st.lastEntryTick = Math.max(st.lastEntryTick, tick);
    self.version++;
    return e;
  }
  const free = (world) => world.tick - st.lastEntryTick >= MIN_GAP;
  const P = (arr, world) => pick(arr, world.tick, ++st.salt);

  function aliveSpecies(world) {
    const out = [];
    for (const s of world.species.values()) if (s.extinctTick === null && s.count > 0) out.push(s);
    return out;
  }
  function mostNumerous(world) {
    let best = null;
    for (const s of world.species.values()) if (s.extinctTick === null && (!best || s.count > best.count)) best = s;
    return best;
  }

  // ---- founding
  function writeFounding(world) {
    if (world.tick > 600) {
      // Joining a world mid-history (loaded save / resume): no "young sea" opening.
      const alive = aliveSpecies(world).sort((a, b) => b.count - a.count);
      const lead = alive.slice(0, 4);
      const text = `I return to these waters at Tide ${tideOf(world.tick)}. ${Num(alive.length)} ${alive.length === 1 ? 'lineage holds' : 'lineages hold'} the dark${lead.length ? `, chief among them ${listSpecies(lead, 4)}` : ''}; ${world.creatures.length} creatures in all. The notes resume here.`;
      add(world, 'founding', text, { hue: 185, title: 'The journal resumes' });
      return;
    }
    const founders = [...world.species.values()].filter((s) => s.parentId === null && s.bornTick <= world.tick);
    const graz = founders.filter((s) => s.diet <= 0.5), pred = founders.filter((s) => s.diet > 0.5);
    const parts = [];
    if (graz.length) parts.push(`${Num(graz.length)} grazing ${graz.length === 1 ? 'lineage' : 'lineages'}, ${listSpecies(graz, 6)}, ${graz.length === 1 ? 'sifts' : 'sift'} the plankton`);
    if (pred.length) parts.push(`${num(pred.length)} ${pred.length === 1 ? 'hunter' : 'hunters'}, ${listSpecies(pred, 6)}, ${pred.length === 1 ? 'shadows' : 'shadow'} them`);
    const lineages = parts.length ? cap(parts.join('; ')) : 'No lineages at all';
    const coda = P(T.foundingCoda, world)({});
    add(world, 'founding', P(T.founding, world)({ lineages, coda }), { hue: 185, title: 'The first lamp' });
  }

  // ---- speciation
  function traitNotes(s, parent) {
    let diet = null;
    const traits = [], dirs = [];
    if (parent) {
      const dd = s.diet - parent.diet;
      const h = hash(s.id, 11) % 2;
      if (dd > 0.3) diet = h ? 'has turned markedly more predatory than its parent' : 'has acquired a taste for flesh its ancestors lacked';
      else if (dd > 0.12) diet = h ? 'leans hungrier for flesh' : 'is a little more predatory than its parent';
      else if (dd < -0.3) diet = h ? 'has all but abandoned the hunt for gentler grazing' : 'has given up the chase for a life among the plankton';
      else if (dd < -0.12) diet = h ? 'is more peaceful, turning toward plankton' : 'is gentler than its parent, a grazer at heart';
      const a = s.founder?.traits, b = parent.founder?.traits;
      if (a && b) {
        const r = (k) => (b[k] ? a[k] / b[k] : 1);
        const cands = [
          [r('size'), ['larger in body', 'heavier-bodied', 'broad and stately'], ['smaller and more delicate', 'slighter of build', 'diminutive beside its parent']],
          [r('speed'), ['swifter', 'quicker in the water', 'built for the chase'], ['slower, more deliberate', 'a languid swimmer', 'unhurried']],
          [r('sense'), ['keener of sense', 'sharper-eyed', 'alert to the faintest stir'], ['dim-sensed by comparison', 'nearly blind', 'less watchful']],
          [r('glow'), ['brighter in its glow', 'lit like a lantern', 'gaudily luminous'], ['dimmer, almost secretive', 'shy of light', 'faintly lit']],
        ].filter(([v]) => Math.abs(v - 1) > 0.12).sort((x, y) => Math.abs(y[0] - 1) - Math.abs(x[0] - 1));
        for (const [v, up, down] of cands.slice(0, diet ? 1 : 2)) {
          const pool = v > 1 ? up : down;
          traits.push(pool[hash(s.id, traits.length + 7) % pool.length]);
          dirs.push(v > 1);
        }
      }
    }
    if (!diet && !traits.length) return { traits: 'To my eye it differs only in small particulars.', traitsLower: 'differs only in small particulars.' };
    const tr = traits.length === 2 && dirs[0] !== dirs[1] ? `${traits[0]}, yet ${traits[1]}` : list(traits);
    if (!diet) return { traits: `It is ${tr}.`, traitsLower: `is ${tr}.` };
    if (!tr) return { traits: `It ${diet}.`, traitsLower: `${diet}.` };
    return { traits: `It ${diet}, and is ${tr}.`, traitsLower: `${diet}, and is ${tr}.` };
  }

  function writeSpeciation(world, s, kind = 'speciation', late = false) {
    const parent = s.parentId != null ? world.species.get(s.parentId) : null;
    st.described.add(s.id);
    const ctx = { name: sp(s), parent: sp(parent), parentGenus: parent ? escapeHtml(parent.name.split(' ')[0]) : '', ...traitNotes(s, parent) };
    let text;
    if (kind === 'firstPredator') text = P(T.firstPredator, world)(ctx);
    else text = P(T.speciation, world)(ctx);
    if (late) text += P(T.speciationLate, world)({ firstSeen: `Tide ${tideOf(s.bornTick)}`, count: num(s.count) });
    add(world, kind === 'firstPredator' ? 'speciation' : kind, text, { hue: s.hue, speciesId: s.id, title: kind === 'firstPredator' ? 'The first hunter' : undefined });
  }

  function writeSpeciationMany(world, arr) {
    arr.sort((a, b) => b.peak - a.peak);
    const parts = arr.slice(0, 4).map((s) => {
      st.described.add(s.id);
      const p = world.species.get(s.parentId);
      return p ? `${sp(s)} (from ${sp(p)})` : sp(s);
    });
    if (arr.length > 4) parts.push(`${num(arr.length - 4)} others`);
    for (const s of arr) st.described.add(s.id);
    const parents = new Set(arr.map((s) => s.parentId));
    const ctx = { N: Num(arr.length), n: num(arr.length), names: list(parts), oneParent: parents.size === 1 ? sp(world.species.get(arr[0].parentId)) : null };
    const pool = ctx.oneParent ? T.radiation : T.speciationMany;
    add(world, 'speciation', P(pool, world)(ctx), { hue: arr[0].hue, speciesId: arr[0].id });
  }

  function writeImmigrants(world) {
    const list_ = st.immigrantsPending.splice(0);
    for (const s of list_) st.described.add(s.id);
    if (list_.length === 1) {
      const s = list_[0];
      add(world, 'immigration', P(T.immigrant, world)({ name: sp(s), role: roleOf(s.diet) }), { hue: s.hue, speciesId: s.id });
    } else {
      add(world, 'immigration', P(T.immigrantMany, world)({ names: listSpecies(list_, 5) }), { hue: list_[0].hue, speciesId: list_[0].id });
    }
  }

  // ---- extinction
  function flushExtinctions(world) {
    const buf = st.extBuf.splice(0);
    const notable = [];
    for (const s of buf) {
      if (s.peak >= NOTABLE_PEAK || st.described.has(s.id)) notable.push(s);
      else st.fleeting.push(s);
    }
    if (st.fleeting.length > 40) st.fleeting.splice(0, st.fleeting.length - 40);
    // Mass extinction: many lineages within one tide.
    const recent = st.extRecent.filter((s) => s.peak >= 3);
    if (recent.length >= MASS_COUNT && world.tick - st.lastMass > TIDE * 3) {
      st.lastMass = world.tick;
      const all = recent.slice().sort((a, b) => (st.mourned.has(a.id) - st.mourned.has(b.id)) || b.peak - a.peak);
      for (const s of all) st.mourned.add(s.id);
      const shown = new Set(all.map((s) => s.id));
      st.fleeting = st.fleeting.filter((s) => !shown.has(s.id));
      const n = recent.length;
      add(world, 'mass-extinction', P(T.mass, world)({ N: Num(n), n: num(n), names: listSpecies(all, 6) }),
        { hue: 350, title: 'A great dying', speciesId: all[0]?.id });
      return;
    }
    if (!notable.length) return;
    for (const s of notable) st.mourned.add(s.id);
    // Special elegies first.
    const rest = [];
    for (const s of notable) {
      const life = span(s.extinctTick - s.bornTick);
      const lifeSentence = `It lasted ${life}.`;
      const isPred = s.diet > 0.5;
      const anyPredLeft = aliveSpecies(world).some((o) => o.diet > 0.5);
      if (isPred && !anyPredLeft && s.peak >= 3) {
        add(world, 'extinction', P(T.lastPredator, world)({ name: sp(s), lifeSentence }), { hue: s.hue, speciesId: s.id, title: 'The last hunter' });
      } else if (s.peak >= st.maxPeak && s.peak >= 15) {
        add(world, 'extinction', P(T.greatest, world)({ name: sp(s), peak: s.peak, lifeSentence }), { hue: s.hue, speciesId: s.id, title: 'A giant falls' });
      } else rest.push(s);
    }
    if (rest.length >= 3) {
      rest.sort((a, b) => b.peak - a.peak);
      add(world, 'extinction', P(T.burst, world)({ N: Num(rest.length), n: num(rest.length), names: listSpecies(rest, 6) }),
        { hue: rest[0].hue, speciesId: rest[0].id });
    } else {
      for (const s of rest) {
        add(world, 'extinction', P(T.extinction, world)({ name: sp(s), life: span(s.extinctTick - s.bornTick), peak: num(s.peak), role: roleOf(s.diet) }),
          { hue: s.hue, speciesId: s.id });
      }
    }
  }

  function writeFleeting(world) {
    const list_ = st.fleeting.splice(0);
    let maxLife = 0;
    for (const s of list_) maxLife = Math.max(maxLife, s.extinctTick - s.bornTick);
    add(world, 'fleeting', P(T.fleeting, world)({ names: listSpecies(list_, 5), life: span(maxLife) }), { hue: 210, speciesId: list_[0].id });
  }

  // ---- milestones (checked on history samples)
  function checkMilestones(world) {
    const h = world.history;
    const cur = h[h.length - 1];
    if (!cur) return false;
    const pop = cur.population;
    const tick = world.tick;

    // Balance between predators and grazers (needs a few consistent samples).
    const predLead = cur.predators > cur.grazers;
    if (pop >= 12 && st.predRule !== null && predLead !== st.predRule) st.balanceStreak++;
    else st.balanceStreak = 0;
    if (st.predRule === null && pop >= 12) st.predRule = predLead;

    // Crash / boom over ~2 tides of history.
    const win = h.filter((s) => tick - s.tick <= TIDE * 2);
    let hi = 0, lo = Infinity;
    for (const s of win) { if (s.population > hi) hi = s.population; if (s.population < lo) lo = s.population; }

    if (hi >= 30 && pop < hi * 0.6 && tick - st.lastCrash > TIDE * 3) {
      st.lastCrash = tick;
      add(world, 'crash', P(T.crash, world)({ from: hi, to: pop, pct: Math.round((1 - pop / hi) * 100) }), { hue: 5, title: 'A crash' });
      return true;
    }
    if (st.balanceStreak >= 4) {
      st.predRule = predLead; st.balanceStreak = 0;
      const ctx = { pred: cur.predators, graz: cur.grazers };
      add(world, 'balance', P(predLead ? T.predatorsRule : T.grazersReturn, world)(ctx), { hue: predLead ? 355 : 160 });
      return true;
    }
    if (lo >= 20 && pop > lo * 1.6 && tick - st.lastBoom > TIDE * 3 && tick > TIDE) {
      st.lastBoom = tick;
      add(world, 'boom', P(T.boom, world)({ from: lo, to: pop }), { hue: 140 });
      return true;
    }
    // Dominant species.
    const top = mostNumerous(world);
    if (top && pop >= 20 && top.count >= pop * 0.5 && (st.dominant !== top.id || tick - st.dominantTick > TIDE * 6)) {
      st.dominant = top.id; st.dominantTick = tick;
      add(world, 'dominance', P(T.dominance, world)({ name: sp(top), pct: Math.round((top.count / pop) * 100), count: top.count, pop }),
        { hue: top.hue, speciesId: top.id });
      return true;
    }
    if (st.dominant !== null && top && top.count < pop * 0.4) st.dominant = null;
    // Population record (15% above the last recorded one).
    if (pop >= 80 && pop >= st.popMax && pop > st.popRecord * 1.15 && tick > TIDE && tick - st.lastRecord > TIDE * 1.5 && tick - st.lastBoom > TIDE) {
      st.popRecord = pop; st.lastRecord = tick;
      add(world, 'record', P(T.record, world)({ pop }), { hue: 175 });
      return true;
    }
    // Generation milestones.
    if (st.genIdx < GEN_MILESTONES.length) {
      let g = 0;
      for (const c of world.creatures) if (c.generation > g) g = c.generation;
      if (g >= GEN_MILESTONES[st.genIdx]) {
        let m = st.genIdx;
        while (m + 1 < GEN_MILESTONES.length && g >= GEN_MILESTONES[m + 1]) m++;
        st.genIdx = m + 1;
        const ctx = { gen: GEN_MILESTONES[m], most: top ? sp(top) : 'Nothing', speciesNow: Num(aliveSpecies(world).length) };
        add(world, 'generation', P(T.generation, world)(ctx), { hue: 45, speciesId: top?.id });
        return true;
      }
    }
    return false;
  }

  function context(world) {
    const top = mostNumerous(world);
    return { pop: world.creatures.length, speciesNow: num(aliveSpecies(world).length), most: top ? sp(top) : 'nothing' };
  }

  // Rewind: keep the journal up to the restored tick instead of starting over.
  function rewind(world) {
    if (!world) return;
    self.entries = self.entries.filter((e) => e.tick <= world.tick);
    st.world = world;
    st.lastTick = world.tick;
    st.lastEntryTick = self.entries.length ? self.entries[self.entries.length - 1].tick : 0;
    st.watch.clear(); st.extBuf.length = 0; st.cata = 0; st.cataExt.length = 0; st.immigrantsPending.length = 0;
    st.seasonPending = null;
    self.version++;
  }

  // ---- main entry point
  function observe(events, world) {
    if (!world) return;
    if (st.world !== world || world.tick < st.lastTick) {
      if (st.world) reset();
      st.world = world;
      st.popRecord = world.creatures.length;
    }
    st.lastTick = world.tick;
    const tick = world.tick;
    if (world.creatures.length > st.popMax) st.popMax = world.creatures.length;
    NAMES = st.names;
    for (let id = st.namedUpTo + 1; id <= world.totals.speciesEver; id++) {
      const s = world.species.get(id);
      if (!s) continue;
      const k = (st.nameCount.get(s.name) || 0) + 1;
      st.nameCount.set(s.name, k);
      st.names.set(id, k > 1 ? `${s.name} ${ROMAN[k] || k}` : s.name);
      st.namedUpTo = id;
    }

    if (!st.founded) { st.founded = true; writeFounding(world); }

    // 1. ingest events
    if (events) {
      for (const e of events) {
        switch (e.type) {
          case 'speciation': {
            const s = world.species.get(e.speciesId);
            if (!s) break;
            if (e.immigrant || e.designed) { st.immigrantsPending.push(s); break; }
            // Firsts are news as soon as they survive their infancy (3 individuals).
            const parent = world.species.get(s.parentId);
            const firstPred = !st.firstPredatorSeen && s.diet > 0.5 && parent && parent.diet <= 0.5;
            st.watch.set(s.id, { born: tick, first: firstPred ? 'predator' : !st.firstSpeciationSeen ? 'speciation' : null });
            break;
          }
          case 'extinction': {
            const s = world.species.get(e.speciesId);
            if (!s) break;
            st.watch.delete(s.id);
            st.extRecent.push(s);
            if (st.cata > 0 && tick - st.cataTick <= 2) { st.cataExt.push(s); break; }
            st.extBuf.push(s); st.extLastAdd = tick;
            break;
          }
          case 'death':
            // Anything that isn't a natural death (god powers: cataclysm, red tide, plague…)
            if (e.cause && e.cause !== 'starvation' && e.cause !== 'predation' && e.cause !== 'age') {
              st.cata++; st.cataTick = tick; st.cataCause = e.cause;
            }
            break;
          case 'bloom': st.blooms++; break;
          case 'season':
            if (e.name === 'Scarcity' || e.name === 'Bloom') st.seasonPending = e;
            break;
        }
      }
    }
    st.extRecent = st.extRecent.filter((s) => tick - s.extinctTick <= MASS_WINDOW);
    for (const s of world.species.values()) if (s.peak > st.maxPeak) st.maxPeak = s.peak;

    // 2. cataclysm aggregate (always written)
    if (st.cata > 0 && tick - st.cataTick > 3) {
      const ext = st.cataExt.splice(0).sort((a, b) => b.peak - a.peak);
      const extTxt = ext.length ? ` ${ext.length === 1 ? 'One lineage was' : `${Num(ext.length)} lineages were`} lost with them: ${listSpecies(ext, 5)}.` : '';
      const n = st.cata; st.cata = 0;
      st.lastCrash = tick; // the crash that follows is no separate news
      const cause = st.cataCause;
      const special = CAUSE_TEXT[cause];
      const text = special ? special({ N: n < 13 ? Num(n) : String(n), n: num(n) }) + extTxt
        : P(T.cataclysm, world)({ N: n < 13 ? Num(n) : String(n), n: num(n), ext: extTxt });
      add(world, 'cataclysm', text, { hue: cause === 'plague' ? 290 : 15, title: special ? (cause === 'plague' ? 'Plague' : 'Red tide') : 'Cataclysm' });
    }

    // 3. extinction bursts, once settled
    if (st.extBuf.length && (tick - st.extLastAdd >= EXT_SETTLE || st.extBuf.length >= 8)) flushExtinctions(world);

    // 4. watched new species that have taken hold (notable -> bypass rate limit, lightly spaced)
    const established = [];
    for (const [id, w] of st.watch) {
      const s = world.species.get(id);
      if (!s || s.extinctTick !== null || tick - w.born > TIDE * 2) { st.watch.delete(id); continue; }
      if (w.first === 'predator' && !st.firstPredatorSeen && s.peak >= 3) {
        st.firstPredatorSeen = st.firstSpeciationSeen = true;
        st.watch.delete(id);
        writeSpeciation(world, s, 'firstPredator');
      } else if (w.first === 'speciation' && !st.firstSpeciationSeen && s.peak >= 3) {
        st.firstSpeciationSeen = true;
        st.watch.delete(id);
        writeSpeciation(world, s);
      } else if (s.peak >= NOTABLE_PEAK) established.push(s);
    }
    if (established.length && tick - st.lastEntryTick >= 150) {
      for (const s of established) st.watch.delete(s.id);
      if (established.length === 1) {
        const s = established[0];
        writeSpeciation(world, s, 'speciation', tick - s.bornTick > TIDE * 0.5);
      } else writeSpeciationMany(world, established);
    }

    // 5. immigrants: the first wave is news; later ones wait for a free slot
    if (st.immigrantsPending.length && tick - st.lastEntryTick >= 90 &&
        (!st.immigrantSeen || free(world) || st.immigrantsPending.length >= 4)) {
      st.immigrantSeen = true;
      writeImmigrants(world);
    }

    // 5b. seasons: a short note when the lean or the plentiful season arrives
    if (st.seasonPending && free(world)) {
      const e = st.seasonPending; st.seasonPending = null;
      const arr = e.name === 'Scarcity' ? SEASON_LEAN : SEASON_FAT;
      const pop = world.creatures.length;
      add(world, 'season', P(arr, world)({ pop }), { hue: e.hue ?? (e.name === 'Scarcity' ? 215 : 150), title: e.name === 'Scarcity' ? 'The lean season' : 'The bloom season' });
      return;
    }

    // 6. milestones & filler on history ticks, when the journal has room
    const lastSample = world.history[world.history.length - 1];
    if (lastSample && lastSample.tick !== st.lastSample && free(world)) {
      st.lastSample = lastSample.tick;
      if (checkMilestones(world)) return;
      if (st.fleeting.length >= 5 && tick - st.lastFleeting > TIDE * 2) { st.lastFleeting = tick; writeFleeting(world); return; }
      if (tick - st.lastEntryTick > TIDE * 1.2 && st.blooms > 0) {
        st.blooms = 0;
        add(world, 'bloom', P(T.bloom, world)(context(world)), { hue: 150 });
        return;
      }
      if (tick - st.lastEntryTick > TIDE * 2 && tick - st.lastQuiet > TIDE * 2) {
        st.lastQuiet = tick;
        add(world, 'quiet', P(T.quiet, world)(context(world)), { hue: 200 });
      }
    }
  }

  reset();
  return self;
}
