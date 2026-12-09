// Writes gate/counts.json, the numbers on the edition picker. Run after either edition's data changes:
//
//   node gate/build-counts.mjs --35 ../dnd35-site/src/data/meta.json --5e ../dnd5e-db/dnd5e.db
//
// Both inputs are read-only. The 3.5 numbers come from the 3.5 site's exported meta.json (the gate
// never touches the 3.5 database); the 5e numbers from dnd5e.db (later from the 5e site's meta.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : null;
};
const out = new URL('./counts.json', import.meta.url);
const prev = JSON.parse(readFileSync(out, 'utf8'));

const meta35 = arg('--35');
if (meta35) {
  const m = JSON.parse(readFileSync(meta35, 'utf8'));
  const c = Object.fromEntries(m.sections.map((s) => [s.kind, s.count]));
  prev['3.5'] = {
    tag: 'Third edition, revised',
    rows: [
      ['Classes', c.class],
      ['Races', c.race],
      ['Feats', c.feat],
      ['Spells', c.spell],
      ['Psionic powers', c.power],
      ['Magic items', c.item],
      ['Equipment', c.equipment],
      ['Sources', m.sources.length],
    ],
    built: String(m.builtAt ?? '').slice(0, 10),
  };
}

const db5e = arg('--5e');
if (db5e) {
  const db = new DatabaseSync(db5e, { readOnly: true });
  const edition = db.prepare("SELECT v FROM meta WHERE k = 'edition'").get()?.v;
  if (edition !== '5e') throw new Error(`${db5e} is not a 5e database (meta.edition = ${edition})`);
  // Distinct names: an entry in both the 2014 and 2024 rules counts once.
  const n = (sql) => db.prepare(sql).get().n;
  const distinct = (t, where = '1') => n(`SELECT COUNT(DISTINCT lower(name)) AS n FROM ${t} WHERE ${where}`);
  prev['5e'] = {
    tag: 'Fifth edition · 2014 and 2024 rules',
    rows: [
      ['Classes', distinct('class')],
      ['Subclasses', distinct('subclass')],
      ['Species & races', distinct('species', 'parent_slug IS NULL')],
      ['Backgrounds', distinct('background')],
      ['Feats', distinct('feat')],
      ['Spells', distinct('spell')],
      ['Magic items', distinct('magic_item')],
      ['Sources', n('SELECT COUNT(DISTINCT source) AS n FROM (SELECT source FROM class UNION ALL SELECT source FROM subclass UNION ALL SELECT source FROM species UNION ALL SELECT source FROM background UNION ALL SELECT source FROM feat UNION ALL SELECT source FROM spell UNION ALL SELECT source FROM magic_item)')],
    ],
    built: String(db.prepare("SELECT v FROM meta WHERE k = 'built'").get()?.v ?? db.prepare("SELECT v FROM meta WHERE k = 'created'").get()?.v ?? '').slice(0, 10),
    note: 'Reference pages arrive with the next milestone.',
  };
}

writeFileSync(out, JSON.stringify(prev, null, 2) + '\n');
console.log(JSON.stringify(prev, null, 2));
