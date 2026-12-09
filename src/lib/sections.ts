// The single registry of the 5e Codex's content sections. Routing, nav, facets and the home page
// are derived from this. Each kind matches a file the exporter writes (scripts/export-data.mjs).

export type Kind =
  | 'class' | 'subclass' | 'class_option' | 'species' | 'background' | 'feat'
  | 'spell' | 'magic_item' | 'equipment' | 'monster' | 'rule' | 'condition';

export interface FacetDef {
  field: string;
  label: string;
  range?: boolean;
}
export interface Section {
  kind: Kind;
  icon: string;
  route: string;
  label: string; // plural
  singular: string;
  group: string;
  blurb: string;
  facets: FacetDef[]; // kind-specific; rules + provenance facets are added automatically
  defaultIncludeContent?: string[];
}

const f = (field: string, label: string): FacetDef => ({ field, label });

export const SECTIONS: Section[] = [
  { kind: 'class', icon: 'ti-shield-half', route: 'classes', label: 'Classes', singular: 'Class', group: 'Character', blurb: 'The classes, with level tables and every class feature.', facets: [f('hit_die', 'Hit die'), f('casting', 'Spellcasting'), f('primary', 'Primary ability')] },
  { kind: 'subclass', icon: 'ti-git-branch', route: 'subclasses', label: 'Subclasses', singular: 'Subclass', group: 'Character', blurb: 'Archetypes, colleges, domains, oaths, patrons and traditions.', facets: [f('class', 'Class'), f('damage', 'Damage'), f('theme', 'Theme')] },
  { kind: 'species', icon: 'ti-users-group', route: 'species', label: 'Species & Races', singular: 'Species', group: 'Character', blurb: 'Playable species (2024) and races (2014), with their subraces and book versions.', facets: [f('type', 'Kind'), f('size', 'Size'), f('darkvision', 'Darkvision'), f('theme', 'Theme')] },
  { kind: 'background', icon: 'ti-map-2', route: 'backgrounds', label: 'Backgrounds', singular: 'Background', group: 'Character', blurb: 'Backgrounds with their proficiencies and features.', facets: [f('theme', 'Theme')] },
  { kind: 'feat', icon: 'ti-award', route: 'feats', label: 'Feats', singular: 'Feat', group: 'Character', blurb: 'Every feat, with its prerequisite.', facets: [f('category', 'Category'), f('prereq', 'Prerequisite'), f('theme', 'Theme')] },
  { kind: 'class_option', icon: 'ti-list-details', route: 'class-options', label: 'Class Options', singular: 'Class Option', group: 'Character', blurb: 'Eldritch invocations, maneuvers, infusions and elemental disciplines.', facets: [f('type', 'Type'), f('class', 'Class'), f('theme', 'Theme')] },

  { kind: 'spell', icon: 'ti-sparkles', route: 'spells', label: 'Spells', singular: 'Spell', group: 'Magic', blurb: 'Spells, filterable by class, level and school.', facets: [f('level', 'Level'), f('school', 'School'), f('class', 'Class'), f('concentration', 'Concentration'), f('ritual', 'Ritual'), f('save', 'Saving throw'), f('damage', 'Damage'), f('condition', 'Condition'), f('attack', 'Attack roll'), f('theme', 'Theme')] },

  { kind: 'magic_item', icon: 'ti-diamond', route: 'magic-items', label: 'Magic Items', singular: 'Magic Item', group: 'Items', blurb: 'Magic items by type and rarity.', facets: [f('type', 'Type'), f('rarity', 'Rarity'), f('attunement', 'Attunement'), f('damage', 'Damage'), f('save', 'Saving throw'), f('condition', 'Condition'), f('theme', 'Theme')] },
  { kind: 'equipment', icon: 'ti-sword', route: 'equipment', label: 'Equipment', singular: 'Equipment', group: 'Items', blurb: 'Weapons, armor, tools, gear, mounts and poisons.', facets: [f('category', 'Category'), f('subcategory', 'Subcategory')] },

  { kind: 'monster', icon: 'ti-paw', route: 'monsters', label: 'Monsters', singular: 'Monster', group: 'Bestiary', blurb: 'SRD creatures with full stat blocks.', facets: [f('cr', 'Challenge'), f('type', 'Type'), f('size', 'Size'), f('damage', 'Damage dealt'), f('save', 'Saving throw'), f('condition', 'Condition')] },

  { kind: 'rule', icon: 'ti-book-2', route: 'rules', label: 'Rules', singular: 'Rule', group: 'Rules', blurb: 'Rules chapters and variant rules.', facets: [f('chapter', 'Chapter')] },
  { kind: 'condition', icon: 'ti-alert-triangle', route: 'conditions', label: 'Conditions', singular: 'Condition', group: 'Rules', blurb: 'Blinded, charmed, frightened and the rest.', facets: [] },
];

export const RULES_FACET: FacetDef = { field: 'rules', label: 'Rules' };
export const PROVENANCE_FACETS: FacetDef[] = [
  { field: 'content_type', label: 'Content type' },
  { field: 'source', label: 'Book / Source' },
];

export const GROUP_ORDER = ['Character', 'Magic', 'Items', 'Bestiary', 'Rules'];

const byKind = new Map(SECTIONS.map((s) => [s.kind, s]));
const byRoute = new Map(SECTIONS.map((s) => [s.route, s]));

export const sectionByKind = (k: string) => byKind.get(k as Kind);
export const sectionByRoute = (r: string) => byRoute.get(r);
export const allFacets = (s: Section): FacetDef[] => [RULES_FACET, ...s.facets, ...PROVENANCE_FACETS];
export const hrefFor = (kind: string, slug: string) => `/${byKind.get(kind as Kind)?.route ?? kind}/${slug}`;
export const routeMap: Record<string, string> = Object.fromEntries(SECTIONS.map((s) => [s.kind, s.route]));
export const labelMap: Record<string, string> = Object.fromEntries(SECTIONS.map((s) => [s.kind, s.singular]));

export function sectionsByGroup() {
  return GROUP_ORDER.map((group) => ({ group, sections: SECTIONS.filter((s) => s.group === group) }));
}

export const GROUP_COLOR: Record<string, string> = {
  Character: 'var(--color-wing-character)',
  Magic: 'var(--color-wing-magic)',
  Items: 'var(--color-wing-items)',
  Bestiary: 'var(--color-wing-divine)',
  Rules: 'var(--color-wing-rules)',
};
export const sectionCode = (kind: string) => String(SECTIONS.findIndex((s) => s.kind === kind) + 1).padStart(2, '0');
