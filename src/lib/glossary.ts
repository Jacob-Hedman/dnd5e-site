// The rules glossary behind highlighted words: the conditions (from the Codex's own condition entries,
// 2014 and 2024) and a few core 5e terms in short form. Rules text links these words (rules.ts);
// hovering or tapping one shows its card (src/scripts/rules.ts), served as /data/glossary.json.
// Term definitions are short summaries of the System Reference Document 5.1 / 5.2.1 (CC-BY-4.0).
import { loadFull } from './data';
import { hrefFor } from './sections';

export interface Term {
  key: string;
  name: string;
  kind: 'condition' | 'term';
  text: string;
  href: string;
}

export const TERMS: Omit<Term, 'href'>[] = [
  { key: 'advantage', name: 'Advantage', kind: 'term', text: 'Roll two d20s and use the higher roll. Advantage and disadvantage on the same roll cancel out, however many sources of each there are.' },
  { key: 'disadvantage', name: 'Disadvantage', kind: 'term', text: 'Roll two d20s and use the lower roll. Advantage and disadvantage on the same roll cancel out, however many sources of each there are.' },
  { key: 'concentration', name: 'Concentration', kind: 'term', text: 'Some spells last only while you concentrate. You can concentrate on one spell at a time. Taking damage calls for a Constitution saving throw (DC 10 or half the damage, whichever is higher; at most 30 in the 2024 rules) to keep it; being incapacitated or dying ends it.' },
  { key: 'opportunity-attack', name: 'Opportunity attack', kind: 'term', text: 'When a creature you can see leaves your reach, you can use your reaction to make one melee attack against it. Taking the Disengage action, or being moved without using your movement, does not provoke one.' },
  { key: 'difficult-terrain', name: 'Difficult terrain', kind: 'term', text: 'Every foot of movement in difficult terrain costs 1 extra foot.' },
  { key: 'cover', name: 'Cover', kind: 'term', text: 'Half cover: +2 to AC and Dexterity saving throws. Three-quarters cover: +5. Total cover: the target cannot be targeted directly by an attack or spell.' },
  { key: 'resistance', name: 'Resistance and vulnerability', kind: 'term', text: 'Resistance halves damage of that type; vulnerability doubles it. Several instances of resistance or of vulnerability to the same damage count only once.' },
  { key: 'immunity', name: 'Immunity', kind: 'term', text: 'A creature immune to a damage type takes none of it; immune to a condition, it cannot be affected by that condition.' },
  { key: 'temporary-hit-points', name: 'Temporary hit points', kind: 'term', text: 'A buffer against damage, lost first. They do not stack: when you gain more, choose to keep the old or the new amount. They cannot be healed and last until depleted or until a long rest, unless the effect says otherwise.' },
  { key: 'critical-hit', name: 'Critical hit', kind: 'term', text: 'A 20 on the d20 of an attack roll hits regardless of AC. Roll all of the attack’s damage dice twice and add them together, then add modifiers as normal.' },
  { key: 'bonus-action', name: 'Bonus action', kind: 'term', text: 'An extra action that only a feature, spell or ability can give you. You can take one bonus action on your turn, and only when something says you can.' },
  { key: 'reaction', name: 'Reaction', kind: 'term', text: 'An instant response to a trigger, on your turn or someone else’s. You get one reaction, regained at the start of your turn.' },
  { key: 'short-rest', name: 'Short rest', kind: 'term', text: 'A rest of at least 1 hour. You can spend Hit Dice to regain hit points, and some features recharge.' },
  { key: 'long-rest', name: 'Long rest', kind: 'term', text: 'A rest of at least 8 hours, once per 24 hours. You regain all hit points and spent spell slots, and spent Hit Dice (half of your total in 2014, all of them in 2024).' },
  { key: 'darkvision', name: 'Darkvision', kind: 'term', text: 'Within the range, you see in dim light as if it were bright light and in darkness as if it were dim light, in shades of gray.' },
  { key: 'blindsight', name: 'Blindsight', kind: 'term', text: 'You perceive your surroundings within the range without relying on sight.' },
  { key: 'truesight', name: 'Truesight', kind: 'term', text: 'Within the range you see in normal and magical darkness, see invisible creatures and objects, see through illusions, detect shapechangers’ true forms and see into the Ethereal Plane.' },
  { key: 'tremorsense', name: 'Tremorsense', kind: 'term', text: 'You detect and pinpoint the origin of vibrations within the range, if you and the source touch the same ground or substance.' },
  { key: 'obscured', name: 'Lightly and heavily obscured', kind: 'term', text: 'Lightly obscured (dim light, patchy fog): disadvantage on Wisdom (Perception) checks that rely on sight. Heavily obscured (darkness, opaque fog): you are effectively blinded when trying to see something there.' },
  { key: 'proficiency-bonus', name: 'Proficiency bonus', kind: 'term', text: 'Added to attack rolls, ability checks and saving throws you are proficient in, and to spell save DCs. It is +2 at level 1 and rises by 1 at levels 5, 9, 13 and 17.' },
  { key: 'heroic-inspiration', name: 'Inspiration', kind: 'term', text: 'Spend it to reroll a d20 (2024: Heroic Inspiration) or to have advantage on one roll (2014: Inspiration). You either have it or you don’t.' },
  { key: 'saving-throw', name: 'Saving throw', kind: 'term', text: 'A d20 roll plus the ability modifier (and proficiency bonus, if proficient) against a DC, to resist a spell, trap or other threat.' },
  { key: 'spell-attack', name: 'Spell attack', kind: 'term', text: 'An attack roll with a spell: d20 + your spellcasting ability modifier + your proficiency bonus, against the target’s AC.' },
];

let cache: Record<string, Term> | null = null;
/** Every glossary entry by key. Conditions: "blinded" (2014) and "blinded-2024". */
export function glossary(): Record<string, Term> {
  if (cache) return cache;
  const g: Record<string, Term> = {};
  for (const t of TERMS) g[t.key] = { ...t, href: `/reference/glossary/#${t.key}` };
  for (const c of loadFull('condition')) {
    const text = String(c.html ?? '')
      .replace(/<\/(p|li)>/g, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&#39;/g, '’').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
    g[c.slug] = { key: c.slug, name: `${c.name}${c.rs === '2024' ? ' (2024)' : ''}`, kind: 'condition', text: text.length > 600 ? `${text.slice(0, 600).replace(/\s+\S*$/, '')}…` : text, href: hrefFor('condition', c.slug) };
  }
  return (cache = g);
}
