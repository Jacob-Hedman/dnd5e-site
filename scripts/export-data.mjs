// Exports dnd5e.db (repo dnd5e-db) to the JSON the site is built from:
//
//   node --no-warnings scripts/export-data.mjs [path/to/dnd5e.db]     (default ../dnd5e-db/dnd5e.db)
//
//   src/data/<kind>.json          full records, read at build time for the detail pages
//   public/data/<kind>.index.json compact records for the browse pages (name, summary, facets)
//   public/data/search.json       every entry, for the global search
//   src/data/meta.json            counts, sources, build date
//
// The database is opened read-only and must say meta.edition = '5e': this site never reads 3.5 data.
// Both rulesets are exported. A 2014 entry keeps its slug; a 2024 entry gets "-2024" (fireball,
// fireball-2024), so the two never collide and a link always names the rules it means.
import { tagsFor, textOf } from './tags.mjs';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Marked } from 'marked';

const DB = process.argv[2] ?? new URL('../../dnd5e-db/dnd5e.db', import.meta.url).pathname;
const db = new DatabaseSync(DB, { readOnly: true });
const meta = Object.fromEntries(db.prepare('SELECT k, v FROM meta').all().map((r) => [r.k, r.v]));
if (meta.edition !== '5e') throw new Error(`${DB} is not a 5e database (meta.edition = ${meta.edition})`);

const SRC = new URL('../src/data/', import.meta.url);
const PUB = new URL('../public/data/', import.meta.url);
for (const d of [SRC, PUB]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// ---------------------------------------------------------------- markdown -> HTML
// The text is converted from the wiki and the SRD by dnd5e-db; it holds no HTML of its own, and any
// that slipped through is escaped, never passed on.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const marked = new Marked({ gfm: true, breaks: false });
marked.use({
  renderer: {
    html: ({ text }) => esc(text),
    link: ({ text }) => text, // no outbound links from imported text
    image: () => '',
    table(token) {
      // wrap tables so wide ones scroll on phones
      const head = token.header.map((c) => `<th>${this.parser.parseInline(c.tokens)}</th>`).join('');
      const body = token.rows.map((r) => `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join('')}</tr>`).join('');
      return `<div class="tbl"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
    },
    heading({ tokens, depth }) {
      const d = Math.min(6, depth + 1); // the page has the h1
      return `<h${d}>${this.parser.parseInline(tokens)}</h${d}>`;
    },
  },
});
const unhtml = (h) =>
  String(h ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const md = (s) => (s ? marked.parse(String(s)) : '');
const plain = (s, n = 160) => {
  const t = String(s ?? '')
    .replace(/[#*_`>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t;
};

// ---------------------------------------------------------------- helpers
const all = (sql, ...a) => db.prepare(sql).all(...a);
const url = (slug, rs) => (rs === '2024' ? `${slug}-2024` : slug);
const data = (r) => {
  try {
    return JSON.parse(r.data || '{}');
  } catch {
    return {};
  }
};
const ord = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
const ABIL = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const COPPER = [
  [100, 'gp'],
  [10, 'sp'],
  [1, 'cp'],
];
const money = (cp) => {
  if (cp == null) return null;
  for (const [n, u] of COPPER) if (cp % n === 0) return `${(cp / n).toLocaleString('en-US')} ${u}`;
  return `${cp} cp`;
};

/** The fields every record carries. */
const base = (r) => ({
  slug: url(r.slug, r.ruleset),
  dbslug: r.slug,
  name: r.name,
  rs: r.ruleset,
  source: r.source,
  content_type: r.content_type,
  license: r.license,
  origin: r.origin,
  source_url: r.source_url || null,
  also_in: data(r).also_in || null,
  html: md(r.text_md),
});

// name lookups for links between entries
const nameOf = {};
for (const t of ['class', 'subclass', 'species', 'spell', 'feat', 'background']) {
  nameOf[t] = new Map(all(`SELECT slug, ruleset, name FROM ${t}`).map((r) => [`${r.ruleset}:${r.slug}`, r.name]));
}
const ref = (t, slug, rs) => (slug && nameOf[t].has(`${rs}:${slug}`) ? { slug: url(slug, rs), name: nameOf[t].get(`${rs}:${slug}`) } : null);

// ---------------------------------------------------------------- per kind
const out = {}; // kind -> { full: [], index: [] }
// The browse index keeps the 3.5 Codex's shape (browse.ts and the search palette read it as is):
// { slug, name, kind, sub, desc, source, content_type, license, facets: { field: [values] }, cl? }.
const RULES_LABEL = { 2014: '2014 rules', 2024: '2024 rules' };
// Derived tags (scripts/tags.mjs): which of them each kind files under, as browse filters and on its page.
const TAGGED = {
  spell: ['theme', 'damage', 'save', 'condition', 'attack'],
  magic_item: ['theme', 'damage', 'save', 'condition'],
  monster: ['damage', 'save', 'condition'],
  feat: ['theme'],
  class_option: ['theme'],
  subclass: ['theme', 'damage'],
  species: ['theme'],
  background: ['theme'],
};
// Every piece of HTML in a record (body, higher levels, traits, features, actions …).
const htmlOf = (v, depth = 0) =>
  depth > 3 || v == null ? '' : typeof v === 'string' ? '' : Array.isArray(v) ? v.map((x) => htmlOf(x, depth + 1)).join(' ')
    : Object.entries(v).map(([k, x]) => (typeof x === 'string' && (k === 'html' || k === 'higher') ? x : typeof x === 'object' ? htmlOf(x, depth + 1) : '')).join(' ');
const put = (kind, full, index) => {
  if (TAGGED[kind]) {
    const tags = tagsFor(kind, full.name, textOf(htmlOf(full)));
    full.tags = Object.fromEntries(TAGGED[kind].map((f) => [f, tags[f]]).filter(([, v]) => v.length));
    for (const [f, v] of Object.entries(full.tags)) index[f] = v;
  }
  (out[kind] ??= { full: [], index: [] }).full.push({ kind, ...full });
  const { sub, desc, cl, ...fields } = index;
  const facets = { rules: [RULES_LABEL[full.rs]] };
  for (const [k, v] of Object.entries(fields)) {
    const vals = (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== '').map(String);
    if (vals.length) facets[k] = vals;
  }
  facets.content_type = [full.content_type];
  facets.source = [full.source];
  facets.license = [full.license];
  out[kind].index.push({
    id: out[kind].index.length + 1,
    slug: full.slug,
    name: full.name,
    kind,
    rs: full.rs,
    sub: sub || null,
    desc: desc ?? plain(unhtml(full.html), 150),
    source: full.source,
    content_type: full.content_type,
    license: full.license,
    facets,
    ...(cl ? { cl } : {}),
  });
};


// What a class grants when a character takes it (the sheet's level-up): proficiencies, the skill choice,
// and the multiclass prerequisites and proficiencies. The Artificer has no structured data in the DB.
const SKILL_NAMES = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation', 'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5 };
function skillChoice(lines) {
  for (const t of lines ?? []) {
    const m = /choose\s+(any\s+)?(\d|one|two|three|four|five)\b/i.exec(t);
    if (!m) continue;
    const n = NUMW[m[2].toLowerCase()] ?? Number(m[2]);
    const from = SKILL_NAMES.filter((s) => t.includes(s));
    if (from.length || m[1]) return { n, from: from.length ? from : SKILL_NAMES };
  }
  return null;
}
const ARTIFICER = {
  profs: ['Light Armor', 'Medium Armor', 'Shields', 'Simple Weapons', "Thieves' Tools", "Tinker's Tools"],
  skills: { n: 2, from: ['Arcana', 'History', 'Investigation', 'Medicine', 'Nature', 'Perception', 'Sleight of Hand'] },
  other: ["One type of artisan's tools of your choice"],
  mc: { req: [['int', 13]], any: false, profs: ['Light Armor', 'Medium Armor', 'Shields', "Thieves' Tools", "Tinker's Tools"], skills: null },
};
function classBuild(r) {
  if (r.slug === 'artificer') return ARTIFICER;
  const d = JSON.parse(r.data || '{}');
  const profs = (d.proficiencies ?? []).filter((p) => !/^Saving Throw/i.test(p)).map((p) => p.replace(/^Tool:\s*/, ''));
  const choices = (d.proficiency_choices ?? []).map((t) => t.replace(/â€™/g, '’'));
  const skills = skillChoice(choices);
  const other = choices.filter((t) => skillChoice([t]) === null || /tool|instrument/i.test(t));
  const m = d.multiclassing ?? {};
  const pairs = (l) => (l ?? []).map((x) => [x.ability_score?.index, x.minimum_score]).filter((x) => x[0]);
  const both = m.prerequisites && m.prerequisite_options;
  const req = pairs(m.prerequisites ?? m.prerequisite_options?.from?.options);
  // Blood Hunter: INT 13 and (STR or DEX 13).
  const alt = both ? pairs(m.prerequisite_options.from.options) : undefined;
  const mcSkills = (m.proficiency_choices ?? []).filter((c) => (c.from?.options ?? []).some((o) => /^Skill:/.test(o.item?.name ?? '')));
  return {
    profs,
    skills,
    other,
    mc: {
      req,
      any: !both && !!m.prerequisite_options,
      ...(alt ? { alt } : {}),
      profs: (m.proficiencies ?? []).map((p) => p.name.replace(/^Tool:\s*/, '')),
      skills: mcSkills.length ? { n: mcSkills[0].choose, from: mcSkills[0].from.options.map((o) => o.item.name.replace(/^Skill:\s*/, '')) } : null,
    },
  };
}

// classes
for (const r of all('SELECT * FROM class ORDER BY name, ruleset')) {
  const levels = all('SELECT * FROM class_level WHERE class_slug = ? AND ruleset = ? ORDER BY level', r.slug, r.ruleset).map((l) => ({
    level: l.level,
    pb: l.prof_bonus,
    features: l.features,
    cantrips: l.cantrips_known,
    known: l.spells_known,
    prepared: l.prepared,
    slots: l.slots ? JSON.parse(l.slots) : null,
    pact: l.pact_slots ? { slots: l.pact_slots, level: l.pact_slot_level } : null,
    extra: JSON.parse(l.class_specific || '{}'),
  }));
  const features = all(
    'SELECT name, level, text_md, source FROM class_feature WHERE class_slug = ? AND ruleset = ? AND subclass_slug IS NULL ORDER BY level, id',
    r.slug,
    r.ruleset,
  ).map((f) => ({ name: f.name, level: f.level, html: md(f.text_md) }));
  const subclasses = all('SELECT slug, name, source, content_type FROM subclass WHERE class_slug = ? AND ruleset = ? ORDER BY name', r.slug, r.ruleset).map(
    (s) => ({ slug: url(s.slug, r.ruleset), name: s.name, source: s.source, ct: s.content_type }),
  );
  const saves = (r.saving_throws || '').split(',').filter(Boolean).map((a) => ABIL[a] ?? a);
  const full = {
    ...base(r),
    hit_die: r.hit_die,
    primary: r.primary_ability,
    saves,
    spellcasting: r.spellcasting,
    casting_ability: ABIL[r.casting_ability] ?? null,
    subclass_level: r.subclass_level,
    levels,
    features,
    subclasses,
    build: classBuild(r),
  };
  put('class', full, {
    sub: [`d${r.hit_die}`, r.primary_ability, r.spellcasting && r.spellcasting !== 'none' ? `${r.spellcasting} caster` : null].filter(Boolean).join(' · '),
    hit_die: r.hit_die ? `d${r.hit_die}` : null,
    casting: r.spellcasting && r.spellcasting !== 'none' ? cap(r.spellcasting) : 'None',
    primary: r.primary_ability,
  });
}

// subclasses
for (const r of all('SELECT * FROM subclass ORDER BY name, ruleset')) {
  const features = all('SELECT name, level, text_md FROM class_feature WHERE subclass_slug = ? AND ruleset = ? ORDER BY level, id', r.slug, r.ruleset).map(
    (f) => ({ name: f.name, level: f.level, html: md(f.text_md) }),
  );
  const cls = ref('class', r.class_slug, r.ruleset);
  put('subclass', { ...base(r), cls, flavor: r.flavor, features }, { sub: cls?.name ?? r.class_slug, class: cls?.name ?? r.class_slug });
}

// class options (invocations, maneuvers, infusions, disciplines, fighting styles, metamagic, runes…)
const OPTION_LABEL = { invocation: 'Eldritch Invocation', maneuver: 'Battle Master Maneuver', infusion: 'Artificer Infusion', 'elemental-discipline': 'Elemental Discipline', 'fighting-style': 'Fighting Style', metamagic: 'Metamagic', rune: 'Rune' };
for (const r of all('SELECT * FROM class_option ORDER BY name, ruleset')) {
  const cls = ref('class', r.class_slug, r.ruleset);
  const type = OPTION_LABEL[r.kind] ?? r.kind;
  put('class_option', { ...base(r), type, cls, prerequisite: r.prerequisite, level_min: r.level_min }, { sub: [type, r.prerequisite].filter(Boolean).join(' · '), type, class: cls?.name ?? null });
}

// species
for (const r of all('SELECT * FROM species ORDER BY name, ruleset')) {
  const traits = all('SELECT name, text_md FROM species_trait WHERE species_slug = ? AND ruleset = ? ORDER BY ord', r.slug, r.ruleset).map((t) => ({
    name: t.name,
    html: md(t.text_md),
  }));
  const subraces = all('SELECT slug, name, source FROM species WHERE parent_slug = ? AND ruleset = ? ORDER BY name', r.slug, r.ruleset).map((s) => ({
    slug: url(s.slug, r.ruleset),
    name: s.name,
    source: s.source,
  }));
  const bonuses = (r.ability_bonuses || '')
    .split(',')
    .filter(Boolean)
    .map((b) => {
      const [a, n] = b.split('+');
      return a === 'any' ? `any +${n}` : `${(ABIL[a] ?? a).slice(0, 3)} +${n}`;
    });
  const parent = ref('species', r.parent_slug, r.ruleset);
  // The same species from other books ("Tabaxi" and "Tabaxi (VGM)")
  const baseName = r.name.replace(/\s*\([^)]*\)$/, '');
  const versions = all("SELECT slug, name, source FROM species WHERE ruleset = ? AND slug != ? AND (name = ? OR name LIKE ? || ' (%')", r.ruleset, r.slug, baseName, baseName).map(
    (s) => ({ slug: url(s.slug, r.ruleset), name: s.name, source: s.source }),
  );
  put(
    'species',
    { ...base(r), parent, subraces, versions, traits, creature_type: r.creature_type, size: r.size, speed: r.speed, bonuses, darkvision: r.darkvision },
    {
      sub: [parent ? `${parent.name} subrace` : null, r.size, r.speed ? `${r.speed} ft.` : null, bonuses.join(', ') || null].filter(Boolean).join(' · '),
      size: r.size,
      type: parent ? 'Subrace / variant' : 'Race',
      darkvision: r.darkvision ? `${r.darkvision} ft.` : 'None',
    },
  );
}

// backgrounds
for (const r of all('SELECT * FROM background ORDER BY name, ruleset')) {
  put(
    'background',
    {
      ...base(r), skills: r.skills, tools: r.tools, languages: r.languages, ability_options: r.ability_options, feat: r.feat,
      // Starting equipment as written: the 2024 "Choose A or B: (A) …; or (B) 50 GP", or the 2014 "Equipment:" line.
      equipment: data(r).equipment_options?.[0]?.desc ?? (String(r.text_md ?? '').match(/\*\*Equipment:?\*\*:?\s*([^\n]+)/i)?.[1] ?? null),
    },
    { sub: [r.skills, r.feat ? `Feat: ${r.feat}` : null].filter(Boolean).join(' · ') },
  );
}

// feats
for (const r of all('SELECT * FROM feat ORDER BY name, ruleset')) {
  put(
    'feat',
    { ...base(r), category: r.category, prerequisite: r.prerequisite, repeatable: !!r.repeatable },
    { sub: r.prerequisite ? `Prerequisite: ${r.prerequisite}` : plain(r.text_md, 90), category: r.category ? cap(r.category) : null, prereq: r.prerequisite ? 'Yes' : 'None' },
  );
}

// spells
const spellClasses = new Map();
for (const l of all('SELECT spell_slug, ruleset, class_slug FROM spell_list WHERE subclass_slug IS NULL ORDER BY class_slug')) {
  const k = `${l.ruleset}:${l.spell_slug}`;
  if (!spellClasses.has(k)) spellClasses.set(k, []);
  const c = ref('class', l.class_slug, l.ruleset);
  if (c && !spellClasses.get(k).some((x) => x.slug === c.slug)) spellClasses.get(k).push(c);
}
for (const r of all('SELECT * FROM spell ORDER BY name, ruleset')) {
  const classes = spellClasses.get(`${r.ruleset}:${r.slug}`) ?? [];
  const lvl = r.level === 0 ? `${r.school ?? ''} cantrip`.trim() : `${ord(r.level)}-level ${(r.school ?? '').toLowerCase()}`.trim();
  put(
    'spell',
    {
      ...base(r),
      level: r.level,
      school: r.school,
      line: lvl + (r.ritual ? ' (ritual)' : ''),
      casting_time: r.casting_time,
      range: r.range,
      components: r.components,
      material: r.material,
      duration: r.duration,
      concentration: !!r.concentration,
      ritual: !!r.ritual,
      higher: r.higher_levels ? md(r.higher_levels) : null,
      classes,
    },
    {
      sub: `${lvl}${r.concentration ? ' · concentration' : ''}${r.ritual ? ' · ritual' : ''}`,
      level: r.level === 0 ? 'Cantrip' : String(r.level),
      school: r.school,
      class: classes.map((c) => c.name),
      cl: Object.fromEntries(classes.map((c) => [c.name, r.level])),
      concentration: r.concentration ? 'Yes' : 'No',
      ritual: r.ritual ? 'Yes' : 'No',
    },
  );
}

// equipment
for (const r of all('SELECT * FROM equipment ORDER BY name, ruleset')) {
  const cost = money(r.cost_cp);
  put(
    'equipment',
    {
      ...base(r),
      category: r.category,
      subcategory: r.subcategory,
      cost,
      weight: r.weight_lb,
      damage: r.damage ? `${r.damage}${r.damage_type ? ` ${r.damage_type.toLowerCase()}` : ''}` : null,
      properties: r.properties,
      mastery: r.mastery,
      armor_class: r.armor_class,
      str_req: r.str_req,
      stealth_disadvantage: !!r.stealth_disadvantage,
    },
    {
      sub: [r.subcategory ?? cap(r.category), cost, r.damage ? `${r.damage} ${r.damage_type ?? ''}`.trim() : null, r.armor_class ? `AC ${r.armor_class}` : null].filter(Boolean).join(' · '),
      category: cap(r.category),
      subcategory: r.subcategory,
    },
  );
}

// magic items
// "Wondrous Items" -> "Wondrous item", "Weapons" -> "Weapon" (some wiki pages use the plural).
const itemType = (s) =>
  s
    ? s
        .replace(/^wondrous items?\b/i, 'Wondrous item')
        .replace(/^(weapon|ring|rod|staff|wand|potion|scroll|armor)s\b/i, (m, a) => cap(a.toLowerCase()))
        .replace(/^staves\b/i, 'Staff')
    : s;
// The first line of most item texts repeats the type and rarity ("Wondrous item, uncommon (requires attunement)").
const TYPE_LINE = /^<p>(?:<em>)?(?:wondrous|weapon|armou?r|ring|rod|staff|wand|potion|scroll|ammunition)[^<]{0,140}?(?:common|uncommon|rare|legendary|artifact|varies|rarity)[^<]{0,80}(?:<\/em>)?<\/p>\s*/i;
for (const r0 of all('SELECT * FROM magic_item ORDER BY name, ruleset')) {
  const r = { ...r0, item_type: itemType(r0.item_type) };
  const att = r.attunement ? `requires attunement${r.attunement_by ? ` ${r.attunement_by}` : ''}` : null;
  const b = base(r);
  b.html = b.html.replace(TYPE_LINE, '');
  put(
    'magic_item',
    { ...b, item_type: r.item_type, rarity: r.rarity, attunement: att },
    {
      sub: [r.item_type, r.rarity, att].filter(Boolean).join(', '),
      type: r.item_type ? cap(r.item_type.replace(/\s*\(.*$/, '')) : null,
      rarity: r.rarity ? cap(r.rarity) : null,
      attunement: r.attunement ? 'Yes' : 'No',
    },
  );
}

// conditions, rules
for (const r of all('SELECT * FROM condition ORDER BY name, ruleset')) put('condition', base(r), { sub: plain(r.text_md, 110) });
for (const r of all('SELECT * FROM rule ORDER BY chapter, ord, name, ruleset')) put('rule', { ...base(r), chapter: r.chapter }, { sub: r.chapter, chapter: r.chapter });

// monsters: the stat block is built from the SRD's structured data
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
const mod = (s) => Math.floor((s - 10) / 2);
const CR_XP = { 0: 10, 0.125: 25, 0.25: 50, 0.5: 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900, 11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000, 21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000, 28: 120000, 29: 135000, 30: 155000 };
const crText = (cr) => (cr === 0.125 ? '1/8' : cr === 0.25 ? '1/4' : cr === 0.5 ? '1/2' : String(cr));
for (const r of all('SELECT * FROM monster ORDER BY name, ruleset')) {
  const d = data(r);
  const scores = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'].map((k) => ({ k: k.slice(0, 3).toUpperCase(), v: d[k], m: signed(mod(d[k] ?? 10)) }));
  // Walking speed first, as in a printed stat block ("40 ft., climb 40 ft., fly 80 ft.").
  const SPEED_ORDER = ['walk', 'burrow', 'climb', 'fly', 'swim', 'hover'];
  const speed = Object.entries(d.speed ?? {})
    .sort(([a], [b]) => (SPEED_ORDER.indexOf(a) + 99) % 99 - (SPEED_ORDER.indexOf(b) + 99) % 99)
    .map(([k, v]) => (k === 'walk' ? v : k === 'hover' ? 'hover' : `${k} ${v}`))
    .join(', ');
  const profs = (d.proficiencies ?? []).map((p) => ({ name: p.proficiency?.name ?? '', v: p.value }));
  const saves = profs.filter((p) => p.name.startsWith('Saving Throw')).map((p) => `${p.name.split(': ')[1]} ${signed(p.v)}`).join(', ');
  const skills = profs.filter((p) => p.name.startsWith('Skill')).map((p) => `${p.name.split(': ')[1]} ${signed(p.v)}`).join(', ');
  const list = (a) => (a ?? []).map((x) => (typeof x === 'string' ? x : x.name ?? x.index)).join(', ');
  const senses = Object.entries(d.senses ?? {})
    .map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`)
    .join(', ');
  const ac = (d.armor_class ?? []).map((a) => `${a.value}${a.armor ? ` (${a.armor.map((x) => x.name.toLowerCase()).join(', ')})` : a.type && a.type !== 'dex' ? ` (${a.type} armor)` : ''}`).join(', ');
  const block = (arr) => (arr ?? []).map((a) => ({ name: a.name + (a.usage?.type === 'per day' ? ` (${a.usage.times}/Day)` : a.usage?.type === 'recharge on roll' ? ` (Recharge ${a.usage.min_value}–6)` : ''), html: md(a.desc) }));
  const cr = d.challenge_rating ?? null;
  put(
    'monster',
    {
      ...base(r),
      line: `${r.size ?? ''} ${r.creature_type ?? ''}${d.subtype ? ` (${d.subtype})` : ''}, ${r.alignment ?? ''}`.trim(),
      ac,
      hp: d.hit_points != null ? `${d.hit_points}${d.hit_points_roll || d.hit_dice ? ` (${d.hit_points_roll ?? d.hit_dice})` : ''}` : null,
      speed,
      scores,
      saves,
      skills,
      vulnerable: list(d.damage_vulnerabilities),
      resist: list(d.damage_resistances),
      immune: list(d.damage_immunities),
      cond_immune: list(d.condition_immunities),
      senses,
      languages: d.languages || '—',
      cr: cr == null ? null : `${crText(cr)} (${(d.xp ?? CR_XP[cr] ?? 0).toLocaleString('en-US')} XP)`,
      pb: d.proficiency_bonus ? signed(d.proficiency_bonus) : null,
      traits: block(d.special_abilities),
      actions: block(d.actions),
      bonus_actions: block(d.bonus_actions),
      reactions: block(d.reactions),
      legendary: block(d.legendary_actions),
    },
    {
      sub: `${r.size ?? ''} ${r.creature_type ?? ''} · CR ${cr == null ? '?' : crText(cr)}`.trim(),
      cr: cr == null ? null : crText(cr),
      type: r.creature_type ? cap(r.creature_type) : null,
      size: r.size,
    },
  );
}

// ---------------------------------------------------------------- write
const search = [];
const sections = [];
const facetsOut = {};
// Search ranking: the core books and the SRD first, then other official books, then the rest.
const CORE = /^(SRD 5|Player's Handbook|Dungeon Master's Guide|Xanathar's|Tasha's|Monster Manual)/;
const prominence = (r) => (CORE.test(r.source) ? 5 : r.content_type === 'official' ? 4 : 2);
for (const [kind, { full, index }] of Object.entries(out)) {
  const seen = new Set();
  for (const r of full) {
    if (seen.has(r.slug)) throw new Error(`${kind}: duplicate URL slug ${r.slug}`);
    seen.add(r.slug);
  }
  writeFileSync(new URL(`${kind}.json`, SRC), JSON.stringify(full));
  writeFileSync(new URL(`${kind}.index.json`, PUB), JSON.stringify(index));
  for (const r of index)
    search.push({ n: r.name, k: kind, s: r.slug, b: [r.rs === '2024' ? '2024' : null, r.sub].filter(Boolean).join(' · '), p: prominence(r) });
  facetsOut[kind] = {};
  for (const r of index) for (const [f, vals] of Object.entries(r.facets)) if (!['source', 'license', 'content_type'].includes(f)) for (const v of vals) (facetsOut[kind][f] ??= new Set()).add(v);
  for (const f in facetsOut[kind]) facetsOut[kind][f] = [...facetsOut[kind][f]].sort();
  sections.push({ kind, count: full.length, r2014: full.filter((r) => r.rs === '2014').length, r2024: full.filter((r) => r.rs === '2024').length });
}
writeFileSync(new URL('search.json', PUB), JSON.stringify(search));
writeFileSync(new URL('search-facets.json', PUB), JSON.stringify(facetsOut));
const sources = [...new Set(Object.values(out).flatMap((o) => o.full.map((r) => r.source)))].sort();
writeFileSync(
  new URL('meta.json', SRC),
  JSON.stringify({ edition: '5e', builtAt: new Date().toISOString(), db: meta.created ?? null, sections, sources }, null, 1),
);
console.log(sections.map((s) => `${s.kind.padEnd(13)} ${String(s.count).padStart(5)}  (2014 ${s.r2014}, 2024 ${s.r2024})`).join('\n'));
console.log(`${search.length} entries, ${sources.length} sources`);

// Starting equipment, background tool choices and 2014 race languages from the SRD source files (src/data/kits.json).
process.argv[2] = DB;
await import('./build-kits.mjs');
