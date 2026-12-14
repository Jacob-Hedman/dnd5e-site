// /data/sheet-rules.json: what the character sheet needs from the 5e Codex to fill a sheet (classes with
// hit die, saves, casting and features by level; subclasses; species; backgrounds; feats; spells; weapons,
// armour and gear; magic items). Built from src/data at build time; the sheet loads it once.
import type { APIRoute } from 'astro';
import { loadFull } from '../../lib/data';
import kits from '../../data/kits.json';

// The whole text: the sheet shows it folded and unfolds it on a click; print shows all of it.
const plain = (html: string | null | undefined, cap = Infinity) => {
  const t = String(html ?? '')
    .replace(/<\/(p|li|h\d)>|<br\s*\/?>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{2,}/g, '\n')
    .trim();
  return t.length > cap ? `${t.slice(0, cap).replace(/\s+\S*$/, '')}…` : t;
};
// Some 2014 classes list one feature twice ("Spellcasting: Wizard" and "Spellcasting" with the same text): keep the first.
const feats = (fs: any[] | null | undefined) => {
  const seen = new Set<string>();
  return (fs ?? []).filter((f) => f.level != null).map((f) => ({ l: f.level, n: f.name, t: plain(f.html) })).filter((f) => {
    const k = `${f.l}|${f.n.replace(/:.*$/, '')}|${f.t}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
};

export const GET: APIRoute = () => {
  const classes = loadFull('class').map((c: any) => ({
    slug: c.slug, name: c.name, rs: c.rs, hit_die: c.hit_die, spellcasting: c.spellcasting, casting_ability: c.casting_ability,
    saves: c.saves, subclass_level: c.subclass_level, features: feats(c.features), build: c.build, kit: (kits.classes as any)[c.slug] ?? null,
    levels: (c.levels ?? []).map((l: any) => ({ c: l.cantrips, k: l.known, p: l.prepared, x: l.extra ?? {} })),
  }));
  const subclasses = loadFull('subclass').map((s: any) => ({ slug: s.slug, name: s.name, rs: s.rs, cls: s.cls?.slug ?? '', source: s.source, features: feats(s.features) }));
  const species = loadFull('species').map((s: any) => ({
    slug: s.slug, name: s.name, rs: s.rs, source: s.source, speed: s.speed, size: s.size, darkvision: s.darkvision, bonuses: s.bonuses,
    parent: s.parent?.slug ?? '', traits: (s.traits ?? []).map((t: any) => ({ n: t.name, t: plain(t.html) })), languages: (kits.languages as any)[s.slug] ?? null,
  }));
  const backgrounds = loadFull('background').map((b: any) => ({
    slug: b.slug, name: b.name, rs: b.rs, source: b.source, skills: b.skills, tools: b.tools, languages: b.languages ?? (kits.backgrounds as any)[b.slug]?.languages ?? null, ability_options: b.ability_options, feat: b.feat,
    equipment: b.equipment ?? null, kit: (kits.backgrounds as any)[b.slug] ?? null,
  }));
  const featList = loadFull('feat').map((f: any) => ({
    slug: f.slug, name: f.name, rs: f.rs, source: f.source, category: f.category, prerequisite: f.prerequisite, repeatable: !!f.repeatable, t: plain(f.html),
    ab: plain(f.html, 99999).match(/Increase (?:your|one)[^.]*\./i)?.[0] ?? '',
  }));
  const spells = loadFull('spell').map((s: any) => ({ slug: s.slug, name: s.name, rs: s.rs, level: s.level, school: s.school, classes: (s.classes ?? []).map((c: any) => c.slug), source: s.source }));
  const equipment = loadFull('equipment')
    .filter((e: any) => ['weapon', 'armor', 'shield', 'gear', 'tool'].includes(e.category))
    .map((e: any) => ({ slug: e.slug, name: e.name, rs: e.rs, category: e.category, subcategory: e.subcategory, weight: e.weight, cost: e.cost, armor_class: e.armor_class, damage: e.damage, properties: e.properties, mastery: e.mastery ?? null }));
  const magic = loadFull('magic_item').map((m: any) => ({ slug: m.slug, name: m.name, rs: m.rs, rarity: m.rarity, attunement: m.attunement, type: m.item_type }));
  const options = loadFull('class_option').map((o: any) => ({ slug: o.slug, name: o.name, rs: o.rs, type: o.type, cls: o.cls?.name ?? '', prerequisite: o.prerequisite, source: o.source, t: plain(o.html) }));
  return new Response(JSON.stringify({ classes, subclasses, species, backgrounds, feats: featList, spells, equipment, magic, options }), {
    headers: { 'Content-Type': 'application/json' },
  });
};
