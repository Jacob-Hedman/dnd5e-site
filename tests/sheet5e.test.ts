// Tests for the 5e sheet calculations (src/lib/sheet5e.ts). Run: npm run test:sheet
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalize, newSheet, derive, mod, profBonus, spellSlots, pactMagic, parseAc, classFromCodex, itemFromCodex, type ClassEntry,
} from '../src/lib/sheet5e.ts';

const cls = (p: Partial<ClassEntry>): ClassEntry => ({ slug: '', name: 'X', levels: 1, subclass: '', hitDie: 8, caster: 'none', castAbility: '', ...p });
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
