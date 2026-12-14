// Tests for the 5e sheet calculations (src/lib/sheet5e.ts). Run: npm run test:sheet
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalize, newSheet, derive, mod, profBonus, spellSlots, pactMagic, parseAc, classFromCodex, itemFromCodex, type ClassEntry,
  planLevel, applyLevel, removeLevel, splitOptions, featAbility, profsFromText, backgroundSkills, prereqProblems, speciesBonuses, spellLimits, resources, restResources, fxFor, fxKeys, magicItemFromCodex, optionLimits, metamagicKnown, type RClass, type RSub,
} from '../src/lib/sheet5e.ts';

const cls = (p: Partial<ClassEntry>): ClassEntry => ({ slug: '', name: 'X', levels: 1, subclass: '', hitDie: 8, caster: 'none', castAbility: '', hp: [], ...p });
const sheet = (p: any) => normalize({ ruleset: '2014', ...p });

test('ability modifiers', () => {
  assert.deepEqual([1, 3, 8, 9, 10, 11, 12, 15, 20, 30].map(mod), [-5, -4, -1, -1, 0, 0, 1, 2, 5, 10]);
});

test('proficiency bonus by level', () => {
  assert.deepEqual([1, 4, 5, 8, 9, 12, 13, 16, 17, 20].map(profBonus), [2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
});

test('normalize fills a blank sheet and survives junk', () => {
  const s = newSheet();
  assert.equal(s.ruleset, '2024');
  assert.equal(s.abilities.str.base, 10);
  assert.equal(s.slotsUsed.length, 9);
  const j = normalize({ classes: [{ levels: 99, hitDie: 7, caster: 'bogus' }], skills: { stealth: 5 }, inventory: 'x' });
  assert.equal(j.classes[0].levels, 20);
  assert.equal(j.classes[0].hitDie, 8);
  assert.equal(j.classes[0].caster, 'none');
  assert.equal(j.skills.stealth, 0);
  assert.deepEqual(j.inventory, []);
  assert.deepEqual(normalize(normalize(j)), normalize(j));
});

test('saves, skills, expertise, Jack of All Trades, passives', () => {
  const s = sheet({
    classes: [cls({ name: 'Bard', slug: 'bard', levels: 5, caster: 'full', castAbility: 'cha' })],
    abilities: { dex: { base: 14, bonus: 2 }, wis: { base: 12 }, cha: { base: 16, bonus: 1 } },
    saves: { dex: true, cha: true },
    skills: { stealth: 2, perception: 1 },
    joat: true,
  });
  const d = derive(s);
  assert.equal(d.pb, 3);
  assert.equal(d.saves.dex, 3 + 3);
  assert.equal(d.saves.str, 0);
  assert.equal(d.skills.stealth, 3 + 6); // expertise
  assert.equal(d.skills.perception, 1 + 3);
  assert.equal(d.skills.athletics, 0 + 1); // half of +3, rounded down
  assert.equal(d.passive.perception, 14);
  assert.equal(d.init, 3 + 1); // 2014 Jack of All Trades counts for initiative
  assert.equal(derive({ ...s, ruleset: '2024' }).init, 3);
  assert.deepEqual(d.casting, [{ cls: 'Bard', ability: 'cha', dc: 8 + 3 + 3, attack: 6 }]);
});

test('armour class', () => {
  const base = { abilities: { dex: { base: 16 }, con: { base: 14 }, wis: { base: 15 } } };
  assert.equal(derive(sheet(base)).ac.total, 13);
  const chain = { name: 'Chain Mail', kind: 'armor', ac: '16', equipped: true };
  const breast = { name: 'Breastplate', kind: 'armor', ac: '14 + Dex (max 2)', equipped: true, acBonus: 1 };
  const leather = { name: 'Leather', kind: 'armor', ac: '11 + Dex modifier', equipped: true };
  const shield = { name: 'Shield', kind: 'shield', ac: '+2', equipped: true };
  const ring = { name: 'Ring of Protection', kind: 'magic', acBonus: 1, equipped: true };
  assert.equal(derive(sheet({ ...base, inventory: [chain] })).ac.total, 16);
  assert.equal(derive(sheet({ ...base, inventory: [breast, shield] })).ac.total, 14 + 2 + 1 + 2);
  assert.equal(derive(sheet({ ...base, inventory: [leather, ring] })).ac.total, 11 + 3 + 1);
  assert.equal(derive(sheet({ ...base, inventory: [{ ...chain, equipped: false }] })).ac.total, 13);
  // Unarmored Defense
  const barb = { ...base, classes: [cls({ slug: 'barbarian', levels: 1, hitDie: 12 })] };
  assert.equal(derive(sheet(barb)).ac.total, 10 + 3 + 2);
  assert.equal(derive(sheet({ ...barb, inventory: [shield] })).ac.total, 10 + 3 + 2 + 2);
  const monk = { ...base, classes: [cls({ slug: 'monk-2024', levels: 1 })] };
  assert.equal(derive(sheet(monk)).ac.total, 10 + 3 + 2);
  assert.equal(derive(sheet({ ...monk, inventory: [shield] })).ac.total, 13 + 2); // no Unarmored Defense with a shield
  const drac = { ...base, classes: [cls({ slug: 'sorcerer', levels: 1, subclass: 'Draconic Bloodline' })] };
  assert.equal(derive(sheet(drac)).ac.total, 16);
  const drac24 = { ...base, abilities: { ...base.abilities, cha: { base: 18 } }, classes: [cls({ slug: 'sorcerer-2024', levels: 3, subclass: 'Draconic Sorcery' })] };
  assert.equal(derive(sheet(drac24)).ac.total, 10 + 3 + 4);
  assert.equal(derive(sheet({ ...base, combat: { acOverride: 21 } })).ac.total, 21);
  assert.equal(derive(sheet({ ...base, combat: { acMisc: 1 } })).ac.total, 14);
});

test('parseAc', () => {
  assert.deepEqual(parseAc('14 + Dex (max 2)'), { base: 14, dex: true, cap: 2, plus: false });
  assert.deepEqual(parseAc('+2'), { base: 2, dex: false, cap: null, plus: true });
});

test('hit points and hit dice', () => {
  const s = sheet({
    classes: [cls({ slug: 'fighter', levels: 3, hitDie: 10 }), cls({ slug: 'wizard', levels: 2, hitDie: 6 })],
    abilities: { con: { base: 14 } },
  });
  const d = derive(s);
  assert.equal(d.hpMax, 10 + 6 + 6 + 4 + 4 + 2 * 5);
  assert.deepEqual(d.hitDice, [{ die: 10, total: 3, spent: 0 }, { die: 6, total: 2, spent: 0 }]);
  assert.equal(derive(sheet({ ...s, combat: { hpPerLevel: 1 } })).hpMax, d.hpMax + 5); // Tough-style bonus
  assert.equal(derive(sheet({ ...s, combat: { hpMaxOverride: 50 } })).hpMax, 50);
  assert.equal(derive(sheet({ ...s, combat: { hitDiceSpent: { d10: 9 } } })).hitDice[0].spent, 3);
});

test('spell slots: single classes', () => {
  const full = (l: number) => spellSlots([cls({ levels: l, caster: 'full' })], '2014').slots;
  assert.deepEqual(full(1), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(full(5), [4, 3, 2, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(full(20), [4, 3, 3, 3, 3, 2, 2, 1, 1]);
  const pal = (l: number, rs: '2014' | '2024') => spellSlots([cls({ slug: rs === '2024' ? 'paladin-2024' : 'paladin', levels: l, caster: 'half' })], rs).slots;
  assert.deepEqual(pal(1, '2014'), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(pal(1, '2024'), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(pal(2, '2014'), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(pal(5, '2014'), [4, 2, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(pal(20, '2014'), [4, 3, 3, 3, 2, 0, 0, 0, 0]);
  const art = spellSlots([cls({ slug: 'artificer', levels: 1, caster: 'half' })], '2014').slots;
  assert.deepEqual(art, [2, 0, 0, 0, 0, 0, 0, 0, 0]);
  const ek = (l: number) => spellSlots([cls({ slug: 'fighter', levels: l, subclass: 'Eldritch Knight' })], '2014').slots;
  assert.deepEqual(ek(2), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(ek(3), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(ek(7), [4, 2, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(ek(13), [4, 3, 2, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(ek(19), [4, 3, 3, 1, 0, 0, 0, 0, 0]);
});

test('spell slots: multiclass', () => {
  // Wizard 3 / Cleric 2 = spellcaster level 5
  let r = spellSlots([cls({ levels: 3, caster: 'full' }), cls({ levels: 2, caster: 'full' })], '2014');
  assert.equal(r.casterLevel, 5);
  assert.equal(r.multiclass, true);
  assert.deepEqual(r.slots, [4, 3, 2, 0, 0, 0, 0, 0, 0]);
  // Paladin 3 / Sorcerer 2: 2014 floor(3/2)=1 + 2 = 3; 2024 ceil(3/2)=2 + 2 = 4
  const ps = (rs: '2014' | '2024') => spellSlots([cls({ slug: 'paladin', levels: 3, caster: 'half' }), cls({ slug: 'sorcerer', levels: 2, caster: 'full' })], rs).casterLevel;
  assert.equal(ps('2014'), 3);
  assert.equal(ps('2024'), 4);
  // Artificer rounds up in 2014 too
  assert.equal(spellSlots([cls({ slug: 'artificer', levels: 3, caster: 'half' }), cls({ levels: 1, caster: 'full' })], '2014').casterLevel, 3);
  // Eldritch Knight 4 / Wizard 1: floor(4/3) + 1 = 2
  assert.equal(spellSlots([cls({ slug: 'fighter', levels: 4, subclass: 'Eldritch Knight' }), cls({ levels: 1, caster: 'full' })], '2014').casterLevel, 2);
  // Warlock levels never count
  r = spellSlots([cls({ slug: 'warlock', levels: 5, caster: 'pact' }), cls({ levels: 1, caster: 'full' })], '2014');
  assert.equal(r.casterLevel, 1);
  assert.equal(r.multiclass, false);
});

test('pact magic', () => {
  assert.deepEqual(pactMagic(1), { slots: 1, level: 1 });
  assert.deepEqual(pactMagic(2), { slots: 2, level: 1 });
  assert.deepEqual(pactMagic(5), { slots: 2, level: 3 });
  assert.deepEqual(pactMagic(11), { slots: 3, level: 5 });
  assert.deepEqual(pactMagic(17), { slots: 4, level: 5 });
  assert.equal(pactMagic(0), null);
});

test('attacks', () => {
  const s = sheet({
    classes: [cls({ levels: 5, caster: 'full', castAbility: 'int' })],
    abilities: { str: { base: 12 }, dex: { base: 18 }, int: { base: 16 } },
    attacks: [
      { name: 'Rapier', ability: 'finesse', damage: '1d8', type: 'piercing' },
      { name: 'Greataxe', ability: 'str', prof: false, magic: 1, damage: '1d12', type: 'slashing' },
      { name: 'Fire Bolt', ability: 'spell', damage: '2d10', type: 'fire', addMod: false },
    ],
  });
  const d = derive(s);
  assert.deepEqual(d.attacks[0], { toHit: 4 + 3, dmg: '1d8 + 4 piercing' });
  assert.deepEqual(d.attacks[1], { toHit: 1 + 1, dmg: '1d12 + 2 slashing' });
  assert.deepEqual(d.attacks[2], { toHit: 3 + 3, dmg: '2d10 fire' });
});

test('carrying and XP', () => {
  const s = sheet({ abilities: { str: { base: 15 } }, inventory: [{ name: 'Rope', qty: 2, weight: 10 }], header: { xp: 1000 }, classes: [cls({ levels: 2 })] });
  const d = derive(s);
  assert.equal(d.carry.capacity, 225);
  assert.equal(d.carry.weight, 20);
  assert.equal(d.xpNext, 900);
  assert.ok(d.notes.some((x) => /next level/.test(x)));
  assert.equal(derive(sheet({ ...s, header: { size: 'Large' } })).carry.capacity, 450);
});

test('from the Codex', () => {
  const w = classFromCodex({ slug: 'wizard', name: 'Wizard', hit_die: 6, spellcasting: 'full', casting_ability: 'Intelligence' });
  assert.equal(w.caster, 'full');
  assert.equal(w.castAbility, 'int');
  assert.equal(classFromCodex({ slug: 'fighter', name: 'Fighter', hit_die: 10, spellcasting: 'none', casting_ability: null }).castAbility, '');
  const r = itemFromCodex({ slug: 'rapier', name: 'Rapier', category: 'weapon', subcategory: 'Martial Melee', weight: 2, damage: '1d8 piercing', properties: 'Finesse' });
  assert.equal(r.attack?.ability, 'finesse');
  assert.equal(r.attack?.type, 'piercing');
  const b = itemFromCodex({ slug: 'longbow', name: 'Longbow', category: 'weapon', subcategory: 'Martial Ranged', damage: '1d8 piercing', properties: 'Ammunition, Heavy, Two-Handed' });
  assert.equal(b.attack?.ability, 'dex');
  const a = itemFromCodex({ slug: 'chain-mail', name: 'Chain Mail', category: 'armor', armor_class: '16', weight: 55 });
  assert.equal(a.item.kind, 'armor');
  assert.equal(a.item.equipped, true);
  assert.equal(a.attack, null);
});

// ---- building
const fighter: RClass = {
  slug: 'fighter', name: 'Fighter', rs: '2014', hit_die: 10, spellcasting: 'none', casting_ability: null, saves: ['Strength', 'Constitution'], subclass_level: 3,
  features: [
    { l: 1, n: 'Fighting Style', t: '' }, { l: 1, n: 'Second Wind', t: '' }, { l: 2, n: 'Action Surge', t: '' },
    { l: 3, n: 'Martial Archetype', t: '' }, { l: 4, n: 'Ability Score Improvement', t: '' },
  ],
  levels: Array.from({ length: 20 }, (_, i) => ({ c: null, k: null, p: null, x: { action_surges: i >= 1 ? 1 : 0, extra_attacks: i >= 4 ? 1 : 0 } })),
  build: { profs: ['All armor', 'Shields', 'Simple Weapons', 'Martial Weapons'], skills: { n: 2, from: ['Athletics', 'Perception', 'Survival'] }, other: [], mc: { req: [['str', 13], ['dex', 13]], any: true, profs: ['Light Armor', 'Shields'], skills: null } },
};
const wizard: RClass = {
  slug: 'wizard', name: 'Wizard', rs: '2014', hit_die: 6, spellcasting: 'full', casting_ability: 'Intelligence', saves: ['Intelligence', 'Wisdom'], subclass_level: 2,
  features: [{ l: 1, n: 'Spellcasting', t: '' }, { l: 1, n: 'Arcane Recovery', t: '' }],
  levels: Array.from({ length: 20 }, () => ({ c: 3, k: null, p: null, x: {} })),
  build: { profs: ['Daggers'], skills: { n: 2, from: ['Arcana', 'History'] }, other: [], mc: { req: [['int', 13]], any: false, profs: [], skills: null } },
};
const subs: RSub[] = [{ slug: 'champion', name: 'Champion', cls: 'fighter', features: [{ l: 3, n: 'Improved Critical', t: '' }, { l: 7, n: 'Remarkable Athlete', t: '' }] }];

test('level up: first level, subclass, ASI, multiclass, and back down', () => {
  const s = sheet({ abilities: { str: { base: 15 }, con: { base: 14 }, int: { base: 12 } } });
  const p1 = planLevel(s, fighter, subs);
  assert.equal(p1.first, true);
  assert.deepEqual(p1.saves, ['str', 'con']);
  applyLevel(s, p1, { skills: ['Athletics', 'Perception', 'Survival'] });
  let d = derive(s);
  assert.equal(d.hpMax, 12); // 10 + Con 2
  assert.equal(s.combat.hp, 12);
  assert.equal(d.saves.str, 2 + 2);
  assert.equal(d.skills.athletics, 2 + 2);
  assert.equal(d.skills.survival, 0); // only two skills taken
  assert.ok(d.granted.profs.armor.includes('All armor'));
  assert.deepEqual(s.features.map((f) => f.name), ['Fighting Style', 'Second Wind']);
  applyLevel(s, planLevel(s, fighter, subs), { hp: 9 });
  assert.equal(derive(s).hpMax, 12 + 9 + 2);
  const p3 = planLevel(s, fighter, subs);
  assert.equal(p3.pickSubclass, true);
  applyLevel(s, p3, { subclass: subs[0] });
  assert.equal(s.classes[0].subclass, 'Champion');
  assert.ok(s.features.some((f) => f.name === 'Improved Critical' && f.source === 'Champion 3'));
  const p4 = planLevel(s, fighter, subs);
  assert.equal(p4.asi, true);
  applyLevel(s, p4, { asi: { str: 1, con: 1 } });
  d = derive(s);
  assert.equal(d.scores.str, 16);
  assert.equal(d.scores.con, 15);
  // Multiclass into wizard: INT 12 is too low.
  const pw = planLevel(s, wizard, []);
  assert.equal(pw.multiclass, true);
  assert.deepEqual(pw.problems, ['Wizard needs INT 13']);
  assert.deepEqual(pw.saves, []); // no saves from a second class
  // Back down to level 2: subclass, ASI and level-3/4 features go.
  removeLevel(s, 0);
  removeLevel(s, 0);
  d = derive(s);
  assert.equal(s.classes[0].levels, 2);
  assert.equal(s.classes[0].subclass, '');
  assert.equal(d.scores.str, 15);
  assert.ok(!s.features.some((f) => f.source === 'Champion 3'));
  assert.equal(d.hpMax, 23);
  assert.ok(s.combat.hp <= d.hpMax);
  removeLevel(s, 0);
  removeLevel(s, 0);
  assert.equal(s.classes.length, 0);
  assert.equal(s.grants.length, 0);
  assert.equal(s.features.length, 0);
});

test('feat ability text, prerequisites, species bonuses', () => {
  assert.deepEqual(featAbility('Increase your Strength or Dexterity score by 1, to a maximum of 20.'), { n: 1, from: ['str', 'dex'], max: 20, asi: false });
  assert.equal(featAbility('Increase one ability score of your choice by 1, to a maximum of 30.')?.from.length, 6);
  assert.equal(featAbility('Increase one ability score of your choice by 2, or increase two ability scores of your choice by 1.')?.asi, true);
  assert.equal(featAbility('You gain proficiency in a skill.'), null);
  const s = sheet({ abilities: { dex: { base: 12 } }, classes: [cls({ levels: 3 })] });
  assert.deepEqual(prereqProblems(s, 'Level 4+, Strength or Dexterity 13+'), ['Needs character level 4', 'Needs Strength or Dexterity 13']);
  assert.deepEqual(prereqProblems(s, 'Fighting Style feature'), []);
  assert.deepEqual(prereqProblems(s, 'Level 19+, Spellcasting feature'), ['Needs character level 19', 'Needs the Spellcasting or Pact Magic feature']);
  assert.deepEqual(speciesBonuses(['Dex +2', 'Wis +1']), { fixed: { dex: 2, wis: 1 }, any: [] });
  assert.deepEqual(speciesBonuses(['any +2', 'any +1']), { fixed: {}, any: [2, 1] });
});

test('spell limits and class resources', () => {
  const s = sheet({
    abilities: { int: { base: 16 } },
    classes: [cls({ slug: 'wizard', name: 'Wizard', levels: 3, caster: 'full', castAbility: 'int', hitDie: 6 }), cls({ slug: 'fighter', name: 'Fighter', levels: 2, hitDie: 10 })],
    spells: [{ name: 'Fire Bolt', level: 0, cls: 'Wizard' }, { name: 'Shield', level: 1, cls: 'Wizard', prepared: true }, { name: 'Sleep', level: 1, cls: 'Wizard' }],
  });
  const [w] = spellLimits(s, [wizard, fighter]);
  assert.equal(w.cantrips, 3);
  assert.equal(w.leveled, 6); // Int 3 + 3 levels
  assert.equal(w.haveCantrips, 1);
  assert.equal(w.haveLeveled, 1); // prepared only
  const res = resources(s, [wizard, fighter]);
  const surge = res.find((r) => r.label.startsWith('Action Surge'))!;
  assert.equal(surge.max, 1);
  s.resUsed[surge.key] = 1;
  restResources(s, res, 'short');
  assert.equal(s.resUsed[surge.key], undefined);
});

test('feature choices: Fighting Style options are one choice, a lone sub-feature is not', () => {
  const f = (n: string) => ({ n, t: '' });
  const r = splitOptions([f('Fighting Style'), f('Fighting Style: Archery'), f('Fighting Style: Defense'), f('Spellcasting'), f('Spellcasting: Wizard'), f('Second Wind')]);
  assert.deepEqual(r.plain.map((x) => x.n), ['Fighting Style', 'Spellcasting', 'Spellcasting: Wizard', 'Second Wind']);
  assert.deepEqual(r.options.map((o) => [o.parent, o.list.length]), [['Fighting Style', 2]]);
});

test('bonus proficiencies text, background skill lines, Expertise', () => {
  assert.deepEqual(profsFromText("When you choose this archetype at 3rd level, you gain proficiency with the disguise kit and the poisoner's kit."), { armor: [], weapons: [], tools: ['Disguise kit', "Poisoner's kit"] });
  assert.deepEqual(profsFromText('you gain proficiency with medium armor, shields, and martial weapons.'), { armor: ['Medium armor', 'Shields'], weapons: ['Martial weapons'], tools: [] });
  assert.deepEqual(profsFromText('you gain proficiency with three skills of your choice.'), { armor: [], weapons: [], tools: [] });
  assert.deepEqual(backgroundSkills('Insight, Religion'), { fixed: ['Insight', 'Religion'], choose: 0, from: [] });
  assert.deepEqual(backgroundSkills('Choose two from among Deception, Insight, Persuasion, and Stealth'), { fixed: [], choose: 2, from: ['Deception', 'Insight', 'Persuasion', 'Stealth'] });
  const b = backgroundSkills('Insight and one Intelligence, Wisdom, or Charisma skill of your choice');
  assert.deepEqual([b.fixed, b.choose, b.from.length], [['Insight'], 1, 17]);
  const rogue: RClass = { ...fighter, slug: 'rogue', name: 'Rogue', hit_die: 8, features: [{ l: 1, n: 'Expertise', t: '' }, { l: 1, n: 'Sneak Attack', t: '' }] };
  const s = sheet({ abilities: { dex: { base: 16 } } });
  const p = planLevel(s, rogue, []);
  assert.equal(p.expertise, 2);
  applyLevel(s, p, { skills: ['Athletics', 'Perception'], expertise: ['Perception'] });
  assert.equal(derive(s).skills.perception, 0 + 4);
  assert.equal(derive(s).skills.athletics, 0 + 2);
});

test('blood hunter: maledict, mutant mutagens, profane soul pact', () => {
  const rc = [{ slug: 'blood-hunter', name: 'Blood Hunter', levels: Array.from({ length: 20 }, (_, i) => ({ x: { 'Hemocraft Die': i >= 4 ? '1d6' : '1d4' } })) }] as any;
  const mut = sheet({ classes: [cls({ slug: 'blood-hunter', name: 'Blood Hunter', levels: 7, subclass: 'Order of the Mutant', hitDie: 10 })] });
  const r = resources(mut, rc);
  assert.equal(r.find((x) => x.key.endsWith('blood_maledict'))!.max, 2);
  assert.equal(r.find((x) => x.key.endsWith('mutagens'))!.max, 2);
  assert.equal(r.find((x) => x.key.endsWith('formulas'))!.value, '5');
  assert.equal(r.find((x) => x.label.startsWith('Hemocraft'))!.value, '1d6');
  const ps = sheet({ classes: [cls({ slug: 'blood-hunter', name: 'Blood Hunter', levels: 7, subclass: 'Order of the Profane Soul', hitDie: 10 })] });
  const d = derive(ps) as any;
  assert.deepEqual([d.pact.slots, d.pact.level], [2, 2]);
  assert.equal(spellLimits(ps, rc)[0].leveled, 4);
});

test('effects: bonuses, set scores, advantage marks and passive ±5', () => {
  const sh = sheet({ abilities: { str: { base: 14 }, dex: { base: 12 }, con: { base: 10 }, int: { base: 10 }, wis: { base: 10 }, cha: { base: 10 } },
    combat: { speed: 30 }, classes: [cls({ levels: 1, hitDie: 10 })],
    effects: [
      { name: 'Mutagen: Potency', on: true, mods: [{ target: 'str', kind: 'bonus', value: 3 }, { target: 'save:dex', kind: 'dis' }] },
      { name: 'Ring', on: true, mods: [{ target: 'ac', kind: 'bonus', value: 1 }, { target: 'skill:perception', kind: 'adv' }, { target: 'speed', kind: 'bonus', value: 10 }] },
      { name: 'Gauntlets', on: true, mods: [{ target: 'con', kind: 'set', value: 19 }] },
      { name: 'Off', on: false, mods: [{ target: 'ac', kind: 'bonus', value: 5 }] },
    ] });
  const d = derive(sh);
  assert.equal(d.scores.str, 17);
  assert.equal(d.scores.con, 19);
  assert.equal(d.ac.total, 12);
  assert.equal(d.speed, 40);
  assert.equal(d.passive.perception, 15);
  const f = fxFor(d.fx, fxKeys('saves.dex'));
  assert.equal(f.dis, true);
  assert.deepEqual(f.from, ['Mutagen: Potency']);
  assert.equal(fxFor(d.fx, fxKeys('skills.athletics')).bonus, 0);
});

test('magic items: presets and effects only while worn (and attuned)', () => {
  const { item } = magicItemFromCodex({ slug: 'cloak-of-protection', name: 'Cloak of Protection', type: 'Wondrous item', rarity: 'uncommon', attunement: 'requires attunement' });
  assert.equal(item.attune, true);
  assert.equal(item.mods.length, 2);
  const g = magicItemFromCodex({ slug: 'g', name: 'Gauntlets of Ogre Power', type: 'Wondrous item', rarity: 'uncommon', attunement: 'requires attunement' }).item;
  const sh = sheet({ abilities: { str: { base: 10 }, dex: { base: 10 }, con: { base: 10 }, int: { base: 10 }, wis: { base: 10 }, cha: { base: 10 } }, inventory: [item, g] });
  assert.equal(derive(sh).ac.total, 10);
  sh.inventory[0].attuned = true;
  sh.inventory[1].attuned = true;
  const d = derive(sh);
  assert.equal(d.ac.total, 11);
  assert.equal(d.saves.wis, 1);
  assert.equal(d.scores.str, 19);
  sh.inventory[1].equipped = false;
  assert.equal(derive(sh).scores.str, 10);
  const w = magicItemFromCodex({ slug: 'w', name: 'Weapon, +2', type: 'Weapon (any)', rarity: 'rare', attunement: null });
  assert.equal(w.attack?.magic, 2);
});

test('magic weapons and armour take their base item', () => {
  const eq: any[] = [
    { slug: 'crossbow-light', name: 'Crossbow, light', rs: '2014', category: 'weapon', subcategory: 'Simple Ranged', weight: 5, damage: '1d8 piercing', properties: 'Ammunition, Loading, Two-Handed' },
    { slug: 'crossbow-heavy', name: 'Crossbow, heavy', rs: '2014', category: 'weapon', subcategory: 'Martial Ranged', weight: 18, damage: '1d10 piercing', properties: 'Ammunition, Heavy' },
    { slug: 'longsword', name: 'Longsword', rs: '2014', category: 'weapon', subcategory: 'Martial Melee', weight: 3, damage: '1d8 slashing', properties: 'Versatile (1d10)' },
    { slug: 'plate', name: 'Plate', rs: '2014', category: 'armor', subcategory: 'Heavy Armor', weight: 65, armor_class: '18' },
  ];
  const star = magicItemFromCodex({ slug: 'starshot-crossbow', name: 'Starshot Crossbow', rs: '2014', type: 'Weapon (any crossbow)', rarity: 'rare', attunement: 'requires attunement' }, eq);
  assert.equal(star.item.kind, 'weapon');
  assert.equal(star.attack?.damage, '1d8');
  assert.equal(star.attack?.ability, 'dex');
  const heavy = magicItemFromCodex({ slug: 'x', name: 'Heavy Crossbow +1', rs: '2014', type: 'Weapon (any crossbow)' }, eq);
  assert.equal(heavy.attack?.damage, '1d10');
  assert.equal(heavy.attack?.magic, 1);
  const ft = magicItemFromCodex({ slug: 'flame-tongue', name: 'Flame Tongue', rs: '2014', type: 'Weapon (any sword)' }, eq);
  assert.equal(ft.attack?.damage, '1d8');
  const bare = magicItemFromCodex({ slug: 'y', name: 'Oathbow', rs: '2014', type: 'Weapon' }, []);
  assert.equal(bare.item.kind, 'weapon');
  assert.ok(bare.attack);
  const pl = magicItemFromCodex({ slug: 'z', name: 'Plate Armor +2', rs: '2014', type: 'Armor (plate)' }, eq);
  assert.equal(pl.item.kind, 'armor');
  assert.equal(pl.item.ac, '18');
  assert.equal(pl.item.acBonus, 2);
});

test('species: 2024 lineages keep only their own traits; skills and speed from traits', async () => {
  const { speciesTraits, lineagesOf, speciesSkills, speciesSpeed, armorProblems } = await import('../src/lib/sheet5e.ts');
  const elf = { slug: 'elf-2024', name: 'Elf', rs: '2024', parent: '', traits: [
    { n: 'Darkvision (60 ft.)', t: '' }, { n: 'Keen Senses', t: 'You have proficiency in the Insight, Perception, or Survival skill.' },
    { n: 'Darkness', t: '' }, { n: 'Misty Step', t: '' }, { n: 'Wood Elf: Movement Speed Increase', t: 'Your Movement Speed increases to 35 feet.' },
  ] };
  const drow = { slug: 'drow', name: 'Elven Lineage: Drow', rs: '2024', parent: 'elf-2024', traits: [{ n: 'Darkvision (120 ft.)', t: '' }, { n: 'Darkness', t: '' }] };
  const high = { slug: 'high', name: 'Elven Lineage: High Elf', rs: '2024', parent: 'elf-2024', traits: [{ n: 'Misty Step', t: '' }] };
  const wood = { slug: 'wood', name: 'Elven Lineage: Wood Elf', rs: '2024', parent: 'elf-2024', traits: [{ n: 'Wood Elf: Movement Speed Increase', t: 'Your Movement Speed increases to 35 feet.' }] };
  const all = [elf, drow, high, wood];
  assert.deepEqual(lineagesOf(elf, all).map((x) => x.slug), ['drow', 'high', 'wood']);
  assert.deepEqual(speciesTraits(drow, elf, all).map((t) => t.n), ['Keen Senses', 'Darkvision (120 ft.)', 'Darkness']);
  assert.deepEqual(speciesTraits(elf, null, all).map((t) => t.n), ['Darkvision (60 ft.)', 'Keen Senses']);
  assert.equal(speciesSpeed(speciesTraits(wood, elf, all)), 35);
  assert.deepEqual(speciesSkills(elf.traits).choose.map((c) => [c.n, c.from]), [[1, ['Insight', 'Perception', 'Survival']]]);
  assert.deepEqual(speciesSkills([{ n: 'Skill Versatility', t: 'You gain proficiency in two skills of your choice.' }]).choose[0].n, 2);
  assert.deepEqual(speciesSkills([{ n: 'Fey', t: 'You have proficiency in the Performance and Persuasion skills, and you have proficiency with one musical instrument of your choice.' }]), { fixed: ['Performance', 'Persuasion'], choose: [] });
  // A 2014 subrace keeps its parent's traits.
  const p14 = { slug: 'dwarf', name: 'Dwarf', rs: '2014', parent: '', traits: [{ n: 'Darkvision', t: '' }] };
  const c14 = { slug: 'hill', name: 'Hill Dwarf', rs: '2014', parent: 'dwarf', traits: [{ n: 'Toughness', t: '' }] };
  assert.deepEqual(speciesTraits(c14, p14, [p14, c14]).map((t) => t.n), ['Darkvision', 'Toughness']);
  // Armour training.
  const s = sheet({ inventory: [{ name: 'Leather Armor', kind: 'armor', equipped: true, ac: '11 + Dex' }, { name: 'Plate', kind: 'armor', equipped: false, ac: '18' }, { name: 'Shield', kind: 'shield', equipped: true, ac: '+2' }] });
  assert.deepEqual(armorProblems(s, []), ['Leather Armor', 'Shield']);
  assert.deepEqual(armorProblems(s, ['Light Armor', 'Shields']), []);
  assert.deepEqual(armorProblems(s, ['All armor']), ['Shield']);
});

test('spells picked while there is room start prepared', async () => {
  const { roomToPrepare } = await import('../src/lib/sheet5e.ts');
  const wiz: RClass = { slug: 'wizard-2024', name: 'Wizard', rs: '2024', hit_die: 6, spellcasting: 'full', casting_ability: 'int', saves: [], subclass_level: 3, features: [], levels: [{ c: 3, k: null, p: 4, x: {} }] };
  const s = sheet({ ruleset: '2024', classes: [cls({ slug: 'wizard-2024', name: 'Wizard', caster: 'full', castAbility: 'int' })], spells: [] });
  assert.equal(roomToPrepare(s, [wiz], 'Wizard', 1), true);
  assert.equal(roomToPrepare(s, [wiz], 'Wizard', 0), false);
  s.spells = [1, 2, 3, 4].map((i) => ({ name: `S${i}`, slug: '', level: 1, cls: 'Wizard', prepared: true, notes: '' }));
  assert.equal(roomToPrepare(s, [wiz], 'Wizard', 1), false);
});

test('feat choices read from the feat text', async () => {
  const { featChoices, expertiseOf, featAbility } = await import('../src/lib/sheet5e.ts');
  assert.equal(featChoices('You gain proficiency in any combination of three skills or tools of your choice.').skills, 3);
  const mi = featChoices('You gain the following benefits. Two Cantrips. You learn two cantrips of your choice from the Cleric, Druid, or Wizard spell list. Intelligence, Wisdom, or Charisma is your spellcasting ability for this feat\'s spells. Level 1 Spell. Choose a level 1 spell from the same list.');
  assert.deepEqual(mi.spells, { lists: ['cleric', 'druid', 'wizard'], cantrips: 2, level1: 1, schools: [], fixed: [], ability: true });
  assert.deepEqual(featChoices('Two Cantrips. You learn two cantrips of your choice from the Cleric, Druid, or Wizard spell list.', 'Magic Initiate (Cleric)').spells?.lists, ['cleric']);
  const ft = featChoices('You learn the Misty Step spell and one 1st-level spell of your choice. The 1st-level spell must be from the Divination or Enchantment school of magic.');
  assert.deepEqual([ft.spells?.fixed, ft.spells?.level1, ft.spells?.schools], [['Misty Step'], 1, ['Divination', 'Enchantment']]);
  const se = featChoices('You gain proficiency in one skill of your choice. Choose one skill in which you have proficiency. You gain expertise with that skill.');
  assert.deepEqual([se.skills, se.expertise], [1, 1]);
  assert.equal(featChoices('Increase the chosen ability score by 1. You gain proficiency in saving throws using the chosen ability.').save, true);
  assert.equal(featAbility('Increase the chosen ability score by 1, to a maximum of 20.')?.from.length, 6);
  assert.deepEqual(expertiseOf([{ n: 'Scholar', t: 'Choose one of the following skills in which you have proficiency: Arcana, History, Investigation, Medicine, Nature, or Religion. You have Expertise in the chosen skill.' }]), { expertise: 1, expertiseFrom: ['Arcana', 'History', 'Investigation', 'Medicine', 'Nature', 'Religion'] });
  assert.deepEqual(expertiseOf([{ n: 'Expertise', t: 'two of your skill proficiencies' }]), { expertise: 2, expertiseFrom: [] });
});

test('starting equipment text becomes a kit', async () => {
  const { kitFromText, picksFromText, findItem, categoryItems } = await import('../src/lib/sheet5e.ts');
  const k = kitFromText("Choose A or B: (A) Spear, Shortbow, 20 Arrows, Healer's Kit, Quiver, Traveler's Clothes, 14 GP; or (B) 50 GP")!;
  assert.equal(k.groups.length, 1);
  assert.equal(k.groups[0].options.length, 2);
  assert.deepEqual(k.groups[0].options[1].picks, [{ gp: 50 }]);
  const a = k.groups[0].options[0].picks as any[];
  assert.ok(a.some((p) => p.name === 'Arrows' && p.n === 20));
  assert.ok(a.some((p) => p.gp === 14));
  assert.ok(picksFromText('2 Daggers').some((p: any) => p.n === 2));
  const eq = [
    { name: 'Dagger', slug: 'dagger', rs: '2014', category: 'weapon', subcategory: 'Simple Melee Weapons' },
    { name: 'Dagger', slug: 'dagger-2024', rs: '2024', category: 'weapon', subcategory: 'Melee Weapons' },
    { name: 'Longsword', slug: 'longsword', rs: '2014', category: 'weapon', subcategory: 'Martial Melee Weapons' },
    { name: 'Dice Set', slug: 'dice-set', rs: '2014', category: 'tool', subcategory: 'Gaming Sets' },
  ];
  assert.equal(findItem('Daggers', undefined, eq, '2024')?.slug, 'dagger-2024');
  assert.equal(findItem('Dagger', 'dagger', eq, '2014')?.slug, 'dagger');
  assert.deepEqual(categoryItems('Simple Weapons', eq, '2014').map((x) => x.name), ['Dagger']);
  assert.deepEqual(categoryItems('Martial Weapons', eq, '2014').map((x) => x.name), ['Longsword']);
  assert.deepEqual(categoryItems('Gaming Sets', eq, '2014').map((x) => x.name), ['Dice Set']);
});

test('languages: what is known and how many are owed', async () => {
  const { languagesFromText, knownLanguages, languagesWanted } = await import('../src/lib/sheet5e.ts');
  assert.deepEqual(languagesFromText('You can speak, read, and write Common, Elvish, and one extra language of your choice.'), { fixed: ['Common', 'Elvish'], choose: 1 });
  const s = sheet({ ruleset: '2024' });
  assert.equal(languagesWanted(s, null, null), 3);
  s.profs.languages = 'Common, Dwarvish';
  assert.deepEqual(knownLanguages(s), ['Common', 'Dwarvish']);
  const o = sheet({ ruleset: '2014' });
  assert.equal(languagesWanted(o, null, 'Two of your choice'), null);
  assert.equal(languagesWanted(o, { fixed: ['Common', 'Elvish'], choose: 1 }, 'Two of your choice'), 5);
});

test('2024 Weapon Mastery and Fighting Style are counted', async () => {
  const { masteryMax, fightingStyles } = await import('../src/lib/sheet5e.ts');
  const s = sheet({ ruleset: '2024', classes: [cls({ slug: 'fighter-2024', name: 'Fighter', levels: 1, hitDie: 10 })] });
  assert.equal(masteryMax(s, []), 0);
  s.features = [
    { name: 'Weapon Mastery', source: 'Fighter 1', text: '', uses: '' },
    { name: 'Fighting Style', source: 'Fighter 1', text: '', uses: '' },
  ] as any;
  assert.equal(masteryMax(s, [{ slug: 'fighter-2024', levels: [{ x: { weapon_mastery: 3 } }] }]), 3);
  const feats = [{ name: 'Defense', category: 'fighting style', rs: '2024' }];
  assert.deepEqual([fightingStyles(s, feats).want, fightingStyles(s, feats).have], [1, 0]);
  s.features.push({ name: 'Defense', source: 'Feat, Fighter 1', text: '', uses: '' } as any);
  assert.equal(fightingStyles(s, feats).have, 1);
});

test('Defense adds 1 AC in armour; Tough and Dwarven Toughness add hit points', async () => {
  const { hpPerLevelOf } = await import('../src/lib/sheet5e.ts');
  assert.equal(hpPerLevelOf('Your Hit Point maximum increases by an amount equal to twice your character level when you gain this feat.'), 2);
  assert.equal(hpPerLevelOf('Your hit point maximum increases by 1, and it increases by 1 every time you gain a level.'), 1);
  const s = sheet({ classes: [cls({ slug: 'fighter', name: 'Fighter', levels: 2, hitDie: 10, hp: [10, 6] })], abilities: { con: { base: 10 } } });
  const hp0 = derive(s).hpMax;
  s.grants = [{ src: 'species', label: 'Dwarf', hp: 1 }] as any;
  assert.equal(derive(s).hpMax, hp0 + 2);
  s.inventory = [{ name: 'Chain Mail', kind: 'armor', ac: '16', equipped: true }] as any;
  s.inventory = normalize({ ...s, inventory: s.inventory }).inventory;
  const ac0 = derive(s).ac.total;
  s.features = [{ name: 'Fighting Style: Defense', source: 'Fighter 1', text: '', uses: '' }] as any;
  assert.equal(derive(s).ac.total, ac0 + 1);
});

test('class features that teach languages raise the count', async () => {
  const { languagesWanted } = await import('../src/lib/sheet5e.ts');
  const s = sheet({ ruleset: '2024', features: [{ name: "Thieves' Cant", source: 'Rogue 1', text: '' }] });
  assert.equal(languagesWanted(s, null, null), 5);
});

test('prices come out of the purse', async () => {
  const { costCp, payCp } = await import('../src/lib/sheet5e.ts');
  assert.deepEqual([costCp('10 gp'), costCp('5 sp'), costCp('1,500 gp'), costCp('—')], [1000, 50, 150000, 0]);
  const m = { cp: 0, sp: 0, ep: 0, gp: 116, pp: 0 };
  assert.deepEqual(payCp(m, 1000), { cp: 0, sp: 0, ep: 0, gp: 106, pp: 0 });
  assert.deepEqual(payCp(m, 150), { cp: 0, sp: 5, ep: 0, gp: 114, pp: 0 });
  assert.equal(payCp(m, 20000), null);
});

test('weapon proficiency comes from weapon training', async () => {
  const { weaponProficient } = await import('../src/lib/sheet5e.ts');
  assert.equal(weaponProficient('Greatsword', ['Simple Weapons'], ''), false);
  assert.equal(weaponProficient('Greatsword', ['Simple Weapons', 'Martial Weapons'], ''), true);
  assert.equal(weaponProficient('Dagger', ['Simple Weapons'], ''), true);
  assert.equal(weaponProficient('Longsword +1', [], 'Longswords'), true);
  assert.equal(weaponProficient('Crossbow, light', ['Daggers, darts, slings, quarterstaffs, light crossbows'], ''), true);
  assert.equal(weaponProficient('Rapier', ['Simple weapons', 'Martial weapons that have the Finesse or Light property'], ''), true);
  assert.equal(weaponProficient('Greataxe', ['Simple weapons', 'Martial weapons that have the Finesse or Light property'], ''), false);
  assert.equal(weaponProficient('Fire Bolt', [], ''), null);
  assert.equal(weaponProficient('Greatsword', [], ''), null);
  const s = sheet({ classes: [cls({ slug: 'wizard', name: 'Wizard', levels: 1, hitDie: 6 })], profs: { weapons: 'Daggers, quarterstaffs' }, attacks: [{ name: 'Greatsword', ability: 'str', prof: true, damage: '2d6' }] });
  assert.equal(derive(s).attacks[0].toHit, 0);
});

test('Features tab groups by origin and folds repeated levels', async () => {
  const { groupFeatures } = await import('../src/lib/sheet5e.ts');
  const f = (name: string, source: string) => ({ name, source, text: '', uses: '' });
  const s = sheet({
    classes: [{ name: 'Cleric', levels: 8, subclass: 'Forge Domain' }],
    species: { name: 'Hill Dwarf' },
    background: { name: 'Acolyte' },
    features: [
      f('Darkvision', 'Hill Dwarf'), f('Spellcasting', 'Cleric 1'), f('Divine Domain', 'Cleric 1'),
      f('Domain Spells', 'Cleric 1'), f('Blessing of the Forge', 'Forge Domain 1'), f('Domain Spells', 'Cleric 5'),
      f('Destroy Undead (CR 1/2 or below)', 'Cleric 5'), f('Divine Domain feature', 'Cleric 6'), f('Soul of the Forge', 'Forge Domain 6'),
      f('Domain Spells', 'Cleric 7'), f('Destroy Undead (CR 1 or below)', 'Cleric 8'), f('Shelter of the Faithful', 'Acolyte'),
      f('Alert', 'Feat, Cleric 4'), f('Tough', 'Acolyte (background feat)'), f('Lucky charm', ''),
    ],
  });
  const g = groupFeatures(s)!;
  assert.deepEqual(g.map((x) => x.title), ['Cleric 8', 'Forge Domain', 'Race: Hill Dwarf', 'Background: Acolyte', 'Feats', 'Other']);
  const cl = g[0].rows.map((r) => [s.features[r.i].name, r.source]);
  assert.deepEqual(cl, [['Spellcasting', 'Cleric 1'], ['Domain Spells', 'Cleric 1, 5, 7'], ['Destroy Undead (CR 1 or below)', 'Cleric 5, 8']]);
  const hidden = g[0].rows.flatMap((r) => r.hidden.map((j) => s.features[j].name)).sort();
  assert.deepEqual(hidden, ['Destroy Undead (CR 1/2 or below)', 'Divine Domain', 'Divine Domain feature', 'Domain Spells', 'Domain Spells']);
  assert.equal(g[1].sub, true);
  assert.deepEqual(g[4].rows.map((r) => s.features[r.i].name), ['Alert', 'Tough']);
  // Every feature is still on the page once (shown or folded).
  assert.equal(g.flatMap((x) => x.rows.flatMap((r) => [r.i, ...r.hidden])).length, s.features.length);
  // The player's own headings keep their order.
  s.features.push({ name: 'Mine', source: '', text: '', uses: '', heading: true });
  assert.equal(groupFeatures(s), null);
});

test('feature text saved cut short is filled back in from the Codex', async () => {
  const { fillCutTexts } = await import('../src/lib/sheet5e.ts');
  const whole = 'When you choose this archetype at 3rd level, you learn maneuvers.\nSuperiority Dice. You have four superiority dice. You gain another superiority die at 7th level and one more at 15th level.';
  const s = sheet({ features: [
    { name: 'Combat Superiority', source: 'Battle Master 3', text: 'When you choose this archetype at 3rd level, you learn maneuvers. Superiority Dice. You have four superiority dice. You gain another superiority die at 7th level and one…', uses: '' },
    { name: 'Own thing', source: '', text: 'Something I wrote that ends in an ellipsis on purpose and is long enough…', uses: '' },
  ] });
  assert.equal(fillCutTexts(s, { subclasses: [{ features: [{ l: 3, n: 'Combat Superiority', t: whole }] }] }), 1);
  assert.equal(s.features[0].text, whole);
  assert.match(s.features[1].text, /purpose and is long enough…$/);
});

test('Metamagic: two at once at 2014 3rd / 2024 2nd level, more at 10 and 17; kept as talents and taken back', () => {
  assert.deepEqual([2, 3, 9, 10, 16, 17, 20].map((L) => metamagicKnown('2014', L)), [0, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual([1, 2, 9, 10, 16, 17, 20].map((L) => metamagicKnown('2024', L)), [0, 2, 2, 4, 4, 6, 6]);
  const mmf = (l: number) => [{ l, n: 'Metamagic', t: 'You gain two of the following Metamagic options' }, { l, n: 'Metamagic: Careful Spell', t: '' }, { l, n: 'Metamagic: Twinned Spell', t: '' }];
  const mk = (rs: string, lv: number): RClass => ({
    slug: rs === '2024' ? 'sorcerer-2024' : 'sorcerer', name: 'Sorcerer', rs, hit_die: 6, spellcasting: 'full', casting_ability: 'Charisma', saves: ['Constitution', 'Charisma'], subclass_level: rs === '2024' ? 3 : 1,
    features: [{ l: 1, n: 'Spellcasting', t: '' }, ...mmf(lv)], levels: Array.from({ length: 20 }, () => ({ c: 4, k: 2, p: null, x: {} })),
    build: { profs: [], skills: { n: 2, from: ['Arcana'] }, other: [], mc: { req: [['cha', 13]], any: false, profs: [], skills: null } },
  });
  const opts = [
    { slug: 'metamagic-careful-spell', type: 'Metamagic', cls: 'Sorcerer' }, { slug: 'metamagic-twinned-spell', type: 'Metamagic', cls: 'Sorcerer' },
    { slug: 'metamagic-careful-spell-2024', type: 'Metamagic', cls: 'Sorcerer' }, { slug: 'metamagic-twinned-spell-2024', type: 'Metamagic', cls: 'Sorcerer' },
  ];
  for (const [rs, at] of [['2014', 3], ['2024', 2]] as const) {
    const c = mk(rs, at);
    const s = sheet({ ruleset: rs });
    for (let L = 1; L < at; L++) assert.equal(planLevel(s, c, []).metamagic, 0), applyLevel(s, planLevel(s, c, []), {});
    const p = planLevel(s, c, []);
    assert.equal(p.metamagic, 2);
    assert.equal(p.options.length, 0); // no one-of "Metamagic" select any more
    const sfx = rs === '2024' ? '-2024' : '';
    applyLevel(s, p, { metamagic: [{ name: 'Careful Spell', slug: `metamagic-careful-spell${sfx}`, t: '' }, { name: 'Twinned Spell', slug: `metamagic-twinned-spell${sfx}`, t: '' }] });
    assert.deepEqual(s.talents.map((t) => t.source), [`Metamagic · Sorcerer ${at}`, `Metamagic · Sorcerer ${at}`]);
    assert.deepEqual(optionLimits(s, opts).map((l) => [l.max, l.have]), [[2, 2]]);
    removeLevel(s, 0);
    assert.equal(s.talents.length, 0);
  }
  // A sorcerer whose Metamagic came as a feature from an older level-up still counts it.
  const old = sheet({ classes: [cls({ slug: 'sorcerer', name: 'Sorcerer', levels: 8 })], features: [{ name: 'Metamagic: Twinned Spell', source: 'Sorcerer 3', text: '' }] });
  assert.deepEqual(optionLimits(old, opts).map((l) => [l.max, l.have]), [[2, 1]]);
  // …and once only when it is also a talent (Brandulf: Quickened Spell both ways).
  old.talents.push({ name: 'Twinned Spell', slug: 'metamagic-twinned-spell', source: 'Metamagic · Sorcerer', text: '', uses: '' });
  assert.deepEqual(optionLimits(old, opts).map((l) => [l.max, l.have]), [[2, 1]]);
  const s10 = sheet({ classes: [cls({ slug: 'sorcerer', name: 'Sorcerer', levels: 9 })] });
  assert.equal(planLevel(s10, { ...mk('2014', 3), features: [{ l: 10, n: 'Metamagic', t: '' }] }, []).metamagic, 1);
  const s24 = sheet({ ruleset: '2024', classes: [cls({ slug: 'sorcerer-2024', name: 'Sorcerer', levels: 16 })] });
  assert.equal(planLevel(s24, mk('2024', 2), []).metamagic, 2);
});
