// Tests for the printable sheet (src/lib/print5e.ts). Run: npm run test:sheet
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, derive } from '../src/lib/sheet5e.ts';
import { renderPrint, slotOf, modsText, sg, type PrintOpts } from '../src/lib/print5e.ts';

const opts = (o: Partial<PrintOpts> = {}): PrintOpts => ({
  spells: true, story: true, notes: false, sigils: {}, spellData: {}, icon: () => '<svg></svg>', printed: '2026-12-09', rev: 3, ...o,
});
const draw = (raw: any, o?: Partial<PrintOpts>) => {
  const sh = normalize(raw);
  return renderPrint(sh, derive(sh), [], opts(o));
};

test('signed numbers use a real minus sign', () => {
  assert.equal(sg(3), '+3');
  assert.equal(sg(0), '+0');
  assert.equal(sg(-2), '−2');
});

test('turn slot read from feature text', () => {
  assert.equal(slotOf('As a bonus action, you can dash.'), 'bonus');
  assert.equal(slotOf('When a creature hits you, you can use your reaction to halve the damage.'), 'reaction');
  assert.equal(slotOf('As an action, you can drink the potion.'), 'action');
  assert.equal(slotOf('You have advantage on saving throws against being charmed.'), '');
});

test('effect modifiers in words', () => {
  assert.equal(modsText([{ target: 'ac', kind: 'bonus', value: 1 }, { target: 'save:all', kind: 'bonus', value: 1 }]), '+1 AC, +1 all saves');
  assert.equal(modsText([{ target: 'save:wis', kind: 'dis', value: 0 }]), 'disadvantage on Wisdom saves');
  assert.equal(modsText([{ target: 'str', kind: 'set', value: 19 }]), 'Strength becomes 19');
});

test('a fighter prints two pages: no spell page, no story page', () => {
  const html = draw({ ruleset: '2024', header: { name: 'Bo <b>' }, classes: [{ name: 'Fighter', levels: 3, hitDie: 10 }] });
  assert.equal((html.match(/class="pg /g) ?? []).length, 2);
  assert.ok(html.includes('Bo &lt;b&gt;'), 'names are escaped');
  assert.ok(!html.includes('Spellcasting'));
});

test('a caster gets the spell page with DC, attack and slots; notes page on request', () => {
  const html = draw(
    {
      ruleset: '2014', classes: [{ name: 'Wizard', levels: 3, hitDie: 6, caster: 'full', castAbility: 'int' }], abilities: { int: { base: 16 } },
      spells: [{ name: 'Fireball', slug: 'fireball', level: 3 }, { name: 'Shield', slug: 'shield', level: 1, prepared: true }],
    },
    { notes: true, spellData: { shield: ['1 reaction', 'Self', '1 round', 0, 0, 'V, S', 'Abjuration', '', ''] } },
  );
  assert.equal((html.match(/class="pg /g) ?? []).length, 4);
  assert.ok(html.includes('Spellcasting'));
  assert.ok(html.includes('Save DC</small><span class="box is-xl">13</span>'));
  assert.ok(html.includes('1 reaction'));
  assert.ok(html.includes('Session notes'));
});

test('pencil space: blank attack rows, HP boxes and notes are always there', () => {
  const html = draw({ classes: [{ name: 'Rogue', levels: 1, hitDie: 8 }] });
  assert.ok((html.match(/<tr class="is-blank"><td><\/td>/g) ?? []).length >= 3);
  assert.ok(html.includes('hp-w is-cur'));
  assert.ok(html.includes('class="blk n1"'));
  assert.ok(html.includes('class="blk n2"'));
});
