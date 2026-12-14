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
  /** Hit points rolled at each level of this class (index = class level − 1); 0 = take the average. */
  hp: number[];
}
export type Prof = 0 | 1 | 2; // none, proficient, expertise
/** `extra`: extra damage on every hit, e.g. "2d6 fire" or "1d4 + 1 radiant" (an enchantment, a smite). */
export interface Attack { name: string; ability: Ab | 'finesse' | 'spell'; prof: boolean; magic: number; misc: number; damage: string; type: string; addMod: boolean; notes: string; extra: string }
export interface Spell { name: string; slug: string; level: number; cls: string; prepared: boolean; notes: string }
/** A carried item. `mods` apply while it is worn or wielded (equipped), and attuned if it needs attunement (`attune`). */
export interface Item { name: string; slug: string; kind: 'armor' | 'shield' | 'weapon' | 'gear' | 'magic'; qty: number; weight: number; equipped: boolean; ac: string; acBonus: number; attuned: boolean; attune: boolean; mods: EffMod[]; notes: string; cost: string }
export interface Feature { name: string; source: string; text: string; uses: string; heading?: boolean }
export interface Talent extends Feature { slug: string }
/**
 * What a choice gave the character (a class level, the species, the background, a feat, an Ability Score
 * Improvement). Kept apart from the hand-set fields so a level can be taken back exactly; `src` names the
 * choice ('class:fighter:4', 'species', 'background', 'feat:alert').
 */
export interface Grant {
  src: string;
  label: string;
  ab?: Partial<Record<Ab, number>>;
  skills?: string[];
  expertise?: string[];
  saves?: Ab[];
  armor?: string[];
  weapons?: string[];
  tools?: string[];
  languages?: string[];
  /** Extra hit points per character level (Dwarven Toughness 1, Tough 2). */
  hp?: number;
}

/**
 * A custom effect (a mutagen, a spell on you, a magic item): named, switched on or off, with modifiers.
 * Targets: an ability ("str"), "check:<ab>" (ability checks), "save:<ab>" / "save:all", "skill:<key>" / "skill:all",
 * "ac", "init", "speed", "hpmax", "attack", "damage", "spelldc", "spellatk".
 * Kinds: bonus (+value), set (score at least value; abilities only), adv, dis.
 */
export type EffKind = 'bonus' | 'set' | 'adv' | 'dis';
export interface EffMod { target: string; kind: EffKind; value: number }
/** `until`: when it ends by itself ('short' or 'long' rest ends it; '' = until removed). */
export interface Effect { name: string; on: boolean; mods: EffMod[]; note: string; until: '' | 'short' | 'long' }
/** What effects do to one target: total bonus, advantage/disadvantage, and the effects behind it. */
export interface Fx { bonus: number; set: number; adv: boolean; dis: boolean; from: string[] }

export interface Sheet {
  v: 1;
  ruleset: '2014' | '2024';
  header: { name: string; player: string; alignment: string; xp: number; size: string; age: string; appearance: string; campaign: string; portrait: string; portraitUrl: string };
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
  /** Talents: non-spell special abilities (mutagens, blood curses, invocations, psionics…), like spells but "other". */
  talents: Talent[];
  grants: Grant[];
  effects: Effect[];
  /** Class resources spent (rages, ki, channel divinity…), by resource key. */
  resUsed: Record<string, number>;
  profs: { armor: string; weapons: string; tools: string; languages: string };
  inventory: Item[];
  /** 2024 Weapon Mastery: the kinds of weapon whose mastery property the character can use ("Greatsword"). */
  masteries: string[];
  money: { cp: number; sp: number; ep: number; gp: number; pp: number };
  story: { personality: string; ideals: string; bonds: string; flaws: string; backstory: string; notes: string };
  /** Numbers typed over by hand ("init", "speed", "saves.dex", "skills.stealth", "passive.perception"); clear to go back to the calculation. */
  overrides: Record<string, number>;
}

const n = (v: unknown, d = 0) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
};
const s = (v: unknown) => (v == null ? '' : String(v));
const normMods = (v: unknown): EffMod[] =>
  (Array.isArray(v) ? v : []).filter((m: any) => m && typeof m === 'object').map((m: any) => ({
    target: s(m.target) || 'ac', kind: (['bonus', 'set', 'adv', 'dis'].includes(m.kind) ? m.kind : 'bonus') as EffKind, value: n(m.value),
  }));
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
      portrait: /^data:image\/(jpeg|png|webp|gif);base64,/i.test(s(h.portrait)) ? s(h.portrait) : '', portraitUrl: s(h.portraitUrl),
    },
    species: { slug: s(r.species?.slug), name: s(r.species?.name) },
    background: { slug: s(r.background?.slug), name: s(r.background?.name) },
    classes: arr(r.classes).map((x: any) => ({
      slug: s(x?.slug), name: s(x?.name), levels: Math.max(0, Math.min(20, Math.trunc(n(x?.levels, 1)))), subclass: s(x?.subclass),
      hitDie: [6, 8, 10, 12].includes(n(x?.hitDie)) ? n(x?.hitDie) : 8, caster: caster(x?.caster), castAbility: ab(x?.castAbility),
      hp: arr(x?.hp).slice(0, 20).map((v: unknown) => Math.max(0, Math.min(12, Math.trunc(n(v))))),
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
      prof: x?.prof !== false, magic: n(x?.magic), misc: n(x?.misc), damage: s(x?.damage), type: s(x?.type), addMod: x?.addMod !== false, notes: s(x?.notes), extra: s(x?.extra),
    })),
    spells: arr(r.spells).map((x: any) => ({
      name: s(x?.name), slug: s(x?.slug), level: Math.max(0, Math.min(9, Math.trunc(n(x?.level)))), cls: s(x?.cls), prepared: !!x?.prepared, notes: s(x?.notes),
    })),
    slotsUsed: Array.from({ length: 9 }, (_, i) => Math.max(0, n(r.slotsUsed?.[i]))),
    pactUsed: Math.max(0, n(r.pactUsed)),
    features: arr(r.features).map((x: any) => ({ name: s(x?.name), source: s(x?.source), text: s(x?.text), uses: s(x?.uses), ...(x?.heading ? { heading: true } : {}) })),
    talents: arr(r.talents).map((x: any) => ({ name: s(x?.name), slug: s(x?.slug), source: s(x?.source), text: s(x?.text), uses: s(x?.uses), ...(x?.heading ? { heading: true } : {}) })),
    overrides: Object.fromEntries(Object.entries(r.overrides && typeof r.overrides === 'object' ? r.overrides : {}).filter(([, v]) => v !== null && v !== '' && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)])),
    effects: arr(r.effects).filter((e: any) => e && typeof e === 'object').map((e: any) => ({
      name: s(e.name), on: e.on !== false, note: s(e.note), mods: normMods(e.mods), until: e.until === 'short' || e.until === 'long' ? e.until : '',
    })),
    grants: arr(r.grants).filter((g: any) => g && typeof g === 'object' && g.src).map(normGrant),
    resUsed: Object.fromEntries(Object.entries(r.resUsed && typeof r.resUsed === 'object' ? r.resUsed : {}).map(([k, v]) => [k, Math.max(0, n(v))])),
    profs: { armor: s(r.profs?.armor), weapons: s(r.profs?.weapons), tools: s(r.profs?.tools), languages: s(r.profs?.languages) },
    inventory: arr(r.inventory).map((x: any) => ({
      name: s(x?.name), slug: s(x?.slug), kind: ['armor', 'shield', 'weapon', 'gear', 'magic'].includes(x?.kind) ? x.kind : 'gear',
      qty: n(x?.qty, 1), weight: n(x?.weight), equipped: !!x?.equipped, ac: s(x?.ac), acBonus: n(x?.acBonus), attuned: !!x?.attuned, attune: !!x?.attune, mods: normMods(x?.mods), notes: s(x?.notes), cost: s(x?.cost),
    })),
    masteries: arr(r.masteries).map(s).filter(Boolean),
    money: { cp: n(r.money?.cp), sp: n(r.money?.sp), ep: n(r.money?.ep), gp: n(r.money?.gp), pp: n(r.money?.pp) },
    story: {
      personality: s(r.story?.personality), ideals: s(r.story?.ideals), bonds: s(r.story?.bonds), flaws: s(r.story?.flaws),
      backstory: s(r.story?.backstory), notes: s(r.story?.notes),
    },
  };
}

function normGrant(g: any): Grant {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(s).filter(Boolean) : undefined);
  const out: Grant = { src: s(g.src), label: s(g.label) };
  if (g.ab && typeof g.ab === 'object') {
    const ab: Partial<Record<Ab, number>> = {};
    for (const a of ABILITIES) if (n(g.ab[a])) ab[a] = n(g.ab[a]);
    out.ab = ab;
  }
  for (const k of ['skills', 'expertise', 'armor', 'weapons', 'tools', 'languages'] as const) {
    const v = list(g[k]);
    if (v?.length) out[k] = v;
  }
  const sv = list(g.saves)?.filter((a) => (ABILITIES as readonly string[]).includes(a)) as Ab[] | undefined;
  if (sv?.length) out.saves = sv;
  if (n(g.hp)) out.hp = n(g.hp);
  return out;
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
  if (profaneSoul(c)) return 'pact';
  return THIRD_SUB.test(c.subclass) ? 'third' : 'none';
}
/** Blood Hunter, Order of the Profane Soul: its own pact-magic table from 3rd level (Int casting). */
const profaneSoul = (c: ClassEntry) => baseSlug(c) === 'blood-hunter' && /profane soul/i.test(c.subclass) && c.levels >= 3;
export function profaneSoulMagic(level: number): { cantrips: number; known: number; slots: number; level: number } | null {
  if (level < 3) return null;
  const known = [0, 0, 0, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 11][level];
  return { cantrips: level >= 10 ? 3 : 2, known, slots: level >= 6 ? 2 : 1, level: level >= 19 ? 4 : level >= 13 ? 3 : level >= 7 ? 2 : 1 };
}
export function castAbilityOf(c: ClassEntry): Ab | '' {
  if (c.castAbility) return c.castAbility;
  return casterOf(c) === 'third' || profaneSoul(c) ? 'int' : '';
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
  /** What choices gave: per skill/save the sources, and the proficiency lists. */
  granted: Granted;
  /** Active effects by target, after folding: per ability, save, skill and the combat numbers. */
  fx: Record<string, Fx>;
  speed: number;
  /** How each number is made: its terms, for the calculation card ("saves.dex", "skills.stealth", "init", "ac.total"…). */
  parts: Record<string, Part[]>;
  /** Keys whose number was typed over by hand, with what the calculation gives. */
  typed: Record<string, number>;
}
export interface Part { label: string; value: number }

/** Fold the switched-on effects into one record per target ("str", "save:dex", "skill:stealth", "ac"…). */
export function effectsOf(sh: Sheet): Record<string, Fx> {
  const out: Record<string, Fx> = {};
  const fromItems: Effect[] = sh.inventory
    .filter((i) => i.mods.length && i.equipped && (!i.attune || i.attuned))
    .map((i) => ({ name: i.name || 'Item', on: true, mods: i.mods, note: '', until: '' as const }));
  for (const e of [...sh.effects, ...fromItems]) {
    if (!e.on) continue;
    for (const m of e.mods) {
      const f = (out[m.target] ??= { bonus: 0, set: 0, adv: false, dis: false, from: [] });
      if (m.kind === 'bonus') f.bonus += m.value;
      else if (m.kind === 'set') f.set = Math.max(f.set, m.value);
      else if (m.kind === 'adv') f.adv = true;
      else f.dis = true;
      const label = e.name || 'Effect';
      if (!f.from.includes(label)) f.from.push(label);
    }
  }
  return out;
}

/** Several targets that all apply to one roll (a skill: its own, "skill:all", its ability's checks) -> one Fx. */
export function fxFor(fx: Record<string, Fx>, keys: string[]): Fx {
  const r: Fx = { bonus: 0, set: 0, adv: false, dis: false, from: [] };
  for (const k of keys) {
    const f = fx[k];
    if (!f) continue;
    r.bonus += f.bonus;
    r.set = Math.max(r.set, f.set);
    r.adv ||= f.adv;
    r.dis ||= f.dis;
    for (const x of f.from) if (!r.from.includes(x)) r.from.push(x);
  }
  return r;
}

/** Which effect targets bear on a derived number, by its path on Derived ("saves.dex", "skills.stealth", "ac.total"). */
export function fxKeys(path: string): string[] {
  const [a, b] = path.split('.');
  if (a === 'scores' || a === 'mods') return [b];
  if (a === 'saves') return [`save:${b}`, 'save:all'];
  if (a === 'skills' || a === 'passive') {
    const ab = SKILLS.find(([k]) => k === b)?.[2];
    return [`skill:${b}`, 'skill:all', ...(ab ? [`check:${ab}`] : [])];
  }
  if (path === 'ac.total') return ['ac'];
  if (a === 'init') return ['init', 'check:dex'];
  if (a === 'attacks') return ['attack'];
  if (a === 'speed') return ['speed'];
  if (a === 'hpMax') return ['hpmax'];
  return [];
}

export const signed = (x: number) => (x >= 0 ? `+${x}` : `${x}`);

export function derive(sh: Sheet): Derived {
  const notes: string[] = [];
  const level = Math.max(0, sh.classes.reduce((t, c) => t + c.levels, 0));
  const pb = profBonus(level || 1);
  const scores = {} as Record<Ab, number>;
  const mods = {} as Record<Ab, number>;
  const g = granted(sh);
  const fx = effectsOf(sh);
  const fb = (...k: string[]) => fxFor(fx, k).bonus;
  for (const a of ABILITIES) {
    scores[a] = sh.abilities[a].base + sh.abilities[a].bonus + g.ab[a] + (fx[a]?.bonus ?? 0);
    if (fx[a]?.set) scores[a] = Math.max(scores[a], fx[a].set);
    mods[a] = mod(scores[a]);
  }
  const saves = {} as Record<Ab, number>;
  const parts: Record<string, Part[]> = {};
  const P = (key: string, ...xs: [string, number][]) => (parts[key] = xs.filter(([, v], i) => i === 0 || v !== 0).map(([label, value]) => ({ label, value })));
  const fxLabel = (...k: string[]) => { const f = fxFor(fx, k); return f.from.length ? `Effects (${f.from.join(', ')})` : 'Effects'; };
  for (const a of ABILITIES) {
    P(`scores.${a}`, ['Base', sh.abilities[a].base], ['Other bonus', sh.abilities[a].bonus], ['From choices', g.ab[a]], [fxLabel(a), fx[a]?.bonus ?? 0]);
    if (fx[a]?.set && fx[a].set >= scores[a]) parts[`scores.${a}`].push({ label: `Set to ${fx[a].set} by an effect`, value: 0 });
    P(`mods.${a}`, [`(${scores[a]} − 10) ÷ 2`, mods[a]]);
  }
  for (const a of ABILITIES) {
    saves[a] = mods[a] + (sh.saves[a] || g.saves[a] ? pb : 0) + sh.saveMisc + fb(`save:${a}`, 'save:all');
    P(`saves.${a}`, [`${AB_NAME[a]} modifier`, mods[a]], [`Proficiency${g.saves[a] ? ` (${g.saves[a]})` : ''}`, sh.saves[a] || g.saves[a] ? pb : 0], ['Save misc', sh.saveMisc], [fxLabel(`save:${a}`, 'save:all'), fb(`save:${a}`, 'save:all')]);
  }

  const half = Math.floor(pb / 2);
  const skills: Record<string, number> = {};
  for (const [k, , a] of SKILLS) {
    const p = Math.max(sh.skills[k], g.skills[k] ? (g.skills[k].expert ? 2 : 1) : 0);
    const pv = p === 2 ? pb * 2 : p === 1 ? pb : sh.joat ? half : 0;
    skills[k] = mods[a] + pv + (sh.skillMisc[k] ?? 0) + fb(`skill:${k}`, 'skill:all', `check:${a}`);
    P(`skills.${k}`, [`${AB_NAME[a]} modifier`, mods[a]], [p === 2 ? 'Expertise (2 × proficiency)' : p === 1 ? 'Proficiency' : 'Jack of All Trades (half)', pv], ['Misc', sh.skillMisc[k] ?? 0], [fxLabel(`skill:${k}`, 'skill:all', `check:${a}`), fb(`skill:${k}`, 'skill:all', `check:${a}`)]);
  }
  // Advantage on the check is +5 to its passive score, disadvantage −5.
  const pAdj = (k: string) => {
    const f = fxFor(fx, fxKeys(`skills.${k}`));
    return f.adv === f.dis ? 0 : f.adv ? 5 : -5;
  };
  const passive = { perception: 10 + skills.perception + pAdj('perception'), investigation: 10 + skills.investigation + pAdj('investigation'), insight: 10 + skills.insight + pAdj('insight') };
  const init = mods.dex + sh.combat.initMisc + (sh.joat && sh.ruleset === '2014' ? half : 0) + fb('init', 'check:dex');
  P('init', ['Dex modifier', mods.dex], ['Jack of All Trades (half)', sh.joat && sh.ruleset === '2014' ? half : 0], ['Misc', sh.combat.initMisc], [fxLabel('init', 'check:dex'), fb('init', 'check:dex')]);
  for (const k of ['perception', 'investigation', 'insight'] as const) P(`passive.${k}`, ['Base', 10], [`${SKILL_NAME(k)} bonus`, skills[k]], ['Advantage +5 / disadvantage −5', pAdj(k)]);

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
  const acParts: [string, number][] = [[from, base]];
  if (shield) { total += (parseAc(shield.ac).base || 2) + shield.acBonus; acParts.push([shield.name || 'Shield', (parseAc(shield.ac).base || 2) + shield.acBonus]); }
  // Fighting Style: Defense (2014 class option or 2024 feat): +1 AC while wearing armour.
  if (armor && sh.features.some((f) => /^(fighting style:\s*)?defense$/i.test(f.name.trim()))) { total += 1; acParts.push(['Defense (fighting style)', 1]); }
  for (const i of worn) if (i !== armor && i !== shield && i.kind !== 'weapon' && i.acBonus) { total += i.acBonus; acParts.push([i.name || 'Item', i.acBonus]); }
  total += sh.combat.acMisc + fb('ac');
  acParts.push(['Misc', sh.combat.acMisc], [fxLabel('ac'), fb('ac')]);
  P('ac.total', ...acParts);
  const acCalc = total;
  if (sh.combat.acOverride !== null) {
    total = sh.combat.acOverride;
    from = 'Set by hand';
  }

  // Hit points: the first class's die in full at level 1, the average after that.
  let hpAuto = 0;
  sh.classes.forEach((c, ci) => {
    for (let l = 1; l <= c.levels; l++) hpAuto += ci === 0 && l === 1 ? c.hitDie : c.hp[l - 1] > 0 ? Math.min(c.hp[l - 1], c.hitDie) : avgDie(c.hitDie);
  });
  const hpGrant = sh.grants.reduce((t, g) => t + (g.hp ?? 0), 0);
  hpAuto += (mods.con + sh.combat.hpPerLevel + hpGrant) * level;
  const hpMax = sh.combat.hpMaxOverride ?? Math.max(level ? level : 0, hpAuto + fb('hpmax'));
  const dice = new Map<number, number>();
  for (const c of sh.classes) if (c.levels > 0) dice.set(c.hitDie, (dice.get(c.hitDie) ?? 0) + c.levels);
  const hitDice = [...dice.entries()].sort((a, b) => b[0] - a[0]).map(([die, t]) => ({ die, total: t, spent: Math.min(t, sh.combat.hitDiceSpent[`d${die}`] ?? 0) }));

  // Spellcasting.
  const casting = sh.classes
    .filter((c) => c.levels > 0 && casterOf(c) !== 'none' && castAbilityOf(c))
    .map((c) => {
      const a = castAbilityOf(c) as Ab;
      const i = sh.classes.indexOf(c);
      P(`casting.${i}.dc`, ['Base', 8], ['Proficiency', pb], [`${AB_NAME[a]} modifier`, mods[a]], [fxLabel('spelldc'), fb('spelldc')]);
      P(`casting.${i}.attack`, ['Proficiency', pb], [`${AB_NAME[a]} modifier`, mods[a]], [fxLabel('spellatk'), fb('spellatk')]);
      return { cls: c.name, ability: a, dc: 8 + pb + mods[a] + fb('spelldc'), attack: pb + mods[a] + fb('spellatk') };
    });
  // Spells from a feat or race (Magic Initiate, Fey Touched…): their note names the ability ("…, Intelligence").
  for (const sp of sh.spells) {
    if (!sp.cls || sh.classes.some((c) => c.name === sp.cls) || casting.some((c) => c.cls === sp.cls)) continue;
    const a = ABILITIES.find((k) => new RegExp(`,\\s*${AB_NAME[k]}$`, 'i').test(sp.notes.trim()));
    if (a) casting.push({ cls: sp.cls, ability: a, dc: 8 + pb + mods[a] + fb('spelldc'), attack: pb + mods[a] + fb('spellatk') });
  }
  const sl = spellSlots(sh.classes, sh.ruleset);
  const warlock = sh.classes.filter((c) => casterOf(c) === 'pact' && !profaneSoul(c)).reduce((t, c) => t + c.levels, 0);
  const ps = sh.classes.find(profaneSoul);
  const pact = pactMagic(warlock) ?? (ps ? profaneSoulMagic(ps.levels) : null);
  if (sl.multiclass) notes.push(`Multiclass spell slots: spellcaster level ${sl.casterLevel}.`);

  const spellAb = casting[0]?.ability;
  const attacks = sh.attacks.map((x, i) => {
    const a: Ab = x.ability === 'finesse' ? (mods.dex > mods.str ? 'dex' : 'str') : x.ability === 'spell' ? spellAb ?? 'int' : x.ability;
    const m = mods[a];
    // A standard weapon's proficiency comes from the character's weapon training; the Prof box can only take it away.
    const wp = x.ability === 'spell' ? null : weaponProficient(x.name, g.profs.weapons, sh.profs.weapons);
    const prof = x.prof && wp !== false;
    if (x.prof && wp === false && level) notes.push(`Not proficient with ${x.name}: no proficiency bonus on its attack.`);
    const toHit = m + (prof ? pb : 0) + x.magic + x.misc + fb('attack');
    P(`attacks.${i}.toHit`, [`${AB_NAME[a]} modifier`, m], ['Proficiency', prof ? pb : 0], ['Magic', x.magic], ['Other', x.misc], [fxLabel('attack'), fb('attack')]);
    const add = (x.addMod ? m : 0) + x.magic + fb('damage');
    const main = x.damage ? `${x.damage}${add ? ` ${add > 0 ? '+' : '−'} ${Math.abs(add)}` : ''}${x.type ? ` ${x.type}` : ''}` : '';
    const dmg = [main, x.extra.trim()].filter(Boolean).join(' + ');
    return { toHit, dmg };
  });

  const weight = sh.inventory.reduce((t, i) => t + i.qty * i.weight, 0);
  const capacity = scores.str * 15 * (SIZE_CARRY[sh.header.size.toLowerCase()] ?? 1);
  const xpNext = level >= 20 ? null : XP_LEVELS[Math.max(1, level)];
  if (level && sh.header.xp >= (XP_LEVELS[level] ?? Infinity)) notes.push('Enough XP for the next level.');
  if (weight > capacity) notes.push('Carrying more than your capacity.');

  P('speed', ['Base speed', sh.combat.speed], [fxLabel('speed'), fb('speed')]);
  P('hpMax', ['Hit dice (first die in full, then average or rolled)', hpAuto - (mods.con + sh.combat.hpPerLevel + hpGrant) * level], [`Con modifier × ${level}`, mods.con * level], [`Race and feats × ${level}`, hpGrant * level], [`Per level × ${level}`, sh.combat.hpPerLevel * level], [fxLabel('hpmax'), fb('hpmax')]);
  const ret = {
    level, pb, scores, mods, saves, skills, passive, init, ac: { total, from }, hpMax, hitDice, attacks, casting,
    slots: sl.slots, casterLevel: sl.casterLevel, multiclassSlots: sl.multiclass, pact,
    carry: { weight: Math.round(weight * 100) / 100, capacity, push: capacity * 2 }, xpNext, notes, granted: g, fx, speed: Math.max(0, sh.combat.speed + fb('speed')),
    parts, typed: {} as Record<string, number>,
  };
  // Typed over by hand: the number shown is the typed one; the card still shows the calculation.
  if (sh.combat.acOverride !== null) ret.typed['ac.total'] = acCalc;
  if (sh.combat.hpMaxOverride !== null) ret.typed.hpMax = Math.max(level ? level : 0, hpAuto + fb('hpmax'));
  for (const [k, v] of Object.entries(sh.overrides ?? {})) {
    if (!OVERRIDABLE.test(k)) continue;
    const cur = getPath(ret, k);
    if (typeof cur !== 'number') continue;
    ret.typed[k] = cur;
    setPath(ret, k, v);
  }
  return ret;
}
/** The numbers that can be typed over in sh.overrides. */
export const OVERRIDABLE = /^(init|speed|saves\.(str|dex|con|int|wis|cha)|skills\.[a-z_]+|passive\.(perception|investigation|insight))$/;
const getPath = (o: any, p: string) => p.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
const setPath = (o: any, p: string, v: unknown) => { const ks = p.split('.'); const l = ks.pop()!; ks.reduce((x, k) => x[k], o)[l] = v; };
const SKILL_NAME = (k: string) => SKILLS.find((x) => x[0] === k)?.[1] ?? k;

/** What the class gives when it is added from the Codex (its rules entry, as the data files hold it). */
export function classFromCodex(c: { slug: string; name: string; hit_die?: number; spellcasting?: string; casting_ability?: string | null }, levels = 1): ClassEntry {
  const ab = (c.casting_ability ?? '').slice(0, 3).toLowerCase();
  return {
    slug: c.slug, name: c.name, levels, subclass: '', hitDie: c.hit_die ?? 8,
    caster: (['full', 'half', 'third', 'pact'].includes(c.spellcasting ?? '') ? c.spellcasting : 'none') as Caster,
    castAbility: ((ABILITIES as readonly string[]).includes(ab) ? ab : '') as Ab | '',
    hp: [],
  };
}

/** Saving throw names ("Strength") -> keys. */
export const abOfName = (name: string): Ab | null => {
  const k = name.trim().slice(0, 3).toLowerCase();
  return (ABILITIES as readonly string[]).includes(k) ? (k as Ab) : null;
};

/** A weapon or armour entry from the Codex -> an inventory item (and, for a weapon, an attack). */
export function itemFromCodex(e: { slug: string; name: string; category?: string; subcategory?: string | null; weight?: number | null; armor_class?: string | null; damage?: string | null; properties?: string | null; cost?: string | null }): { item: Item; attack: Attack | null } {
  const kind: Item['kind'] = e.category === 'armor' ? 'armor' : e.category === 'shield' ? 'shield' : e.category === 'weapon' ? 'weapon' : 'gear';
  const item: Item = { name: e.name, slug: e.slug, kind, qty: 1, weight: Number(e.weight ?? 0) || 0, equipped: kind !== 'gear', ac: e.armor_class ?? '', acBonus: 0, attuned: false, attune: false, mods: [], notes: '', cost: e.cost ?? '' };
  if (kind !== 'weapon') return { item, attack: null };
  const props = e.properties ?? '';
  const ranged = /ranged/i.test(e.subcategory ?? '');
  const [dice, ...type] = (e.damage ?? '').split(/\s+/);
  const attack: Attack = {
    name: e.name, ability: /finesse/i.test(props) ? 'finesse' : ranged ? 'dex' : 'str', prof: true, magic: 0, misc: 0,
    damage: dice ?? '', type: type.join(' '), addMod: true, notes: props, extra: '',
  };
  return { item, attack };
}

// ============================================================================ building the character
// Level-up, species, background and feats taken from the Codex. Each choice is stored as a Grant (what
// it gave) plus the features it added, so taking a level back removes exactly what that level gave.

export interface Granted {
  ab: Record<Ab, number>;
  saves: Record<Ab, string>;
  skills: Record<string, { from: string; expert: boolean }>;
  profs: { armor: string[]; weapons: string[]; tools: string[]; languages: string[] };
}

/** Everything the sheet's grants add up to. */
export function granted(sh: Sheet): Granted {
  const ab = Object.fromEntries(ABILITIES.map((a) => [a, 0])) as Record<Ab, number>;
  const saves = {} as Record<Ab, string>;
  const skills: Granted['skills'] = {};
  const profs: Granted['profs'] = { armor: [], weapons: [], tools: [], languages: [] };
  const addTo = (list: string[], v: string[] | undefined) => {
    for (const x of v ?? []) if (!list.some((y) => y.toLowerCase() === x.toLowerCase())) list.push(x);
  };
  for (const g of sh.grants) {
    for (const a of ABILITIES) ab[a] += g.ab?.[a] ?? 0;
    for (const a of g.saves ?? []) saves[a] ??= g.label;
    for (const k of g.skills ?? []) skills[k] ??= { from: g.label, expert: false };
    for (const k of g.expertise ?? []) skills[k] = { from: g.label, expert: true };
    addTo(profs.armor, g.armor);
    addTo(profs.weapons, g.weapons);
    addTo(profs.tools, g.tools);
    addTo(profs.languages, g.languages);
  }
  return { ab, saves, skills, profs };
}

/** The Codex's class record as the sheet rules file carries it. */
export interface RClass {
  slug: string; name: string; rs: string; hit_die: number; spellcasting: string; casting_ability: string | null; saves: string[];
  subclass_level: number | null;
  features: { l: number; n: string; t: string }[];
  levels?: { c: number | null; k: number | null; p: number | null; x: Record<string, unknown> }[];
  build?: {
    profs: string[]; skills: { n: number; from: string[] } | null; other: string[];
    mc: { req: [string, number][]; any: boolean; alt?: [string, number][]; profs: string[]; skills: { n: number; from: string[] } | null };
  };
}
export interface RSub { slug: string; name: string; cls: string; features: { l: number; n: string; t: string }[] }

const ASI = /^ability score improvement$/i;
const BOON = /^epic boon$/i;
const SUBCLASS_PLACEHOLDER = / subclass$|^(primal path|bard college|divine domain|druid circle|martial archetype|monastic tradition|sacred oath|ranger archetype|roguish archetype|sorcerous origin|otherworldly patron|arcane tradition|artificer specialist)$/i;

/** Splits proficiency names into armour, weapons and tools. */
export function sortProfs(list: string[]): Pick<Grant, 'armor' | 'weapons' | 'tools'> {
  const armor = list.filter((p) => /armor|shields?$/i.test(p));
  const tools = list.filter((p) => !armor.includes(p) && /tools?|kit|supplies|instrument|set\b/i.test(p));
  const weapons = list.filter((p) => !armor.includes(p) && !tools.includes(p));
  return { armor, weapons, tools };
}
const skillKeys = (names: string[]) => names.map((x) => SKILL_BY_NAME[x.trim().toLowerCase()]).filter(Boolean);

export interface LevelUp {
  cls: RClass;
  /** The class level this would reach. */
  level: number;
  /** No class yet: this is the character's first level. */
  first: boolean;
  /** Taking a new class next to another one. */
  multiclass: boolean;
  /** Unmet multiclass prerequisites (empty when fine). */
  problems: string[];
  features: { n: string; t: string; sub: boolean }[];
  /** Features that offer a choice ("Fighting Style: Archery", "…: Defense"): pick one of each. */
  options: { parent: string; list: { n: string; t: string }[] }[];
  /** This level picks the subclass. */
  pickSubclass: boolean;
  /** This level gives an Ability Score Improvement (or a feat instead). */
  asi: boolean;
  /** This level gives an Epic Boon feat (2024, level 19). */
  boon: boolean;
  /** Sorcerer: how many new Metamagic options this level gives (picked from the class options, kept as talents). */
  metamagic: number;
  /** Skills this level's Expertise feature doubles (0 when none). */
  expertise: number;
  /** The skills that Expertise may go to, when the feature names them (Wizard Scholar); empty = any proficient skill. */
  expertiseFrom: string[];
  skills: { n: number; from: string[] } | null;
  profs: string[];
  other: string[];
  saves: Ab[];
  hitDie: number;
}

/**
 * The Expertise a level's features give: "Expertise" itself (two skills), or a feature whose text grants
 * Expertise in a chosen skill (Wizard Scholar: one of Arcana, History…; Ranger Deft Explorer: one).
 */
export function expertiseOf(fs: { n: string; t: string }[]): { expertise: number; expertiseFrom: string[] } {
  if (fs.some((f) => /^expertise$/i.test(f.n))) return { expertise: 2, expertiseFrom: [] };
  for (const f of fs) {
    if (!/\bExpertise in (?:the chosen skill|that skill|one|two|those)/i.test(f.t)) continue;
    const n = /\b(?:two|2) of (?:your|the following)? ?skill/i.test(f.t) || /Expertise in two/i.test(f.t) ? 2 : 1;
    const named = SKILLS.map(([, nm]) => nm).filter((nm) => new RegExp(`\\b${nm}\\b`).test(f.t));
    return { expertise: n, expertiseFrom: named.length > n ? named : [] };
  }
  return { expertise: 0, expertiseFrom: [] };
}

/** What taking one more level of `cls` gives this character. */
export function planLevel(sh: Sheet, cls: RClass, subs: RSub[], scores?: Record<Ab, number>): LevelUp {
  const have = sh.classes.find((c) => c.slug === cls.slug);
  const level = (have?.levels ?? 0) + 1;
  const total = sh.classes.reduce((t, c) => t + c.levels, 0);
  const first = total === 0;
  const multiclass = !have && !first;
  const b = cls.build;
  const problems: string[] = [];
  if (multiclass) {
    const sc = scores ?? derive(sh).scores;
    const need = (c: { name: string; req: [string, number][]; any: boolean; alt?: [string, number][] }) => {
      const miss = c.req.filter(([a, m]) => (sc[a as Ab] ?? 0) < m);
      if (c.req.length && (c.any ? miss.length === c.req.length : miss.length > 0))
        problems.push(`${c.name} needs ${c.req.map(([a, m]) => `${a.toUpperCase()} ${m}`).join(c.any ? ' or ' : ' and ')}`);
      if (c.alt?.length && !c.alt.some(([a, m]) => (sc[a as Ab] ?? 0) >= m))
        problems.push(`${c.name} needs ${c.alt.map(([a, m]) => `${a.toUpperCase()} ${m}`).join(' or ')}`);
    };
    if (b) need({ name: cls.name, ...b.mc });
    if (level > 20 || total >= 20) problems.push('Already level 20');
  }
  if (total >= 20) problems.push('Already level 20');
  const sub = have?.subclass ? subs.find((x) => x.cls === cls.slug && x.name.toLowerCase() === have.subclass.toLowerCase()) : null;
  const own = cls.features.filter((f) => f.l === level);
  const subOwn = (sub?.features ?? []).filter((f) => f.l === level);
  const { plain: ownPlain, options: o1 } = splitOptions(own);
  const { plain: subPlain, options: o2 } = splitOptions(subOwn);
  const features = [
    ...ownPlain.filter((f) => !ASI.test(f.n) && !BOON.test(f.n)).map((f) => ({ n: f.n, t: f.t, sub: false })),
    ...subPlain.map((f) => ({ n: f.n, t: f.t, sub: true })),
  ];
  // Metamagic is several picks from the class options (two at once), not the one-of choice the feature list implies.
  const options = [...o1, ...o2].filter((o) => o.parent !== 'Metamagic');
  const isSorc = cls.slug.replace(/-2024$/, '') === 'sorcerer';
  const pickSubclass = !have?.subclass && (cls.subclass_level ? level >= cls.subclass_level : own.some((f) => SUBCLASS_PLACEHOLDER.test(f.n)));
  return {
    cls, level, first, multiclass, problems: [...new Set(problems)], features, options, pickSubclass,
    asi: own.some((f) => ASI.test(f.n)),
    boon: own.some((f) => BOON.test(f.n)),
    metamagic: isSorc ? metamagicKnown(cls.rs, level) - metamagicKnown(cls.rs, level - 1) : 0,
    ...expertiseOf([...own, ...subOwn]),
    skills: level !== 1 ? null : first ? b?.skills ?? null : b?.mc.skills ?? null,
    profs: level !== 1 ? [] : first ? b?.profs ?? [] : b?.mc.profs ?? [],
    other: level === 1 && first ? b?.other ?? [] : [],
    saves: level === 1 && first ? (cls.saves ?? []).map(abOfName).filter((a): a is Ab => !!a) : [],
    hitDie: cls.hit_die || 8,
  };
}

/**
 * Splits a level's features into plain ones and choices: "Fighting Style: Archery" next to "Fighting Style"
 * is one option of a choice. A lone "Spellcasting: Wizard" is not a choice and stays a feature.
 */
export function splitOptions<T extends { n: string; t: string }>(fs: T[]): { plain: T[]; options: { parent: string; list: T[] }[] } {
  const options: { parent: string; list: T[] }[] = [];
  const taken = new Set<T>();
  for (const p of fs) {
    const list = fs.filter((f) => f !== p && f.n.startsWith(`${p.n}: `));
    if (list.length < 2) continue;
    options.push({ parent: p.n, list });
    list.forEach((f) => taken.add(f));
  }
  return { plain: fs.filter((f) => !taken.has(f)), options };
}

export interface LevelChoices {
  /** Rolled hit points for this level (ignored at character level 1, which takes the full die); 0 = average. */
  hp?: number;
  subclass?: RSub | null;
  /** Ability Score Improvement: the increases chosen (total 2). */
  asi?: Partial<Record<Ab, number>>;
  /** A feat instead of the ASI (or the Epic Boon). */
  feat?: { name: string; slug: string; t: string; ab?: Partial<Record<Ab, number>> } | null;
  skills?: string[];
  /** The option picked for each choice, by its parent feature's name. */
  options?: Record<string, string>;
  /** Skills chosen for this level's Expertise. */
  expertise?: string[];
  /** Metamagic options picked at this level (class options; added as talents). */
  metamagic?: { name: string; slug: string; t: string }[];
}

/**
 * "you gain proficiency with the disguise kit and the poisoner's kit" -> the armour, weapons and tools it names.
 * Skill choices ("three skills of your choice") are left to the reader.
 */
export function profsFromText(text: string): Pick<Grant, 'armor' | 'weapons' | 'tools'> {
  const out: string[] = [];
  const re = /proficiency (?:with|in) ([^.;]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const part = m[1];
    if (/skill|of your choice|following/i.test(part)) continue;
    for (const x of part.split(/,\s*(?:and\s+)?|\s+and\s+/)) {
      const t = x.replace(/^(the|all|a|an)\s+/i, '').replace(/\s+(if|when|that|which)\b.*$/i, '').trim();
      if (t && t.length < 40) out.push(t.replace(/^\w/, (c) => c.toUpperCase()));
    }
  }
  return sortProfs(out);
}

const srcOf = (slug: string, level: number) => `class:${slug}:${level}`;

/** Adds the level to the sheet. Current hit points go up by what the maximum went up by. */
export function applyLevel(sh: Sheet, p: LevelUp, ch: LevelChoices = {}): void {
  const before = derive(sh).hpMax;
  let c = sh.classes.find((x) => x.slug === p.cls.slug);
  if (!c) {
    c = classFromCodex(p.cls, 0);
    sh.classes.push(c);
  }
  c.levels = p.level;
  c.hp = c.hp.slice(0, p.level - 1);
  while (c.hp.length < p.level - 1) c.hp.push(0);
  c.hp.push(Math.max(0, Math.min(c.hitDie, Math.trunc(ch.hp ?? 0))));
  const src = srcOf(p.cls.slug, p.level);
  const label = `${p.cls.name} ${p.level}`;
  const g: Grant = { src, label };
  if (p.saves.length) g.saves = p.saves;
  const sp = sortProfs(p.profs);
  if (sp.armor?.length) g.armor = sp.armor;
  if (sp.weapons?.length) g.weapons = sp.weapons;
  if (sp.tools?.length) g.tools = sp.tools;
  const sk = skillKeys(ch.skills ?? []).slice(0, p.skills?.n ?? 0);
  if (sk.length) g.skills = sk;
  const ex = skillKeys(ch.expertise ?? []).slice(0, p.expertise);
  if (ex.length) g.expertise = ex;
  // "Bonus Proficiencies" features (Assassin, Life Domain, College of Valor…) name armour, weapons and tools.
  const subFeats = ch.subclass && p.pickSubclass ? ch.subclass.features.filter((f) => f.l <= p.level) : [];
  for (const f of [...p.features, ...subFeats]) {
    if (!/^bonus proficienc/i.test(f.n)) continue;
    const bp = profsFromText(f.t);
    for (const k of ['armor', 'weapons', 'tools'] as const) if (bp[k]?.length) g[k] = [...(g[k] ?? []), ...bp[k]!];
  }
  if (g.saves || g.armor || g.weapons || g.tools || g.skills || g.expertise) sh.grants.push(g);
  if (ch.subclass && p.pickSubclass) {
    c.subclass = ch.subclass.name;
    sh.grants.push({ src: `${src}:subclass`, label: ch.subclass.name });
    for (const f of ch.subclass.features.filter((f) => f.l <= p.level)) addFeat(sh, f.n, `${ch.subclass.name} ${f.l}`, f.t);
  }
  // The "Roguish Archetype"-type placeholder says to pick a subclass; once picked it adds nothing.
  for (const f of p.features) if (!f.sub && !(ch.subclass && SUBCLASS_PLACEHOLDER.test(f.n))) addFeat(sh, f.n, label, f.t);
  for (const f of p.features) if (f.sub) addFeat(sh, f.n, `${c.subclass} ${p.level}`, f.t);
  for (const o of p.options) {
    const pick = o.list.find((f) => f.n === ch.options?.[o.parent]);
    const isSub = !p.cls.features.some((f) => f.n === o.parent && f.l === p.level);
    if (pick) addFeat(sh, pick.n, isSub ? `${c.subclass} ${p.level}` : label, pick.t);
  }
  for (const m of (ch.metamagic ?? []).slice(0, p.metamagic)) {
    if (sh.talents.some((t) => t.slug === m.slug)) continue;
    sh.talents.push({ name: m.name, slug: m.slug, source: `Metamagic · ${label}`, text: m.t, uses: '' });
  }
  if ((p.asi || p.boon) && ch.feat) {
    const fs: Grant = { src: `${src}:feat`, label: `${ch.feat.name} (${label})` };
    if (ch.feat.ab && Object.keys(ch.feat.ab).length) fs.ab = ch.feat.ab;
    if (hpPerLevelOf(ch.feat.t)) fs.hp = hpPerLevelOf(ch.feat.t);
    sh.grants.push(fs);
    addFeat(sh, ch.feat.name, `Feat, ${label}`, ch.feat.t);
  } else if (p.asi && ch.asi && Object.values(ch.asi).some((v) => v)) {
    sh.grants.push({ src: `${src}:asi`, label: `Ability Score Improvement (${label})`, ab: ch.asi });
  }
  const after = derive(sh).hpMax;
  if (sh.combat.hpMaxOverride === null) sh.combat.hp = Math.max(0, Math.min(after, sh.combat.hp + (after - before)));
}

function addFeat(sh: Sheet, name: string, source: string, text: string) {
  if (sh.features.some((f) => f.name.toLowerCase() === name.toLowerCase() && f.source === source)) return;
  sh.features.push({ name, source, text, uses: '' });
}

/** Takes back the class's highest level: its grants, the features it added, its hit points. */
export function removeLevel(sh: Sheet, index: number): void {
  const c = sh.classes[index];
  if (!c) return;
  const L = c.levels;
  const before = derive(sh).hpMax;
  const src = c.slug ? srcOf(c.slug, L) : '';
  // The subclass goes too when it was chosen at this level.
  const subHere = !!src && sh.grants.some((g) => g.src === `${src}:subclass`);
  if (src) sh.grants = sh.grants.filter((g) => g.src !== src && !g.src.startsWith(`${src}:`));
  const tags = new Set([`${c.name} ${L}`, `Feat, ${c.name} ${L}`, c.subclass ? `${c.subclass} ${L}` : '']);
  sh.features = sh.features.filter((f) => !tags.has(f.source));
  sh.talents = sh.talents.filter((t) => t.source !== `Metamagic · ${c.name} ${L}`);
  if (subHere && c.subclass) {
    const sub = c.subclass;
    sh.features = sh.features.filter((f) => !(f.source.startsWith(`${sub} `) && /^\d+$/.test(f.source.slice(sub.length + 1))));
    c.subclass = '';
  }
  c.levels = L - 1;
  c.hp = c.hp.slice(0, c.levels);
  if (c.levels < 1) sh.classes.splice(index, 1);
  const after = derive(sh).hpMax;
  if (sh.combat.hpMaxOverride === null) sh.combat.hp = Math.max(0, Math.min(after, sh.combat.hp - (before - after)));
}

/** "Increase your Strength or Dexterity score by 1, to a maximum of 20." -> the choice it offers. */
export function featAbility(text: string): { n: number; from: Ab[]; max: number; asi: boolean } | null {
  const t = text.replace(/\s+/g, ' ');
  if (/increase one ability score of your choice by 2, or (increase )?two ability scores of your choice by 1/i.test(t)) return { n: 2, from: [...ABILITIES], max: 20, asi: true };
  const ch = /increase the chosen ability score by (\d)(?:, to a maximum of (\d+))?/i.exec(t); // Resilient
  if (ch) return { n: Number(ch[1]), from: [...ABILITIES], max: Number(ch[2] ?? 20), asi: false };
  const m = /increase (?:your|one) ([^.]*?)(?:score)?s? (?:of your choice )?by (\d)(?:, to a maximum of (\d+))?/i.exec(t);
  if (!m) return null;
  const words = m[1];
  const from = /ability score of your choice|one ability score/i.test(m[0]) ? [...ABILITIES] : ABILITIES.filter((a) => new RegExp(AB_NAME[a], 'i').test(words));
  if (!from.length) return null;
  return { n: Number(m[2]), from, max: Number(m[3] ?? 20), asi: false };
}

/** The choices a feat asks for beyond ability scores, read from its text. */
export interface FeatChoices {
  /** Skills to pick (Skilled: 3, Skill Expert / Prodigy: 1). */
  skills: number;
  /** Proficient skills to give Expertise (Skill Expert, Prodigy). */
  expertise: number;
  /** The ability the feat raises also gives its saving throw (Resilient). */
  save: boolean;
  /** Spells: the class lists to choose from (empty = every list), cantrips and 1st-level spells to pick, schools, spells given outright. */
  spells: { lists: string[]; cantrips: number; level1: number; schools: string[]; fixed: string[]; ability: boolean } | null;
}
const CASTER_LISTS = ['artificer', 'bard', 'cleric', 'druid', 'paladin', 'ranger', 'sorcerer', 'warlock', 'wizard'];
const NUM: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4 };
export function featChoices(text: string, preset = ''): FeatChoices {
  const t = text.replace(/\s+/g, ' ');
  const out: FeatChoices = { skills: 0, expertise: 0, save: false, spells: null };
  const sk = /proficiency in any combination of (one|two|three|four) skills or tools/i.exec(t) ?? /gain (?:proficiency in )?(one|two) skill(?:s)? (?:proficienc(?:y|ies) )?of your choice/i.exec(t) ?? /proficiency in (one|two) skills? of your choice/i.exec(t);
  if (sk) out.skills = NUM[sk[1].toLowerCase()] ?? 1;
  if (/choose one skill in which you have proficiency\. you gain expertise/i.test(t)) out.expertise = 1;
  if (/proficiency in saving throws using the chosen ability/i.test(t)) out.save = true;
  // Spells: lists named near "spell list" or "Choose a class:", counts of cantrips and 1st-level spells.
  const listSent = t.split(/(?<=\.)\s+/).find((x) => /spell list|choose a class:/i.test(x) && CASTER_LISTS.some((c) => new RegExp(`\\b${c}\\b`, 'i').test(x))) ?? '';
  let lists = CASTER_LISTS.filter((c) => new RegExp(`\\b${c}\\b`, 'i').test(listSent));
  const p = CASTER_LISTS.find((c) => new RegExp(`\\(${c}\\)`, 'i').test(preset));
  if (p) lists = [p];
  const cm = /learn (a|one|two|three) cantrips?\b/i.exec(t);
  const cantrips = cm ? NUM[cm[1].toLowerCase()] : /you learn one cantrip that requires an attack roll/i.test(t) ? 1 : 0;
  const level1 = /(?:choose|and) (?:one|a) (?:1st-level|level 1) spell|one 1st-level spell of your choice/i.test(t) ? 1 : 0;
  const sch = /must be from the (\w+) or (\w+) school/i.exec(t);
  const fixed = [...t.matchAll(/you learn the ([A-Z][\w’' ]+?) (?:spell|cantrip)\b/gi)].map((m) => m[1].trim()).filter((n) => !/of your choice/i.test(n));
  if (cantrips || level1 || fixed.length)
    out.spells = { lists, cantrips, level1, schools: sch ? [sch[1], sch[2]] : [], fixed, ability: /Intelligence, Wisdom, or Charisma is your spellcasting ability/i.test(t) };
  return out;
}

/** Prerequisites the sheet does not meet ("Level 4+, Strength or Dexterity 13+"); unknown parts are ignored. */
export function prereqProblems(sh: Sheet, text: string | null | undefined, scores?: Record<Ab, number>): string[] {
  if (!text) return [];
  const sc = scores ?? derive(sh).scores;
  const level = sh.classes.reduce((t, c) => t + c.levels, 0);
  const out: string[] = [];
  for (const part of text.split(/[,;]\s*/)) {
    const lv = /level (\d+)/i.exec(part);
    if (lv && level < Number(lv[1])) out.push(`Needs character level ${lv[1]}`);
    const ab = /((?:str|dex|con|int|wis|cha)\w*(?:\s+or\s+(?:str|dex|con|int|wis|cha)\w*)*)\s+(\d+)/i.exec(part);
    if (ab) {
      const opts = ab[1].split(/\s+or\s+/i).map((w) => w.slice(0, 3).toLowerCase() as Ab).filter((a) => a in sc);
      if (opts.length && !opts.some((a) => sc[a] >= Number(ab[2]))) out.push(`Needs ${ab[1]} ${ab[2]}`);
    }
    if (/spellcasting|pact magic/i.test(part) && !sh.classes.some((c) => casterOf(c) !== 'none')) out.push('Needs the Spellcasting or Pact Magic feature');
  }
  return out;
}

/** Species traits that only restate what the sheet already has in its own fields. */
export const SPECIES_SKIP = /^(ability score increases?|ability scores|creature type|type|size|speed|age|alignment)$/i;

/** A species record as the sheet rules file carries it (traits are `{ n, t }`). */
export interface RSpecies { slug: string; name: string; rs: string; parent: string; speed?: number | null; traits: { n: string; t: string }[] }

/**
 * The 2024 lineages (Elf, Gnome, Tiefling, Goliath, Dragonborn) whose parent record lists every lineage's traits;
 * empty for other species. A 2014 subrace is a whole variant and keeps its parent's traits.
 */
export function lineagesOf(sp: RSpecies, all: RSpecies[]): RSpecies[] {
  return sp.rs === '2024' && !sp.parent ? all.filter((x) => x.parent === sp.slug) : [];
}

/**
 * The traits a species gives: a 2024 lineage keeps only its parent's shared traits (not the other lineages'
 * spells and resistances) plus its own; its own Darkvision replaces the parent's.
 */
export function speciesTraits(sp: RSpecies, parent: RSpecies | null | undefined, all: RSpecies[]): { n: string; t: string }[] {
  if (!parent) {
    const kids = lineagesOf(sp, all);
    if (!kids.length) return sp.traits ?? [];
    const lin = new Set(kids.flatMap((k) => k.traits.map((t) => t.n)));
    return (sp.traits ?? []).filter((t) => !lin.has(t.n));
  }
  if (parent.rs !== '2024') return [...(parent.traits ?? []), ...(sp.traits ?? [])];
  const lin = new Set(all.filter((x) => x.parent === parent.slug).flatMap((k) => k.traits.map((t) => t.n)));
  const ownDv = sp.traits.some((t) => /^darkvision/i.test(t.n));
  const shared = (parent.traits ?? []).filter((t) => !lin.has(t.n) && !(ownDv && /^darkvision/i.test(t.n)));
  return [...shared, ...(sp.traits ?? [])];
}

/** A trait that raises walking speed ("Your Movement Speed increases to 35 feet"). */
export function speciesSpeed(traits: { n: string; t: string }[]): number | null {
  for (const t of traits) {
    const m = /speed increases to (\d+) feet/i.exec(t.t);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * The skills a species' traits give: fixed ones ("proficiency in the Perception skill") and choices ("the Insight,
 * Perception, or Survival skill", "two skills of your choice"). Rest-by-rest swaps and conditional proficiency are left out.
 */
export function speciesSkills(traits: { n: string; t: string }[]): { fixed: string[]; choose: { n: number; from: string[]; trait: string }[] } {
  const all = SKILLS.map(([, n]) => n);
  const fixed: string[] = [];
  const choose: { n: number; from: string[]; trait: string }[] = [];
  for (const tr of traits) {
    // Sentence by sentence, and clause by clause ("…the Athletics skill, and you count as one size larger…").
    for (const sent of tr.t.split(/(?<=\.)\s+|,\s*and\s+(?=you\b)|;\s*/)) {
      if (!/proficien\w* (?:in|with)\b[^.]*\bskills?\b/i.test(sent) || /^whenever|considered proficient|finish (?:a|this|the)\b/i.test(sent.trim())) continue;
      const names = all.filter((n) => new RegExp(`\\b${n}\\b`, 'i').test(sent));
      const num = /\b(one|two|three)\b(?:[^.]*?)\b(?:skills?|of the following)/i.exec(sent)?.[1]?.toLowerCase();
      const n = { one: 1, two: 2, three: 3 }[num ?? ''] ?? 1;
      const isChoice = /of your choice|your choice of|one of|two of|\bor\b/i.test(sent);
      if (!isChoice) fixed.push(...names);
      else choose.push({ n, from: names.length > n ? names : all, trait: tr.n });
    }
  }
  return { fixed: [...new Set(fixed)], choose };
}

/** "Origin feat of your choice" (2024 Human Versatile). */
export const speciesOriginFeat = (traits: { n: string; t: string }[]) => traits.some((t) => /origin feat of your choice/i.test(t.t));

/** Worn armour or shields the character is not trained with (from their grants and the Armor line). */
export function armorProblems(sh: Sheet, armor: string[]): string[] {
  const have = [...armor, sh.profs.armor].join(', ').toLowerCase();
  const can = (w: string) => /all armou?r/.test(have) || new RegExp(`${w} armou?r`).test(have);
  const out: string[] = [];
  for (const i of sh.inventory) {
    if (!i.equipped) continue;
    if (i.kind === 'shield' && !/shields?/.test(have)) out.push(i.name);
    if (i.kind !== 'armor') continue;
    const w = /dex\s*\(max/i.test(i.ac) ? 'medium' : /dex/i.test(i.ac) ? 'light' : /\d/.test(i.ac) ? 'heavy' : '';
    if (w && !can(w)) out.push(i.name);
  }
  return out;
}

/** A background's skill line -> the fixed skills and the choice it offers. */
export function backgroundSkills(text: string | null | undefined): { fixed: string[]; choose: number; from: string[] } {
  const t = String(text ?? '');
  const names = SKILLS.map(([, n]) => n).filter((n) => new RegExp(`\\b${n}\\b`, 'i').test(t));
  if (!/choose|of your choice|or\b/i.test(t)) return { fixed: names, choose: 0, from: [] };
  const num = /\b(one|two|three|four)\b/i.exec(t)?.[1]?.toLowerCase();
  const n = { one: 1, two: 2, three: 3, four: 4 }[num ?? 'one'] ?? 1;
  if (/^choose|from among|^\s*\w+ (?:of|from)/i.test(t.trim()) && names.length > n) return { fixed: [], choose: n, from: names };
  // "Insight and one … skill of your choice": the named ones are given, the rest is a free pick.
  const fixed = names.slice(0, 1);
  return { fixed, choose: n, from: SKILLS.map(([, nm]) => nm).filter((x) => !fixed.includes(x)) };
}

/** Species ability bonuses ("Dex +2", "any +1") -> the fixed ones and the free choices. */
export function speciesBonuses(list: string[] | null | undefined): { fixed: Partial<Record<Ab, number>>; any: number[] } {
  const fixed: Partial<Record<Ab, number>> = {};
  const any: number[] = [];
  for (const b of list ?? []) {
    const m = /^(\w+)\s*\+(\d)/.exec(b.trim());
    if (!m) continue;
    const a = m[1].slice(0, 3).toLowerCase();
    if (a === 'any') any.push(Number(m[2]));
    else if ((ABILITIES as readonly string[]).includes(a)) fixed[a as Ab] = (fixed[a as Ab] ?? 0) + Number(m[2]);
  }
  return { fixed, any };
}

/** Replaces the grant of one source (species, background, a feat). */
export function setGrant(sh: Sheet, g: Grant): void {
  sh.grants = sh.grants.filter((x) => x.src !== g.src);
  sh.grants.push(g);
}

// ---------------------------------------------------------------------------- spells known / prepared

export interface SpellLimit { cls: string; cantrips: number | null; leveled: number | null; mode: 'prepared' | 'known' | 'spellbook'; haveCantrips: number; haveLeveled: number }

/** Cantrips and spells each casting class may have, from its table (2014 prepared casters: ability + level). */
export function spellLimits(sh: Sheet, classes: RClass[]): SpellLimit[] {
  const d = derive(sh);
  return sh.classes
    .filter((c) => c.levels > 0 && casterOf(c) !== 'none')
    .map((c) => {
      const r = classes.find((x) => x.slug === c.slug);
      const row = r?.levels?.[c.levels - 1];
      const b = baseSlug(c);
      const ab = castAbilityOf(c);
      const m = ab ? d.mods[ab] : 0;
      let leveled: number | null = row?.p ?? row?.k ?? null;
      let mode: SpellLimit['mode'] = row?.p != null ? 'prepared' : 'known';
      const is2014 = !c.slug.endsWith('-2024');
      if (is2014 && ['cleric', 'druid', 'wizard'].includes(b)) (leveled = Math.max(1, m + c.levels)), (mode = 'prepared');
      if (is2014 && ['paladin', 'artificer'].includes(b)) (leveled = c.levels < (b === 'paladin' ? 2 : 1) ? 0 : Math.max(1, m + Math.floor(c.levels / 2))), (mode = 'prepared');
      if (casterOf(c) === 'third' && !r) leveled = null;
      const psm = profaneSoul(c) ? profaneSoulMagic(c.levels) : null;
      if (psm) (leveled = psm.known), (mode = 'known');
      const mine = sh.spells.filter((s) => s.cls === c.name);
      const lv = mine.filter((s) => s.level > 0);
      const counted = mode === 'prepared' && b === 'wizard' ? lv.filter((s) => s.prepared) : mode === 'prepared' && !['cleric', 'druid', 'paladin', 'artificer'].includes(b) ? lv : mode === 'prepared' ? lv.filter((s) => s.prepared) : lv;
      return { cls: c.name, cantrips: psm?.cantrips ?? row?.c ?? null, leveled, mode: b === 'wizard' ? 'spellbook' : mode, haveCantrips: mine.length - lv.length, haveLeveled: counted.length };
    });
}

/**
 * Whether a newly added spell of `level` for class `cls` should start prepared: a leveled spell is ticked while the
 * class still has room under its prepared (or known) limit, so picking spells also fills the prepared count.
 */
export function roomToPrepare(sh: Sheet, classes: RClass[], cls: string, level: number): boolean {
  if (!level) return false;
  const l = spellLimits(sh, classes).find((x) => x.cls === cls);
  return !!l && l.leveled != null && l.haveLeveled < l.leveled;
}

// ---------------------------------------------------------------------------- class resources

export interface Resource { key: string; label: string; value: string; max: number; used: number; rest: 'short' | 'long' | ''; names?: string[] }

/** The Metamagic options on the sheet: talents (picker or level-up) and "Metamagic: X" features, once each. */
export function metamagicPicked(sh: Sheet): string[] {
  const out: string[] = [];
  const add = (n: string) => { const v = n.trim(); if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v); };
  sh.talents.filter((t) => /^metamagic-/.test(t.slug) || /^metamagic\b/i.test(t.source)).forEach((t) => add(t.name));
  sh.features.filter((f) => /^metamagic:\s/i.test(f.name)).forEach((f) => add(f.name.replace(/^metamagic:\s*/i, '')));
  return out;
}

const RES: Record<string, [label: string, kind: 'uses' | 'die' | 'plus' | 'ft' | 'n', rest?: 'short' | 'long']> = {
  rage_count: ['Rage', 'uses', 'long'], rage_damage_bonus: ['Rage damage', 'plus'], brutal_critical_dice: ['Brutal Critical dice', 'n'],
  bardic_inspiration_die: ['Bardic Inspiration die', 'die'], song_of_rest_die: ['Song of Rest die', 'die'],
  channel_divinity_charges: ['Channel Divinity', 'uses', 'short'], destroy_undead_cr: ['Destroy Undead CR', 'n'],
  wild_shape_uses: ['Wild Shape', 'uses', 'short'], wild_shape_max_cr: ['Wild Shape max CR', 'n'],
  action_surges: ['Action Surge', 'uses', 'short'], indomitable_uses: ['Indomitable', 'uses', 'long'], second_wind_uses: ['Second Wind', 'uses', 'short'],
  extra_attacks: ['Extra attacks', 'n'], weapon_mastery: ['Weapon Mastery', 'n'],
  ki_points: ['Ki points', 'uses', 'short'], focus_points: ['Focus Points', 'uses', 'short'], martial_arts: ['Martial Arts die', 'die'], martial_arts_die: ['Martial Arts die', 'die'],
  unarmored_movement: ['Unarmored Movement', 'ft'], unarmored_movement_bonus: ['Unarmored Movement', 'ft'], aura_range: ['Aura range', 'ft'],
  sneak_attack: ['Sneak Attack', 'die'], sorcery_points: ['Sorcery Points', 'uses', 'long'], metamagic_known: ['Metamagic options', 'n'],
  invocations_known: ['Eldritch Invocations', 'n'], eldritch_invocations: ['Eldritch Invocations', 'n'], arcane_recovery_levels: ['Arcane Recovery (slot levels)', 'n'],
  'Hemocraft Die': ['Hemocraft die', 'die'], 'Blood Curses Known': ['Blood curses known', 'n'],
  'Infusions Known': ['Infusions known', 'n'], 'Infused Items': ['Infused items', 'n'],
};

/** The class table's own columns at the character's levels (rages, ki, sneak attack…), with uses to track. */
export function resources(sh: Sheet, classes: RClass[]): Resource[] {
  const out: Resource[] = [];
  for (const c of sh.classes) {
    const r = classes.find((x) => x.slug === c.slug);
    const x = r?.levels?.[c.levels - 1]?.x ?? {};
    const arc = [6, 7, 8, 9].filter((l) => Number(x[`mystic_arcanum_level_${l}`]) > 0);
    for (const [k, v] of Object.entries(x)) {
      const def = RES[k];
      if (!def) continue;
      const [label, kind, rest] = def;
      let value = '';
      let max = 0;
      if (kind === 'die') {
        if (typeof v === 'string' && /^\d*d\d+$/.test(v)) value = v;
        else if (v && typeof v === 'object') value = `${(v as any).dice_count}d${(v as any).dice_value}`;
        else if (Number(v) > 0) value = `d${v}`;
      } else {
        const num = Number(v);
        if (!Number.isFinite(num) || num <= 0) continue;
        if (kind === 'uses') (max = num), (value = String(num));
        else value = kind === 'plus' ? `+${num}` : kind === 'ft' ? `+${num} ft` : String(num);
      }
      if (!value) continue;
      const key = `${c.slug || c.name}:${k}`;
      if (out.some((o) => o.key === key || (o.label === label && o.value === value))) continue;
      // 2024 rules: Channel Divinity, Wild Shape and Second Wind give back one use on a short rest; the sheet resets them on a long rest.
      const r2024 = c.slug.endsWith('-2024');
      const rr = rest === 'short' && r2024 && ['channel_divinity_charges', 'wild_shape_uses', 'second_wind_uses'].includes(k) ? 'long' : rest ?? '';
      const names = k === 'metamagic_known' ? metamagicPicked(sh) : undefined;
      out.push({ key, label: `${label} (${c.name})`, value, max, used: Math.min(max, sh.resUsed[key] ?? 0), rest: rr as Resource['rest'], ...(names ? { names } : {}) });
    }
    if (baseSlug(c) === 'blood-hunter') {
      const L = c.levels;
      const bm = L >= 17 ? 4 : L >= 13 ? 3 : L >= 6 ? 2 : 1;
      const key = `${c.slug}:blood_maledict`;
      out.push({ key, label: `Blood Maledict (${c.name})`, value: String(bm), max: bm, used: Math.min(bm, sh.resUsed[key] ?? 0), rest: 'short' });
      if (/mutant/i.test(c.subclass) && L >= 3) {
        const mk = `${c.slug}:mutagens`;
        const mut = L >= 15 ? 3 : L >= 7 ? 2 : 1;
        out.push({ key: mk, label: `Mutagens created (${c.name})`, value: String(mut), max: mut, used: Math.min(mut, sh.resUsed[mk] ?? 0), rest: 'short' });
        out.push({ key: `${c.slug}:formulas`, label: `Formulas known (${c.name})`, value: String(L >= 18 ? 8 : L >= 15 ? 7 : L >= 11 ? 6 : L >= 7 ? 5 : 4), max: 0, used: 0, rest: '' });
      }
    }
    if (arc.length) out.push({ key: `${c.slug}:arcanum`, label: `Mystic Arcanum (${c.name})`, value: arc.map((l) => `${ord(l)}`).join(', '), max: 0, used: 0, rest: '' });
  }
  return out;
}
const ord = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

/** A rest resets the resources it covers (a long rest covers all of them). */
export function restResources(sh: Sheet, res: Resource[], kind: 'short' | 'long'): void {
  for (const r of res) if (kind === 'long' || r.rest === 'short') delete sh.resUsed[r.key];
}

// ============================================================================ magic items
const GIANT: Record<string, number> = { hill: 21, stone: 23, frost: 23, fire: 25, cloud: 27, storm: 29 };
/**
 * A magic item from the Codex -> an inventory item with the effects the sheet can count (bonuses to AC, saves,
 * spell attacks; set ability scores; advantage on skills). What it cannot count stays in the notes.
 */
type EquipRow = Parameters<typeof itemFromCodex>[0] & { rs?: string };
const PREFER = ['longsword', 'longbow', 'light crossbow', 'plate', 'shield'];
/** "Crossbow, heavy" -> "heavy crossbow". */
const plainName = (n: string) => { const p = n.toLowerCase().split(/,\s*/); return p.length === 2 ? `${p[1]} ${p[0]}` : n.toLowerCase(); };
/**
 * The mundane item a magic weapon or armour is made from: "Weapon (longsword)" -> Longsword; "Weapon (any crossbow)"
 * -> a crossbow named in the item's name, else the most common one. Null when the type names no base.
 */
export function magicBase(x: { name: string; type?: string | null; rs?: string }, equipment: EquipRow[]): EquipRow | null {
  const type = (x.type ?? '').toLowerCase();
  const cat = type.startsWith('weapon') ? 'weapon' : type.startsWith('armor') ? (/shield/.test(type) || /shield/i.test(x.name) ? 'shield' : 'armor') : '';
  if (!cat) return null;
  let pool = equipment.filter((e) => e.category === cat && (!x.rs || !e.rs || e.rs === x.rs));
  if (!pool.length) pool = equipment.filter((e) => e.category === cat);
  if (cat === 'shield') return pool[0] ?? null;
  const name = x.name.toLowerCase();
  const inner = (/\(([^)]+)\)/.exec(type)?.[1] ?? '').trim();
  const exact = pool.find((e) => plainName(e.name) === inner || plainName(e.name) === inner.replace(/s$/, ''));
  if (exact) return exact;
  const named = pool.filter((e) => name.includes(plainName(e.name))).sort((a, b) => b.name.length - a.name.length)[0];
  if (named) return named;
  const word = /^any (\w+)/.exec(inner)?.[1]?.replace(/s$/, '');
  const hint = word && !/^(one|ammunition|light|medium|heavy)$/.test(word) ? word : ['sword', 'axe', 'bow', 'crossbow', 'hammer', 'mace', 'spear', 'dagger', 'whip'].filter((w) => name.includes(w)).pop();
  if (!hint) return null;
  const fits = pool.filter((e) => plainName(e.name).includes(hint));
  return fits.find((e) => PREFER.includes(plainName(e.name))) ?? fits.sort((a, b) => /simple/i.test(b.subcategory ?? '') as any - (/simple/i.test(a.subcategory ?? '') as any))[0] ?? null;
}

export function magicItemFromCodex(x: { slug: string; name: string; type?: string | null; rarity?: string | null; attunement?: string | null; rs?: string }, equipment: EquipRow[] = []): { item: Item; attack: Attack | null } {
  const name = x.name;
  const type = (x.type ?? '').toLowerCase();
  const plus = Number(/\+(\d)/.exec(name)?.[1] ?? 0);
  const mods: EffMod[] = [];
  const add = (target: string, kind: EffKind, value = 0) => mods.push({ target, kind, value });
  let kind: Item['kind'] = 'magic';
  let acBonus = 0;
  let attack: Attack | null = null;
  const n = name.toLowerCase();
  const baseRow = magicBase(x, equipment);
  let baseAc = '';
  if (baseRow && baseRow.category !== 'weapon') (kind = baseRow.category as Item['kind']), (acBonus = plus), (baseAc = baseRow.armor_class ?? '');
  else if (/^armor\b|armor,|plate|mail|leather|breastplate/.test(n) && type.startsWith('armor') && plus) (kind = 'armor'), (acBonus = plus);
  else if (/shield/.test(n) && plus) (kind = 'shield'), (acBonus = plus);
  else if (type.startsWith('weapon') && !/ammunition/.test(type) && !/ammunition|arrow\b/.test(n)) {
    kind = 'weapon';
    const b = baseRow ? itemFromCodex(baseRow).attack : null;
    attack = b
      ? { ...b, name, magic: plus, notes: [`Base weapon: ${baseRow!.name}`, b.notes].filter(Boolean).join('. ') }
      : { name, ability: 'str', prof: true, magic: plus, misc: 0, damage: '', type: '', addMod: true, notes: 'Set the damage dice and the ability (Finesse: Str or Dex).', extra: '' };
  } else if (/ammunition/.test(n) && plus) add('damage', 'bonus', 0);
  if (/^(ring|cloak) of protection/.test(n)) add('ac', 'bonus', 1), add('save:all', 'bonus', 1);
  if (/^bracers of defense/.test(n)) add('ac', 'bonus', 2);
  if (/^stone of good luck|^luckstone/.test(n)) add('skill:all', 'bonus', 1), add('save:all', 'bonus', 1);
  if (/^gauntlets of ogre power/.test(n)) add('str', 'set', 19);
  if (/^headband of intellect/.test(n)) add('int', 'set', 19);
  if (/^amulet of health/.test(n)) add('con', 'set', 19);
  const giant = /^belt of (\w+) giant strength/.exec(n);
  if (giant && GIANT[giant[1]]) add('str', 'set', GIANT[giant[1]]);
  const ioun = /^ioun stone.*\((\w+)\)/.exec(n);
  if (ioun) {
    const ab: Record<string, string> = { strength: 'str', agility: 'dex', fortitude: 'con', insight: 'wis', intellect: 'int', leadership: 'cha' };
    if (ab[ioun[1]]) add(ab[ioun[1]], 'bonus', 2);
    if (ioun[1] === 'protection') add('ac', 'bonus', 1);
    if (ioun[1] === 'mastery') add('save:all', 'bonus', 1), add('skill:all', 'bonus', 1);
  }
  if (/^(cloak|boots) of elvenkind/.test(n)) add('skill:stealth', 'adv');
  if (/^eyes of the eagle/.test(n)) add('skill:perception', 'adv');
  if (/^gloves of thievery/.test(n)) add('skill:sleight', 'bonus', 5);
  if (/^boots of striding and springing/.test(n)) add('speed', 'set', 30);
  if (/^robe of the archmagi/.test(n)) add('spelldc', 'bonus', 2), add('spellatk', 'bonus', 2);
  if (plus && /wand of the war mage|rod of the pact keeper|amulet of the devout|arcane grimoire|moon sickle|all-purpose tool|bloodwell vial|rhythm-maker|staff of the woodlands/.test(n)) {
    add('spellatk', 'bonus', plus);
    if (!/wand of the war mage/.test(n)) add('spelldc', 'bonus', plus);
  }
  const attune = !!x.attunement;
  const item: Item = {
    name, slug: x.slug, kind, qty: 1, weight: Number(baseRow?.weight ?? 0) || 0, equipped: true, ac: baseAc, acBonus, attuned: false, attune, mods, cost: '',
    notes: [x.rarity, attune && `requires attunement${x.attunement && x.attunement !== 'requires attunement' ? ` ${x.attunement}` : ''}`].filter(Boolean).join(', '),
  };
  return { item, attack };
}

/** Class options that are picked and kept (not spells): how many each class lets you know now, and how many the sheet has. */
export interface OptionLimit { type: string; cls: string; label: string; max: number; have: number }
/** Metamagic options a sorcerer of this level knows: 2014 two at 3rd, +1 at 10th and 17th; 2024 two at 2nd, +2 at 10th and 17th. */
export function metamagicKnown(rs: string, L: number): number {
  const table: [number, number][] = rs === '2024' ? [[2, 2], [10, 4], [17, 6]] : [[3, 2], [10, 3], [17, 4]];
  return table.reduce((n, [lv, v]) => (L >= lv ? v : n), 0);
}
export function optionLimits(sh: Sheet, options: { slug: string; type: string; cls?: string }[]): OptionLimit[] {
  const at = (L: number, table: [number, number][]) => table.reduce((n, [lv, v]) => (L >= lv ? v : n), 0);
  const bySlug = new Map(options.map((o) => [o.slug, o]));
  // Counted per class: a fighter/paladin's fighting styles are two separate choices.
  // Older level-ups wrote a pick as a feature ("Metamagic: Twinned Spell" from "Sorcerer 3"): those count too.
  // Counted by name, so a pick that is both a talent and such a feature counts once.
  const have = (type: string, cls: string) => new Set([
    ...sh.talents.filter((t) => {
      const o = t.slug ? bySlug.get(t.slug) : undefined;
      return o && o.type === type && (!o.cls || o.cls.toLowerCase() === cls.toLowerCase());
    }).map((t) => t.name.trim().toLowerCase()),
    ...sh.features.filter((f) => f.name.startsWith(`${type}: `) && f.source.toLowerCase().startsWith(cls.toLowerCase())).map((f) => f.name.slice(type.length + 2).trim().toLowerCase()),
  ]).size;
  const out: OptionLimit[] = [];
  const push = (type: string, cls: string, label: string, max: number) => max > 0 && out.push({ type, cls, label, max, have: have(type, cls) });
  for (const c of sh.classes) {
    if (c.levels <= 0) continue;
    const L = c.levels, b = baseSlug(c);
    // 2024: only Metamagic is a class option here (the others are feats or not in the Codex yet).
    if (c.slug.endsWith('-2024')) {
      if (b === 'sorcerer') push('Metamagic', c.name, 'metamagic options', metamagicKnown('2024', L));
      continue;
    }
    if (b === 'warlock') push('Eldritch Invocation', c.name, 'eldritch invocations', at(L, [[2, 2], [5, 3], [7, 4], [9, 5], [12, 6], [15, 7], [18, 8]]));
    if (b === 'fighter' && /battle ?master/i.test(c.subclass)) push('Battle Master Maneuver', c.name, 'maneuvers', at(L, [[3, 3], [7, 5], [10, 7], [15, 9]]));
    if (b === 'fighter') push('Fighting Style', c.name, 'fighting styles', at(L, [[1, 1], ...(/champion/i.test(c.subclass) ? [[10, 2] as [number, number]] : [])]));
    if (b === 'paladin' || b === 'ranger') push('Fighting Style', c.name, 'fighting styles', at(L, [[2, 1]]));
    if (b === 'sorcerer') push('Metamagic', c.name, 'metamagic options', metamagicKnown('2014', L));
    if (b === 'fighter' && /rune ?knight/i.test(c.subclass)) push('Rune', c.name, 'runes', at(L, [[3, 2], [7, 3], [10, 4], [15, 5]]));
    if (b === 'artificer') push('Artificer Infusion', c.name, 'infusions', at(L, [[2, 4], [6, 6], [10, 8], [14, 10], [18, 12]]));
    if (b === 'monk' && /four elements/i.test(c.subclass)) push('Elemental Discipline', c.name, 'elemental disciplines', at(L, [[3, 1], [6, 2], [11, 3], [17, 4]]));
    if (b === 'blood-hunter') {
      push('blood-curse', c.name, 'blood curses', at(L, [[2, 1], [6, 2], [10, 3], [14, 4], [18, 5]]));
      if (/mutant/i.test(c.subclass)) push('mutagen', c.name, 'mutagen formulas', at(L, [[3, 4], [7, 5], [11, 6], [15, 7], [18, 8]]));
    }
  }
  return out;
}

// ============================================================================ starting equipment, languages, choices
// Pure helpers for the build choices the rules ask for at character creation: the starting kit of the class and
// background, the languages, a 2024 Fighting Style and Weapon Mastery. The sheet script draws the dialogs.

export const STANDARD_LANGUAGES = ['Common', 'Common Sign Language', 'Draconic', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc'];
export const RARE_LANGUAGES = ['Abyssal', 'Celestial', 'Deep Speech', 'Druidic', 'Infernal', 'Primordial', 'Sylvan', "Thieves' Cant", 'Undercommon'];
const ALL_LANGS = [...STANDARD_LANGUAGES, ...RARE_LANGUAGES, 'Aquan', 'Auran', 'Ignan', 'Terran', 'Gith', 'Leonin', 'Loxodon', 'Minotaur', 'Quori', 'Riedran', 'Sphinx', 'Vedalken', 'Grung', 'Aarakocra', 'Gnoll', 'Kraul', 'Merfolk', 'Sahuagin', 'Thri-kreen', 'Tortle', 'Yuan-ti', 'Bothii'];
const WORD_N: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };

/** "You can speak, read, and write Common, Elvish, and one extra language of your choice." -> the languages it names and how many more. */
export function languagesFromText(text: string): { fixed: string[]; choose: number } {
  const t = String(text ?? '');
  const fixed = ALL_LANGS.filter((l) => new RegExp(`\\b${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t) && !(l === 'Common' && /Common Sign/.test(t) && !/Common(?! Sign)/.test(t)));
  const m = /\b(a|an|one|two|three|four)\s+(?:extra|other|additional|more)?\s*languages?\b[^.]*\b(?:choice|choose|agree)/i.exec(t) ?? /\b(a|an|one|two|three|four)\s+(?:extra|other|additional)\s+languages?\b/i.exec(t);
  return { fixed, choose: m ? WORD_N[m[1].toLowerCase()] ?? 1 : 0 };
}

/** The languages written on the sheet: what the choices gave plus the hand-typed Languages line. */
export function knownLanguages(sh: Sheet): string[] {
  const out: string[] = [];
  const add = (x: string) => { const v = x.trim(); if (v && !/^(none|—|-)$/i.test(v) && !out.some((y) => y.toLowerCase() === v.toLowerCase())) out.push(v); };
  granted(sh).profs.languages.forEach((l) => String(l).split(/\s*(?:,|;|\band\b)\s*/).forEach(add));
  sh.profs.languages.split(/\s*(?:,|;|\n)\s*/).forEach(add);
  return out;
}

/**
 * How many languages the character should know, as far as the sheet can tell: 2024 = Common plus two (a choice at
 * creation, not the species'); 2014 = the race's (when the Codex says) plus the background's "two of your choice".
 * Null when it can't tell (a race whose languages the Codex doesn't list).
 */
export function languagesWanted(sh: Sheet, race: { fixed: string[]; choose: number } | null, bgText: string | null | undefined): number | null {
  const bg = (() => {
    const m = /\b(one|two|three|any one|any two)\b/i.exec(String(bgText ?? ''));
    return m && /choice|any/i.test(String(bgText ?? '')) ? WORD_N[m[1].replace(/^any\s+/i, '').toLowerCase()] ?? 0 : 0;
  })();
  // Class features that teach languages: Thieves' Cant (2024: it and one more), Druidic, 2024 Ranger Deft Explorer (two).
  const has = (re: RegExp) => sh.features.some((f) => re.test(f.name.trim()));
  const cls = (has(/^thieves'? cant$/i) ? (sh.ruleset === '2024' ? 2 : 1) : 0) + (has(/^druidic$/i) ? 1 : 0) + (sh.ruleset === '2024' && has(/^deft explorer$/i) ? 2 : 0);
  if (sh.ruleset === '2024') return 3 + bg + cls;
  if (!race) return null;
  return race.fixed.length + race.choose + bg + cls;
}

/** One thing a starting kit hands out. */
export type KitPick =
  | { n: number; name: string; idx?: string }
  | { gp?: number; sp?: number; cp?: number }
  | { n: number; any: string[]; desc?: string }
  | { n: number; oneOf: { name: string; idx?: string; n?: number }[]; desc?: string };
export interface Kit { fixed: KitPick[]; groups: { desc: string; options: { picks: KitPick[] }[] }[] }

const WORDNUM = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|twenty)\b\s*/i;
const NUMS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20 };
/** "20 Arrows", "a pouch containing 10 gp", "14 GP" -> picks. */
export function picksFromText(list: string): KitPick[] {
  const out: KitPick[] = [];
  const parts = String(list)
    .replace(/\.\s*$/, '')
    .split(/\s*,\s*(?:and\s+)?|\s*;\s*|\s+and\s+(?=(?:a|an|one|two|\d+)\b)/i)
    .map((x) => x.trim())
    .filter(Boolean);
  for (let p of parts) {
    p = p.replace(/^and\s+/i, '');
    const coin = /(\d+)\s*(gp|sp|cp)\b/i.exec(p);
    if (coin) {
      out.push({ [coin[2].toLowerCase()]: Number(coin[1]) } as KitPick);
      const rest = p.replace(/\s*(containing|with)\s+\d+\s*(gp|sp|cp)\b.*/i, '').replace(/^\d+\s*(gp|sp|cp)\b.*$/i, '').trim();
      if (rest) out.push({ n: 1, name: rest.replace(WORDNUM, '').replace(/^\w/, (m) => m.toUpperCase()) });
      continue;
    }
    let n = 1;
    const d = /^(\d+)\s+/.exec(p);
    if (d) { n = Number(d[1]); p = p.slice(d[0].length); }
    else {
      const w = WORDNUM.exec(p);
      if (w) { n = NUMS[w[1].toLowerCase()] ?? 1; p = p.slice(w[0].length); }
    }
    p = p.replace(/^(set of|suit of)\s+/i, '').trim();
    if (p) out.push({ n, name: p.replace(/^\w/, (m) => m.toUpperCase()) });
  }
  return out;
}

/** A background's equipment as written ("Choose A or B: (A) …; or (B) 50 GP", or a 2014 list) -> a kit. */
export function kitFromText(text: string | null | undefined): Kit | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const opts = [...t.matchAll(/\(([A-C])\)\s*([^()]+?)(?=;?\s*(?:or\s*)?\([A-C]\)|$)/g)].map((m) => m[2].replace(/;?\s*or\s*$/i, '').trim());
  if (opts.length > 1) return { fixed: [], groups: [{ desc: t, options: opts.map((o) => ({ picks: picksFromText(o) })) }] };
  return { fixed: [], groups: [{ desc: t, options: [{ picks: picksFromText(t) }] }] };
}

const norm = (x: string) => x.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z]/g, '');
/** The Codex item a kit names ("Arrows", "Dungeoneer's Pack", "Clothes, Traveler's"), in the sheet's rules first. */
export function findItem<T extends { name: string; slug: string; rs: string }>(name: string, idx: string | undefined, all: T[], rs: string): T | null {
  const want = norm(name);
  const tries = [want, want.replace(/s$/, ''), `${want}s`, want.replace(/es$/, '')];
  for (const pass of [rs, rs === '2024' ? '2014' : '2024']) {
    const pool = all.filter((x) => x.rs === pass);
    if (idx) {
      const bySlug = pool.find((x) => x.slug === (pass === '2024' ? `${idx}-2024` : idx));
      if (bySlug) return bySlug;
    }
    for (const w of tries) {
      const hit = pool.find((x) => norm(x.name) === w);
      if (hit) return hit;
    }
  }
  return null;
}

const MUSIC = /^(bagpipes|drum|dulcimer|flute|horn|lute|lyre|pan flute|shawm|viol)$/i;
const GAMING = /^(dice( set)?|playing card set|playing cards|dragonchess( set)?|three-dragon ante( set)?)$/i;
const ARTISAN = /(supplies|tools|utensils)$/i;
const NOT_ARTISAN = /^(thieves'|navigator's|disguise|forgery|herbalism|poisoner's)/i;
/** Items of an equipment category a kit offers ("Martial Weapons", "Musical Instruments", "Holy Symbols"). */
export function categoryItems<T extends { name: string; rs: string; category: string; subcategory?: string | null }>(cat: string, all: T[], rs: string): T[] {
  const pool = all.filter((x) => x.rs === rs);
  const sub = (x: T) => String(x.subcategory ?? '');
  const isW = (x: T) => x.category === 'weapon' || (rs === '2024' && /^quarterstaff$/i.test(x.name));
  const simple = (x: T) => isW(x) && (rs === '2014' ? /^simple/i.test(sub(x)) : /^(melee weapons|ranged weapons|arcane foci)$/i.test(sub(x)));
  const c = cat.toLowerCase();
  const test: (x: T) => boolean =
    c === 'simple weapons' ? simple
    : c === 'simple melee weapons' ? (x) => simple(x) && !/ranged/i.test(sub(x))
    : c === 'martial weapons' ? (x) => isW(x) && /^martial/i.test(sub(x))
    : c === 'martial melee weapons' ? (x) => isW(x) && /^martial melee/i.test(sub(x))
    : c === 'musical instruments' ? (x) => x.category === 'tool' && (/musical/i.test(sub(x)) || MUSIC.test(x.name))
    : c === 'gaming sets' ? (x) => x.category === 'tool' && (/gaming/i.test(sub(x)) || GAMING.test(x.name))
    : c === "artisan's tools" ? (x) => x.category === 'tool' && (/artisan/i.test(sub(x)) || (rs === '2014' && ARTISAN.test(x.name) && !NOT_ARTISAN.test(x.name)))
    : c === 'arcane foci' ? (x) => /arcane foci/i.test(sub(x)) || /^(crystal|orb|rod|staff|wand)$/i.test(x.name)
    : c === 'druidic foci' ? (x) => /druidic foci/i.test(sub(x)) || /^(sprig of mistletoe|totem|wooden staff|yew wand)$/i.test(x.name)
    : c === 'holy symbols' ? (x) => /^(amulet|emblem|reliquary)$/i.test(x.name)
    : (x) => sub(x).toLowerCase() === c;
  return pool.filter(test).sort((a, b) => a.name.localeCompare(b.name));
}

/** 2024 Weapon Mastery: how many kinds of weapon the classes let the character master (0 = none). */
export function masteryMax(sh: Sheet, classes: { slug: string; levels: { x?: Record<string, unknown> }[] }[]): number {
  let max = 0;
  for (const c of sh.classes) {
    if (c.levels <= 0 || !c.slug.endsWith('-2024')) continue;
    if (!sh.features.some((f) => /^weapon mastery$/i.test(f.name) && f.source.startsWith(`${c.name} `))) continue;
    const x = classes.find((r) => r.slug === c.slug)?.levels?.[c.levels - 1]?.x ?? {};
    max = Math.max(max, Number(x.weapon_mastery) || 2);
  }
  return max;
}

/** 2024 Fighting Style: how many the class features ask for, and how many fighting-style feats the sheet has. */
export function fightingStyles(sh: Sheet, feats: { name: string; category?: string | null; rs: string }[]): { want: number; have: number; source: string } {
  const styles = new Set(feats.filter((f) => /fighting/i.test(f.category ?? '')).map((f) => f.name.toLowerCase()));
  const asks = sh.features.filter((f) => /^(fighting style|additional fighting style)$/i.test(f.name) && !/^feat,/i.test(f.source));
  const have = sh.features.filter((f) => styles.has(f.name.toLowerCase())).length;
  // 2014 fighting styles are class options (talents), counted by optionLimits.
  return { want: sh.ruleset === '2024' ? asks.length : 0, have, source: asks[asks.length - 1]?.source ?? '' };
}

/** Extra hit points per level a trait or feat gives: Dwarven Toughness 1, Tough 2 (0 when none). */
export function hpPerLevelOf(text: string | null | undefined): number {
  const t = String(text ?? '');
  if (/hit point maximum increases by an amount equal to twice your (character )?level/i.test(t)) return 2;
  if (/hit point maximum increases by 1,? and it increases by 1 (again )?(every time|whenever) you gain a level/i.test(t)) return 1;
  return 0;
}

const COIN_CP = { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 } as const;
/** "10 gp", "5 sp", "1,500 gp" -> copper pieces (0 when it can't tell). */
export function costCp(cost: string | null | undefined): number {
  const m = /([\d,]+(?:\.\d+)?)\s*(pp|gp|ep|sp|cp)\b/i.exec(String(cost ?? ''));
  return m ? Math.round(Number(m[1].replace(/,/g, '')) * COIN_CP[m[2].toLowerCase() as keyof typeof COIN_CP]) : 0;
}
/** Takes a price out of a purse. Null if it can't pay. Coins stay as they are when exact; otherwise the rest is given back as gp, sp and cp. */
export function payCp(money: Sheet['money'], cp: number): Sheet['money'] | null {
  const total = Object.entries(COIN_CP).reduce((t, [k, v]) => t + (money[k as keyof typeof COIN_CP] ?? 0) * v, 0);
  if (cp > total) return null;
  const out = { ...money };
  let due = cp;
  for (const k of ['cp', 'sp', 'ep', 'gp', 'pp'] as const) {
    const use = Math.min(out[k], Math.floor(due / COIN_CP[k]));
    out[k] -= use;
    due -= use * COIN_CP[k];
  }
  if (!due) return out;
  const rest = total - cp;
  return { pp: 0, ep: 0, gp: Math.floor(rest / 100), sp: Math.floor((rest % 100) / 10), cp: rest % 10 };
}

const SIMPLE_W = ['club', 'dagger', 'greatclub', 'handaxe', 'javelin', 'light hammer', 'mace', 'quarterstaff', 'sickle', 'spear', 'dart', 'light crossbow', 'crossbow, light', 'shortbow', 'sling'];
const MARTIAL_W = ['battleaxe', 'blowgun', 'hand crossbow', 'crossbow, hand', 'heavy crossbow', 'crossbow, heavy', 'flail', 'glaive', 'greataxe', 'greatsword', 'halberd', 'lance', 'longbow', 'longsword', 'maul', 'morningstar', 'musket', 'net', 'pike', 'pistol', 'rapier', 'scimitar', 'shortsword', 'trident', 'war pick', 'warhammer', 'whip'];
const FINESSE_LIGHT_MARTIAL = ['rapier', 'scimitar', 'shortsword', 'whip', 'hand crossbow', 'crossbow, hand'];
/**
 * Is the character proficient with this weapon? Reads the weapon training the choices gave plus the typed
 * Weapons line. Null when the name isn't a standard weapon (a custom attack): the attack's own Prof box decides.
 */
export function weaponProficient(name: string, training: string[], typed: string): boolean | null {
  const n = name.toLowerCase().replace(/^\+\d\s+/, '').replace(/\s+\+\d$/, '');
  const base = [...SIMPLE_W, ...MARTIAL_W].filter((w) => n.includes(w)).sort((a, b) => b.length - a.length)[0];
  if (!base) return null;
  const have = [...training, typed].join(', ').toLowerCase();
  // No weapon training recorded at all (an older or hand-filled sheet): the Prof box decides.
  if (!have.replace(/[\s,]/g, '')) return null;
  const simple = SIMPLE_W.includes(base);
  if (/\bmartial weapons?\b(?! that)/.test(have)) return true;
  if (simple && /\bsimple weapons?\b/.test(have)) return true;
  if (!simple && /martial weapons? that have the finesse or light/.test(have) && FINESSE_LIGHT_MARTIAL.includes(base)) return true;
  // Named weapons ("Longswords", "Crossbows, light", "Hand crossbows").
  const words = base.split(/,\s*|\s+/).filter(Boolean);
  const forms = [base, `${base}s`, words.reverse().join(' '), `${words.join(' ')}s`];
  return forms.some((f) => have.includes(f));
}

/** One heading on the Features tab and the rows under it (indexes into `sh.features`). */
export interface FeatureGroup {
  title: string;
  /** A subclass heading under its class. */
  sub?: boolean;
  rows: { i: number; source: string; hidden: number[] }[];
}

const FEAT_SRC = /^feat\b|\((?:background|race) feat\)$/i;
/** "Destroy Undead (CR 1/2 or below)" and "Destroy Undead (CR 1 or below)" are one feature that improves. */
const baseName = (n: string) => n.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();

/**
 * The Features tab grouped by where each feature came from: each class (its subclass under it), the race,
 * the background, feats, then the rest. A feature listed at several levels (Domain Spells at 1, 3, 5…;
 * Destroy Undead at 5 and 8) shows once, as its highest-level entry; the generic "Divine Domain feature"
 * rows go once the subclass is chosen. Nothing is removed from the sheet: `hidden` lists the rows folded
 * into each shown row (Edit mode still shows them). Returns null when the player made their own headings.
 */
export function groupFeatures(sh: Sheet): FeatureGroup[] | null {
  if (sh.features.some((f) => f.heading)) return null;
  const lc = (s: string) => s.trim().toLowerCase();
  type Bucket = { title: string; sub?: boolean; prefix: string; ids: number[]; subclass?: string };
  const classes: Bucket[] = [];
  const subs: Bucket[] = [];
  for (const c of sh.classes) {
    classes.push({ title: `${c.name}${c.levels ? ` ${c.levels}` : ''}`, prefix: c.name, ids: [], subclass: c.subclass });
    subs.push({ title: c.subclass, sub: true, prefix: c.subclass, ids: [] });
  }
  const species: Bucket = { title: `${sh.ruleset === '2024' ? 'Species' : 'Race'}${sh.species.name ? `: ${sh.species.name}` : ''}`, prefix: '', ids: [] };
  const background: Bucket = { title: `Background${sh.background.name ? `: ${sh.background.name}` : ''}`, prefix: '', ids: [] };
  const feats: Bucket = { title: 'Feats', prefix: '', ids: [] };
  const other: Bucket = { title: classes.length || sh.species.name || sh.background.name ? 'Other' : 'Features', prefix: '', ids: [] };
  sh.features.forEach((f, i) => {
    const s = lc(f.source);
    if (FEAT_SRC.test(f.source)) return feats.ids.push(i);
    const pre = s.replace(/\s+\d+$/, '');
    const ci = classes.findIndex((c) => c.prefix && lc(c.prefix) === pre);
    if (ci >= 0) return classes[ci].ids.push(i);
    const si = subs.findIndex((c) => c.prefix && lc(c.prefix) === pre);
    if (si >= 0) return subs[si].ids.push(i);
    if (s && sh.species.name && s === lc(sh.species.name)) return species.ids.push(i);
    if (s && sh.background.name && s === lc(sh.background.name)) return background.ids.push(i);
    other.ids.push(i);
  });
  const lvl = (i: number) => Number(/\s(\d+)$/.exec(sh.features[i].source)?.[1] ?? 0);
  const rows = (b: Bucket): FeatureGroup['rows'] => {
    const ids = b.prefix ? [...b.ids].sort((x, y) => lvl(x) - lvl(y) || x - y) : b.ids;
    const placeholder = (n: string) => /^subclass features?$/i.test(n.trim()) || SUBCLASS_PLACEHOLDER.test(n.trim().replace(/\s+features?$/i, ''));
    const out: FeatureGroup['rows'] = [];
    const byName = new Map<string, { row: FeatureGroup['rows'][number]; all: number[] }>();
    const spare: number[] = [];
    for (const i of ids) {
      const f = sh.features[i];
      if (b.subclass && placeholder(f.name)) {
        spare.push(i);
        continue;
      }
      const k = b.prefix ? baseName(f.name) : '';
      const prev = k ? byName.get(k) : undefined;
      if (prev) {
        // The later (higher-level) entry is the one shown; the earlier ones fold into it.
        prev.row.hidden.push(prev.row.i);
        prev.row.i = i;
        prev.all.push(i);
        const ls = [...new Set(prev.all.map(lvl).filter(Boolean))];
        prev.row.source = ls.length ? `${b.prefix} ${ls.join(', ')}` : f.source;
        continue;
      }
      const r = { i, source: f.source, hidden: [] as number[] };
      out.push(r);
      if (k) byName.set(k, { row: r, all: [i] });
    }
    // The subclass placeholders ride on the class's first row, so Edit mode can still delete them.
    if (spare.length) {
      if (out.length) out[0].hidden.push(...spare);
      else out.push(...spare.map((i) => ({ i, source: sh.features[i].source, hidden: [] })));
    }
    return out;
  };
  const groups: FeatureGroup[] = [];
  const add = (b: Bucket) => {
    if (b.ids.length) groups.push({ title: b.title, ...(b.sub ? { sub: true } : {}), rows: rows(b) });
  };
  classes.forEach((c, k) => {
    add(c);
    add(subs[k]);
  });
  [species, background, feats, other].forEach(add);
  return groups;
}

/**
 * Feature and talent text the sheet saved from an older Codex data file was cut at 700–900 characters and
 * ends in "…". Puts the whole text back from the Codex (same name, same opening), in place. Returns how many.
 */
export function fillCutTexts(
  sh: Sheet,
  R: { classes?: any[]; subclasses?: any[]; species?: any[]; feats?: any[]; options?: any[] },
): number {
  const full = new Map<string, string[]>();
  const put = (n: unknown, t: unknown) => {
    if (typeof n !== 'string' || typeof t !== 'string' || !t) return;
    const k = n.trim().toLowerCase();
    full.set(k, [...(full.get(k) ?? []), t]);
  };
  for (const c of [...(R.classes ?? []), ...(R.subclasses ?? [])]) for (const f of c.features ?? []) put(f.n, f.t);
  for (const s of R.species ?? []) for (const t of s.traits ?? []) put(t.n, t.t);
  for (const f of [...(R.feats ?? []), ...(R.options ?? [])]) put(f.name, f.t);
  const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
  let n = 0;
  for (const f of [...sh.features, ...sh.talents]) {
    if (f.heading || !/…\s*$/.test(f.text)) continue;
    const head = flat(f.text.replace(/…\s*$/, ''));
    if (head.length < 40) continue;
    const hit = (full.get(f.name.trim().toLowerCase()) ?? []).find((t) => t.length > head.length && flat(t).startsWith(head));
    if (hit) {
      f.text = hit;
      n++;
    }
  }
  return n;
}
