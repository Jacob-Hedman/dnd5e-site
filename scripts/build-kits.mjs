// Builds src/data/kits.json: the starting equipment of each SRD class and background, the tool a 2024
// background lets you choose, and the languages of each 2014 SRD race, for the character sheet's
// "Starting equipment" and "Languages" choices.
//
//   node --no-warnings scripts/build-kits.mjs [path/to/dnd5e-db]     (default ../dnd5e-db)
//
// Reads the SRD source files dnd5e-db keeps under sources/srd/{2014,2024} (read-only); writes nothing there.
// Keys are the site's slugs: a 2014 entry keeps its SRD index (fighter), a 2024 entry ends in -2024.
//
// A kit is { fixed: Pick[], groups: { desc, options: { picks: Pick[] }[] }[] }: take every fixed pick, and one
// option from each group. A pick is { n, name, idx } (an item), { gp } (coins), { n, any: [category] } (any item of one
// of the equipment categories named, e.g. a martial weapon) or { n, oneOf: [{ name, idx }] } (one of a short list).
// export-data.mjs runs this too (it clears src/data first), passing the database path: its folder is the repo.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const arg = process.argv[2];
const ROOT = arg ? (arg.endsWith('.db') ? dirname(arg) : arg) : new URL('../../dnd5e-db', import.meta.url).pathname;
const read = (rs, f) => JSON.parse(readFileSync(`${ROOT}/sources/srd/${rs}/5e-SRD-${f}.json`, 'utf8'));
const slug = (idx, rs) => (rs === '2024' ? `${idx}-2024` : idx);

function picks(o) {
  if (!o) return [];
  switch (o.option_type) {
    case 'counted_reference':
      return [{ n: o.count ?? 1, name: o.of.name, idx: o.of.index }];
    case 'money':
      return [{ [o.unit ?? 'gp']: o.count }];
    case 'multiple':
      return o.items.flatMap(picks);
    case 'choice':
      return choice(o.choice);
    default:
      return [];
  }
}
function choice(c) {
  const f = c.from ?? {};
  if (f.option_set_type === 'equipment_category') return [{ n: c.choose ?? 1, any: [f.equipment_category.name], desc: c.desc ?? '' }];
  if (f.option_set_type === 'options_array') {
    const sub = f.options.flatMap(picks);
    // "Artisan's Tools or Musical Instrument": a choice between categories
    if (sub.length && sub.every((p) => p.any)) return [{ n: c.choose ?? 1, any: sub.flatMap((p) => p.any), desc: c.desc ?? '' }];
    const list = sub.filter((p) => p.name);
    return [{ n: c.choose ?? 1, oneOf: list.map((p) => ({ name: p.name, idx: p.idx, n: p.n })), desc: c.desc ?? '' }];
  }
  return [];
}
function kit(fixed, options) {
  const groups = (options ?? [])
    .filter((g) => g.type === 'equipment' || !g.type)
    .map((g) => {
      const f = g.from ?? {};
      if (f.option_set_type === 'options_array') return { desc: g.desc ?? '', options: f.options.map((o) => ({ picks: picks(o) })) };
      // "a holy symbol" with nothing else to choose between: one option holding the choice
      return { desc: g.desc ?? '', options: [{ picks: choice(g) }] };
    })
    .filter((g) => g.options.some((o) => o.picks.length));
  return { fixed: (fixed ?? []).map((e) => ({ n: e.quantity ?? 1, name: e.equipment.name, idx: e.equipment.index })), groups };
}

const out = { classes: {}, backgrounds: {}, languages: {} };
for (const rs of ['2014', '2024']) {
  for (const c of read(rs, 'Classes')) out.classes[slug(c.index, rs)] = kit(c.starting_equipment, c.starting_equipment_options);
  for (const b of read(rs, 'Backgrounds')) {
    const k = kit(b.starting_equipment, b.starting_equipment_options ?? b.equipment_options);
    const tc = (b.proficiency_choices ?? []).find((p) => /tool|gaming|instrument|artisan/i.test(p.desc ?? ''));
    const toolChoice = tc
      ? { desc: tc.desc, n: tc.choose ?? 1, from: (tc.from?.options ?? []).map((o) => (o.item?.name ?? '').replace(/^Tool:\s*/, '')).filter(Boolean) }
      : null;
    const WORDS = ['', 'One', 'Two', 'Three', 'Four'];
    const lc = b.language_options?.choose;
    const languages = lc ? `${WORDS[lc] ?? lc} of your choice` : null;
    out.backgrounds[slug(b.index, rs)] = { ...k, ...(toolChoice ? { toolChoice } : {}), ...(languages ? { languages } : {}) };
  }
}
for (const r of read('2014', 'Races'))
  out.languages[r.index] = { fixed: (r.languages ?? []).map((l) => l.name), choose: r.language_options?.choose ?? 0, desc: r.language_desc ?? '' };

// The SRD file leaves out the 2024 Bard's "Musical Instrument of your choice".
const bard = out.classes['bard-2024']?.groups[0]?.options[0]?.picks;
if (bard && !bard.some((p) => p.any)) bard.splice(2, 0, { n: 1, any: ['Musical Instruments'], desc: 'a Musical Instrument of your choice' });

writeFileSync(new URL('../src/data/kits.json', import.meta.url), `${JSON.stringify(out)}\n`);
console.log(`kits: ${Object.keys(out.classes).length} classes, ${Object.keys(out.backgrounds).length} backgrounds, ${Object.keys(out.languages).length} races`);
