// Procedural binomial names for species, e.g. "Velaria lucens".
const G_START = ['Vel', 'Lum', 'Abys', 'Noc', 'Thal', 'Cor', 'Pel', 'Bry', 'Squa', 'Med', 'Cten', 'Aur',
  'Sal', 'Phos', 'Hal', 'Nem', 'Bath', 'Cyan', 'Ori', 'Gla', 'Mar', 'Ser', 'Tet', 'Ves', 'Zo', 'Pyr', 'Ner'];
const G_MID = ['', '', 'a', 'i', 'o', 'e', 'u', 'ar', 'el', 'on', 'or', 'yn', 'ul'];
const G_END = ['ia', 'us', 'ella', 'ops', 'ax', 'ina', 'is', 'ora', 'ion', 'yx', 'ula', 'eus', 'ara', 'ix'];
const E_GRAZER = ['lucens', 'placida', 'errans', 'mollis', 'pallida', 'serena', 'velata', 'nitens', 'tenuis',
  'filata', 'gracilis', 'vagans', 'florens', 'lenta', 'aurea', 'caerulea'];
const E_PRED = ['vorax', 'rapax', 'ferox', 'dentata', 'acuta', 'insidians', 'umbrosa', 'nocturna', 'atra',
  'sanguinea', 'mordax', 'tenebrosa', 'avida', 'feroxa', 'saeva'];
const E_MID = ['varians', 'obscura', 'profunda', 'abyssalis', 'mutabilis', 'rara', 'minor', 'major', 'nova',
  'radiata', 'spectabilis', 'fulgens'];

export function speciesName(rng, diet, parentName) {
  // Daughter species often keep the parent genus, like real taxonomy.
  let genus;
  if (parentName && rng.chance(0.6)) {
    genus = parentName.split(' ')[0];
  } else {
    genus = rng.pick(G_START) + rng.pick(G_MID) + rng.pick(G_END);
  }
  const pool = diet > 0.6 ? E_PRED : diet < 0.4 ? E_GRAZER : E_MID;
  return `${genus} ${rng.pick(pool)}`;
}
