// The 5e character sheet: its data shape and every number the sheet works out (pure functions, no DOM).
// Used by the sheet page (src/scripts/sheet5e.ts) and tested by tests/sheet5e.test.ts.
//
// Rules covered, 2014 (PHB) and 2024 (PHB 2024) where they differ:
//   ability modifiers, proficiency bonus by total level, saving throws, skills (proficiency, expertise,
//   Jack of All Trades), passive Perception / Investigation / Insight, initiative, armour class (armour,
//   shield, Unarmored Defense, Draconic Resilience, magic bonuses), hit points and hit dice, weapon and
//   spell attacks, spell save DC, spell slots (single class from the class table, multiclass from the
//   multiclass spellcaster table: half casters round down in 2014 except the Artificer, round up in 2024),
//   Pact Magic, carrying capacity, XP to the next level.
// Self-contained (no imports) so Node can run the tests on the .ts file directly.

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type Ab = (typeof ABILITIES)[number];
export const AB_NAME: Record<Ab, string> = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};

export const SKILLS: [key: string, name: string, ab: Ab][] = [
  ['acrobatics', 'Acrobatics', 'dex'], ['animal', 'Animal Handling', 'wis'], ['arcana', 'Arcana', 'int'],
  ['athletics', 'Athletics', 'str'], ['deception', 'Deception', 'cha'], ['history', 'History', 'int'],
  ['insight', 'Insight', 'wis'], ['intimidation', 'Intimidation', 'cha'], ['investigation', 'Investigation', 'int'],
  ['medicine', 'Medicine', 'wis'], ['nature', 'Nature', 'int'], ['perception', 'Perception', 'wis'],
  ['performance', 'Performance', 'cha'], ['persuasion', 'Persuasion', 'cha'], ['religion', 'Religion', 'int'],
  ['sleight', 'Sleight of Hand', 'dex'], ['stealth', 'Stealth', 'dex'], ['survival', 'Survival', 'wis'],
];
export const SKILL_BY_NAME: Record<string, string> = Object.fromEntries(SKILLS.map(([k, n]) => [n.toLowerCase(), k]));

export type Caster = 'none' | 'full' | 'half' | 'third' | 'pact';
export interface ClassEntry {
  slug: string; // Codex slug ('wizard', 'paladin-2024'), '' for a custom class
  name: string;
  levels: number;
  subclass: string;
  hitDie: number;
  caster: Caster;
  castAbility: Ab | '';
}
export type Prof = 0 | 1 | 2; // none, proficient, expertise
export interface Attack { name: string; ability: Ab | 'finesse' | 'spell'; prof: boolean; magic: number; misc: number; damage: string; type: string; addMod: boolean; notes: string }
export interface Spell { name: string; slug: string; level: number; cls: string; prepared: boolean; notes: string }
export interface Item { name: string; slug: string; kind: 'armor' | 'shield' | 'weapon' | 'gear' | 'magic'; qty: number; weight: number; equipped: boolean; ac: string; acBonus: number; attuned: boolean; notes: string }
export interface Feature { name: string; source: string; text: string; uses: string }

export interface Sheet {
  v: 1;
  ruleset: '2014' | '2024';
  header: { name: string; player: string; alignment: string; xp: number; size: string; age: string; appearance: string; campaign: string };
  species: { slug: string; name: string };
  background: { slug: string; name: string };
  classes: ClassEntry[];
  abilities: Record<Ab, { base: number; bonus: number }>;
  saves: Record<Ab, boolean>;
  saveMisc: number;
  skills: Record<string, Prof>;
  skillMisc: Record<string, number>;
  joat: boolean;
  combat: {
    speed: number; initMisc: number; acMisc: number; acOverride: number | null; hpMaxOverride: number | null; hpPerLevel: number;
    hp: number; tempHp: number; hitDiceSpent: Record<string, number>; deathOk: number; deathFail: number; inspiration: boolean; exhaustion: number;
  };
  attacks: Attack[];
  spells: Spell[];
  slotsUsed: number[];
  pactUsed: number;
  features: Feature[];
  profs: { armor: string; weapons: string; tools: string; languages: string };
  inventory: Item[];
  money: { cp: number; sp: number; ep: number; gp: number; pp: number };
  story: { personality: string; ideals: string; bonds: string; flaws: string; backstory: string; notes: string };
}

const n = (v: unknown, d = 0) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
};
const s = (v: unknown) => (v == null ? '' : String(v));
const nn = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export function newSheet(ruleset: '2014' | '2024' = '2024'): Sheet {
  return normalize({ v: 1, ruleset });
}

/** Any stored or imported object -> a complete sheet (missing fields filled, wrong types fixed). */
export function normalize(raw: any): Sheet {
  const r = raw && typeof raw === 'object' ? raw : {};
  const h = r.header ?? {};
  const c = r.combat ?? {};
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const abil = {} as Sheet['abilities'];
  const saves = {} as Sheet['saves'];
  for (const a of ABILITIES) {
    abil[a] = { base: n(r.abilities?.[a]?.base, 10), bonus: n(r.abilities?.[a]?.bonus) };
    saves[a] = !!r.saves?.[a];
  }
  const skills: Record<string, Prof> = {};
  const skillMisc: Record<string, number> = {};
  for (const [k] of SKILLS) {
    const p = n(r.skills?.[k]);
    skills[k] = (p === 2 ? 2 : p === 1 ? 1 : 0) as Prof;
    skillMisc[k] = n(r.skillMisc?.[k]);
  }
  const caster = (v: unknown): Caster => (['full', 'half', 'third', 'pact'].includes(v as string) ? (v as Caster) : 'none');
  const ab = (v: unknown): Ab | '' => ((ABILITIES as readonly string[]).includes(v as string) ? (v as Ab) : '');
  return {
    v: 1,
    ruleset: r.ruleset === '2014' ? '2014' : '2024',
    header: {
      name: s(h.name), player: s(h.player), alignment: s(h.alignment), xp: n(h.xp), size: s(h.size) || 'Medium',
      age: s(h.age), appearance: s(h.appearance), campaign: s(h.campaign),
    },
    species: { slug: s(r.species?.slug), name: s(r.species?.name) },
    background: { slug: s(r.background?.slug), name: s(r.background?.name) },
    classes: arr(r.classes).map((x: any) => ({
      slug: s(x?.slug), name: s(x?.name), levels: Math.max(0, Math.min(20, Math.trunc(n(x?.levels, 1)))), subclass: s(x?.subclass),
      hitDie: [6, 8, 10, 12].includes(n(x?.hitDie)) ? n(x?.hitDie) : 8, caster: caster(x?.caster), castAbility: ab(x?.castAbility),
    })),
    abilities: abil,
    saves,
    saveMisc: n(r.saveMisc),
    skills,
    skillMisc,
    joat: !!r.joat,
    combat: {
      speed: n(c.speed, 30), initMisc: n(c.initMisc), acMisc: n(c.acMisc), acOverride: nn(c.acOverride), hpMaxOverride: nn(c.hpMaxOverride),
      hpPerLevel: n(c.hpPerLevel), hp: n(c.hp), tempHp: n(c.tempHp),
      hitDiceSpent: Object.fromEntries(Object.entries(c.hitDiceSpent ?? {}).map(([k, v]) => [k, Math.max(0, n(v))])),
      deathOk: Math.max(0, Math.min(3, n(c.deathOk))), deathFail: Math.max(0, Math.min(3, n(c.deathFail))),
      inspiration: !!c.inspiration, exhaustion: Math.max(0, Math.min(6, n(c.exhaustion))),
    },
    attacks: arr(r.attacks).map((x: any) => ({
      name: s(x?.name), ability: (['finesse', 'spell', ...ABILITIES] as string[]).includes(x?.ability) ? x.ability : 'str',
      prof: x?.prof !== false, magic: n(x?.magic), misc: n(x?.misc), damage: s(x?.damage), type: s(x?.type), addMod: x?.addMod !== false, notes: s(x?.notes),
    })),
    spells: arr(r.spells).map((x: any) => ({
      name: s(x?.name), slug: s(x?.slug), level: Math.max(0, Math.min(9, Math.trunc(n(x?.level)))), cls: s(x?.cls), prepared: !!x?.prepared, notes: s(x?.notes),
    })),
    slotsUsed: Array.from({ length: 9 }, (_, i) => Math.max(0, n(r.slotsUsed?.[i]))),
    pactUsed: Math.max(0, n(r.pactUsed)),
    features: arr(r.features).map((x: any) => ({ name: s(x?.name), source: s(x?.source), text: s(x?.text), uses: s(x?.uses) })),
    profs: { armor: s(r.profs?.armor), weapons: s(r.profs?.weapons), tools: s(r.profs?.tools), languages: s(r.profs?.languages) },
    inventory: arr(r.inventory).map((x: any) => ({
      name: s(x?.name), slug: s(x?.slug), kind: ['armor', 'shield', 'weapon', 'gear', 'magic'].includes(x?.kind) ? x.kind : 'gear',
      qty: n(x?.qty, 1), weight: n(x?.weight), equipped: !!x?.equipped, ac: s(x?.ac), acBonus: n(x?.acBonus), attuned: !!x?.attuned, notes: s(x?.notes),
    })),
    money: { cp: n(r.money?.cp), sp: n(r.money?.sp), ep: n(r.money?.ep), gp: n(r.money?.gp), pp: n(r.money?.pp) },
    story: {
      personality: s(r.story?.personality), ideals: s(r.story?.ideals), bonds: s(r.story?.bonds), flaws: s(r.story?.flaws),
      backstory: s(r.story?.backstory), notes: s(r.story?.notes),
    },
  };
}

// ---------------------------------------------------------------------------------------------- rules

export const mod = (score: number) => Math.floor((score - 10) / 2);
export const profBonus = (level: number) => 2 + Math.floor((Math.max(1, Math.min(20, level)) - 1) / 4);
export const XP_LEVELS = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000];

/** Spell slots by spellcaster level (the full caster table; also the multiclass table). Index 0 = no slots. */
export const SLOT_TABLE: number[][] = [
  [],
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
const slots9 = (cl: number) => Array.from({ length: 9 }, (_, i) => SLOT_TABLE[Math.max(0, Math.min(20, cl))][i] ?? 0);

const baseSlug = (c: ClassEntry) => (c.slug || c.name.toLowerCase()).replace(/-2024$/, '');
const THIRD_SUB = /eldritch knight|arcane trickster/i;

/** How a class entry casts: its stored kind, or a third caster through its subclass. */
export function casterOf(c: ClassEntry): Caster {
  if (c.caster !== 'none') return c.caster;
  return THIRD_SUB.test(c.subclass) ? 'third' : 'none';
}
export function castAbilityOf(c: ClassEntry): Ab | '' {
  if (c.castAbility) return c.castAbility;
  return casterOf(c) === 'third' ? 'int' : '';
}

/** Spellcaster level a class adds on the multiclass table. */
function mcLevels(c: ClassEntry, ruleset: Sheet['ruleset']): number {
  const k = casterOf(c);
  if (k === 'full') return c.levels;
  if (k === 'half') return ruleset === '2024' || baseSlug(c) === 'artificer' ? Math.ceil(c.levels / 2) : Math.floor(c.levels / 2);
  if (k === 'third') return Math.floor(c.levels / 3);
  return 0;
}

/** A single class's own table, expressed on the full caster table. */
function singleLevels(c: ClassEntry, ruleset: Sheet['ruleset']): number {
  const k = casterOf(c);
  if (k === 'full') return c.levels;
  if (k === 'half') {
    const roundsUp = ruleset === '2024' || baseSlug(c) === 'artificer';
    return roundsUp ? Math.ceil(c.levels / 2) : c.levels < 2 ? 0 : Math.ceil(c.levels / 2);
  }
  if (k === 'third') return c.levels < 3 ? 0 : Math.ceil(c.levels / 3);
  return 0;
}

export function spellSlots(classes: ClassEntry[], ruleset: Sheet['ruleset']): { casterLevel: number; slots: number[]; multiclass: boolean } {
  const casters = classes.filter((c) => c.levels > 0 && ['full', 'half', 'third'].includes(casterOf(c)));
  if (casters.length === 0) return { casterLevel: 0, slots: slots9(0), multiclass: false };
  if (casters.length === 1) {
    const cl = singleLevels(casters[0], ruleset);
    return { casterLevel: cl, slots: slots9(cl), multiclass: false };
  }
  const cl = casters.reduce((t, c) => t + mcLevels(c, ruleset), 0);
  return { casterLevel: cl, slots: slots9(cl), multiclass: true };
}

export function pactMagic(level: number): { slots: number; level: number } | null {
  if (level < 1) return null;
  const slots = level >= 17 ? 4 : level >= 11 ? 3 : level >= 2 ? 2 : 1;
  const lv = level >= 9 ? 5 : Math.ceil(level / 2);
  return { slots, level: lv };
}

/** "14 + Dex (max 2)", "11 + Dex modifier", "16", "+2" -> its parts. */
export function parseAc(text: string): { base: number; dex: boolean; cap: number | null; plus: boolean } {
  const t = text.trim();
  const base = Number(/(\d+)/.exec(t)?.[1] ?? 0);
  return { base, dex: /dex/i.test(t), cap: /max\.?\s*(\d+)/i.test(t) ? Number(/max\.?\s*(\d+)/i.exec(t)![1]) : null, plus: /^\+/.test(t) };
}

const avgDie = (d: number) => d / 2 + 1;
const SIZE_CARRY: Record<string, number> = { tiny: 0.5, small: 1, medium: 1, large: 2, huge: 4, gargantuan: 8 };

export interface Derived {
  level: number;
  pb: number;
  scores: Record<Ab, number>;
  mods: Record<Ab, number>;
  saves: Record<Ab, number>;
  skills: Record<string, number>;
  passive: { perception: number; investigation: number; insight: number };
  init: number;
  ac: { total: number; from: string };
  hpMax: number;
  hitDice: { die: number; total: number; spent: number }[];
  attacks: { toHit: number; dmg: string }[];
  casting: { cls: string; ability: Ab; dc: number; attack: number }[];
  slots: number[];
  casterLevel: number;
  multiclassSlots: boolean;
  pact: { slots: number; level: number } | null;
  carry: { weight: number; capacity: number; push: number };
  xpNext: number | null;
  notes: string[];
}

export const signed = (x: number) => (x >= 0 ? `+${x}` : `${x}`);

export function derive(sh: Sheet): Derived {
  const notes: string[] = [];
  const level = Math.max(0, sh.classes.reduce((t, c) => t + c.levels, 0));
  const pb = profBonus(level || 1);
  const scores = {} as Record<Ab, number>;
  const mods = {} as Record<Ab, number>;
  for (const a of ABILITIES) {
    scores[a] = sh.abilities[a].base + sh.abilities[a].bonus;
    mods[a] = mod(scores[a]);
  }
  const saves = {} as Record<Ab, number>;
  for (const a of ABILITIES) saves[a] = mods[a] + (sh.saves[a] ? pb : 0) + sh.saveMisc;

  const half = Math.floor(pb / 2);
  const skills: Record<string, number> = {};
  for (const [k, , a] of SKILLS) {
    const p = sh.skills[k];
    skills[k] = mods[a] + (p === 2 ? pb * 2 : p === 1 ? pb : sh.joat ? half : 0) + (sh.skillMisc[k] ?? 0);
  }
  const passive = { perception: 10 + skills.perception, investigation: 10 + skills.investigation, insight: 10 + skills.insight };
  const init = mods.dex + sh.combat.initMisc + (sh.joat && sh.ruleset === '2014' ? half : 0);

  // Armour class: the best of worn armour or the unarmoured options, then shield and magic bonuses.
  const worn = sh.inventory.filter((i) => i.equipped);
  const armor = worn.find((i) => i.kind === 'armor' && parseAc(i.ac).base > 0);
  const shield = worn.find((i) => i.kind === 'shield');
  const has = (slug: string) => sh.classes.some((c) => c.levels > 0 && baseSlug(c) === slug);
  let base = 10 + mods.dex;
  let from = 'Unarmored';
  if (armor) {
    const p = parseAc(armor.ac);
    const dex = p.dex ? (p.cap === null ? mods.dex : Math.min(mods.dex, p.cap)) : 0;
    base = p.base + dex + armor.acBonus;
    from = armor.name || 'Armor';
  } else {
    const opts: [number, string][] = [[10 + mods.dex, 'Unarmored']];
    if (has('barbarian')) opts.push([10 + mods.dex + mods.con, 'Unarmored Defense']);
    if (has('monk') && !shield) opts.push([10 + mods.dex + mods.wis, 'Unarmored Defense']);
    // Draconic Resilience: 13 + Dex (2014), 10 + Dex + Cha (2024).
    for (const c of sh.classes) {
      if (baseSlug(c) !== 'sorcerer' || !/draconic/i.test(c.subclass)) continue;
      const is2024 = c.slug ? c.slug.endsWith('-2024') : sh.ruleset === '2024';
      opts.push([is2024 ? 10 + mods.dex + mods.cha : 13 + mods.dex, 'Draconic Resilience']);
    }
    [base, from] = opts.reduce((b, o) => (o[0] > b[0] ? o : b));
  }
  let total = base;
  if (shield) total += (parseAc(shield.ac).base || 2) + shield.acBonus;
  for (const i of worn) if (i !== armor && i !== shield && i.kind !== 'weapon') total += i.acBonus;
  total += sh.combat.acMisc;
  if (sh.combat.acOverride !== null) {
    total = sh.combat.acOverride;
    from = 'Set by hand';
  }

  // Hit points: the first class's die in full at level 1, the average after that.
  let hpAuto = 0;
  sh.classes.forEach((c, ci) => {
    for (let l = 1; l <= c.levels; l++) hpAuto += ci === 0 && l === 1 ? c.hitDie : avgDie(c.hitDie);
  });
  hpAuto += (mods.con + sh.combat.hpPerLevel) * level;
  const hpMax = sh.combat.hpMaxOverride ?? Math.max(level ? level : 0, hpAuto);
  const dice = new Map<number, number>();
  for (const c of sh.classes) if (c.levels > 0) dice.set(c.hitDie, (dice.get(c.hitDie) ?? 0) + c.levels);
  const hitDice = [...dice.entries()].sort((a, b) => b[0] - a[0]).map(([die, t]) => ({ die, total: t, spent: Math.min(t, sh.combat.hitDiceSpent[`d${die}`] ?? 0) }));

  // Spellcasting.
  const casting = sh.classes
    .filter((c) => c.levels > 0 && casterOf(c) !== 'none' && castAbilityOf(c))
    .map((c) => {
      const a = castAbilityOf(c) as Ab;
      return { cls: c.name, ability: a, dc: 8 + pb + mods[a], attack: pb + mods[a] };
    });
  const sl = spellSlots(sh.classes, sh.ruleset);
  const warlock = sh.classes.filter((c) => casterOf(c) === 'pact').reduce((t, c) => t + c.levels, 0);
  const pact = pactMagic(warlock);
  if (sl.multiclass) notes.push(`Multiclass spell slots: spellcaster level ${sl.casterLevel}.`);

  const spellAb = casting[0]?.ability;
  const attacks = sh.attacks.map((x) => {
    const a: Ab = x.ability === 'finesse' ? (mods.dex > mods.str ? 'dex' : 'str') : x.ability === 'spell' ? spellAb ?? 'int' : x.ability;
    const m = mods[a];
    const toHit = m + (x.prof ? pb : 0) + x.magic + x.misc;
    const add = (x.addMod ? m : 0) + x.magic;
    const dmg = x.damage ? `${x.damage}${add ? ` ${add > 0 ? '+' : '−'} ${Math.abs(add)}` : ''}${x.type ? ` ${x.type}` : ''}` : '';
    return { toHit, dmg };
  });

  const weight = sh.inventory.reduce((t, i) => t + i.qty * i.weight, 0);
  const capacity = scores.str * 15 * (SIZE_CARRY[sh.header.size.toLowerCase()] ?? 1);
  const xpNext = level >= 20 ? null : XP_LEVELS[Math.max(1, level)];
  if (level && sh.header.xp >= (XP_LEVELS[level] ?? Infinity)) notes.push('Enough XP for the next level.');
  if (weight > capacity) notes.push('Carrying more than your capacity.');

  return {
    level, pb, scores, mods, saves, skills, passive, init, ac: { total, from }, hpMax, hitDice, attacks, casting,
    slots: sl.slots, casterLevel: sl.casterLevel, multiclassSlots: sl.multiclass, pact,
    carry: { weight: Math.round(weight * 100) / 100, capacity, push: capacity * 2 }, xpNext, notes,
  };
}

/** What the class gives when it is added from the Codex (its rules entry, as the data files hold it). */
export function classFromCodex(c: { slug: string; name: string; hit_die?: number; spellcasting?: string; casting_ability?: string | null }, levels = 1): ClassEntry {
  const ab = (c.casting_ability ?? '').slice(0, 3).toLowerCase();
  return {
    slug: c.slug, name: c.name, levels, subclass: '', hitDie: c.hit_die ?? 8,
    caster: (['full', 'half', 'third', 'pact'].includes(c.spellcasting ?? '') ? c.spellcasting : 'none') as Caster,
    castAbility: ((ABILITIES as readonly string[]).includes(ab) ? ab : '') as Ab | '',
  };
}

/** Saving throw names ("Strength") -> keys. */
export const abOfName = (name: string): Ab | null => {
  const k = name.trim().slice(0, 3).toLowerCase();
  return (ABILITIES as readonly string[]).includes(k) ? (k as Ab) : null;
};

/** A weapon or armour entry from the Codex -> an inventory item (and, for a weapon, an attack). */
export function itemFromCodex(e: { slug: string; name: string; category?: string; subcategory?: string | null; weight?: number | null; armor_class?: string | null; damage?: string | null; properties?: string | null }): { item: Item; attack: Attack | null } {
  const kind: Item['kind'] = e.category === 'armor' ? 'armor' : e.category === 'shield' ? 'shield' : e.category === 'weapon' ? 'weapon' : 'gear';
  const item: Item = { name: e.name, slug: e.slug, kind, qty: 1, weight: Number(e.weight ?? 0) || 0, equipped: kind !== 'gear', ac: e.armor_class ?? '', acBonus: 0, attuned: false, notes: '' };
  if (kind !== 'weapon') return { item, attack: null };
  const props = e.properties ?? '';
  const ranged = /ranged/i.test(e.subcategory ?? '');
  const [dice, ...type] = (e.damage ?? '').split(/\s+/);
  const attack: Attack = {
    name: e.name, ability: /finesse/i.test(props) ? 'finesse' : ranged ? 'dex' : 'str', prof: true, magic: 0, misc: 0,
    damage: dice ?? '', type: type.join(' '), addMod: true, notes: props,
  };
  return { item, attack };
}
