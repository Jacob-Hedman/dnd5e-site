// @ts-nocheck — the geometry and glyph alphabets are copied verbatim from the 3.5 Codex (dnd35-site src/lib/sigil.ts).
/* Sigil grammar for the 5e Codex: every entry's plate is generated from its own data, and every mark means
   something. Same plate anatomy as the 3.5 Codex (400 × 400; the same position always means the same thing):
     CODE      top line            file number, plus level, CR, rarity or hit die in the corner
     CORE      centre (200,180)    what it is: school / class family / item type / creature type / feat category
     COUNT     copies or rings     how much: spell level, hit die, rarity, challenge rating
     INNER     centre              how it works: reach, casting depth, attunement, size
     SAVES     row at y = 312      the six abilities, STR DEX CON INT WIS CHA (classes and monsters: proficient
                                   saves; spells and items: the saving throw they call for)
     THEMES    right column        up to 3 theme glyphs (the Tags' themes and damage types)
     METER     bottom strip        classes only: one cell per level
     FRAME     border style        the group: Character solid · Magic double · Items brackets · Bestiary heavy · Rules dashed
     POWER     edges               mighty = corona · epic = corona, outer frame and stars
   Build time only. The browser gets finished SVG plus src/scripts/sigil.ts for the motion. */
import { sectionByKind } from './sections';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const f1 = (n) => (+n).toFixed(2);
const num = (s) => { const m = String(s ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? +m[0] : NaN; };

// ------------------------------------------------------------ geometry helpers (unit space, −1..1)
const P = (pts, close = true) => 'M' + pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L') + (close ? ' Z' : '');
const poly = (n, r = 1, rot = -Math.PI / 2, cx = 0, cy = 0) => P(Array.from({ length: n }, (_, i) => [cx + r * Math.cos(rot + (i * 2 * Math.PI) / n), cy + r * Math.sin(rot + (i * 2 * Math.PI) / n)]));
const star = (n, R, r, cx = 0, cy = 0) => P(Array.from({ length: n * 2 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / n, rr = i % 2 ? r : R; return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]; }));
const circ = (r, cx = 0, cy = 0) => `M${f1(cx - r)} ${f1(cy)} a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0 a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0`;
const line = (x1, y1, x2, y2) => `M${f1(x1)} ${f1(y1)} L${f1(x2)} ${f1(y2)}`;
const lens = (w = 1, h = 0.55) => `M${-w} 0 Q0 ${-h * 1.8} ${w} 0 Q0 ${h * 1.8} ${-w} 0 Z`;
const tri = (s = 1) => P([[-s, -0.58 * s], [s, -0.58 * s], [0, 1.15 * s]]); // inverted, centred on its centroid
const triUp = (s = 1) => P([[0, -1.1 * s], [s, 0.62 * s], [-s, 0.62 * s]]);
const square = (s = 0.82) => P([[-s, -s], [s, -s], [s, s], [-s, s]]);
const spiral = (r = 1, turns = 2.2) => { const pts = []; for (let i = 0; i <= 60; i++) { const t = i / 60, a = t * turns * 2 * Math.PI; pts.push([Math.cos(a) * r * t, Math.sin(a) * r * t]); } return P(pts, false); };
const arrow = (x1, y1, x2, y2, h = 0.22) => { const a = Math.atan2(y2 - y1, x2 - x1); return line(x1, y1, x2, y2) + ' ' + P([[x2 + h * Math.cos(a + 2.6), y2 + h * Math.sin(a + 2.6)], [x2, y2], [x2 + h * Math.cos(a - 2.6), y2 + h * Math.sin(a - 2.6)]], false); };

// ------------------------------------------------------------ the four powers
const FAMILY = {
  martial: { label: 'Martial', d: square(0.8) },
  arcane: { label: 'Arcane', d: tri(0.95) },
  divine: { label: 'Divine', d: circ(0.86) },
  psionic: { label: 'Psionic', d: lens(1, 0.55) },
};

// ------------------------------------------------------------ core alphabets
const SCHOOL = {
  Abjuration: poly(6, 0.9, 0), Conjuration: circ(0.8) + ' ' + [0, 1, 2, 3].map((i) => { const a = (i * Math.PI) / 2; return arrow(Math.cos(a) * 1.05, Math.sin(a) * 1.05, Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.16); }).join(' '),
  Divination: lens(1, 0.5) + ' ' + circ(0.26), Enchantment: circ(0.9) + ' ' + spiral(0.7), Evocation: star(8, 1, 0.42),
  Illusion: triUp(0.72).replace(/^M/, 'M') + ' ' + P([[0.2, -0.8], [0.95, 0.72], [-0.55, 0.72]]), Necromancy: P([[-0.7, -0.9], [0.7, -0.9], [-0.7, 0.9], [0.7, 0.9]]),
  Transmutation: circ(0.95) + ' ' + triUp(0.72), Universal: circ(0.95) + ' ' + P([[-0.67, -0.67], [0.67, -0.67], [0.67, 0.67], [-0.67, 0.67]]),
};
const DISC = {
  Clairsentience: lens(1, 0.5) + ' ' + circ(0.22) + ' ' + [-0.5, 0, 0.5].map((x) => line(x * 1.2, -0.62, x * 1.6, -1)).join(' '),
  Metacreativity: lens(1, 0.5) + ' ' + P([[-0.28, -0.28], [0.28, -0.28], [0.28, 0.28], [-0.28, 0.28]]),
  Psychokinesis: lens(1, 0.5) + ' ' + arrow(0, 0, 0.9, -0.9) + ' ' + arrow(0, 0, -0.9, 0.9),
  Psychometabolism: lens(1, 0.5) + ' ' + line(-0.3, 0, 0.3, 0) + ' ' + line(0, -0.3, 0, 0.3),
  Psychoportation: lens(1, 0.5) + ' ' + arrow(-1.1, 0.5, 1.1, -0.5),
  Telepathy: lens(0.55, 0.5).replace(/-0\.55 0/g, '-0.55 0') + ' ' + `M-0.1 0 Q-0.55 -0.55 -1 0 Q-0.55 0.55 -0.1 0 Z M0.1 0 Q0.55 -0.55 1 0 Q0.55 0.55 0.1 0 Z`,
};
const FEAT = {
  General: square(0.8), Fighter: square(0.8) + ' ' + line(-0.8, -0.8, 0.8, 0.8) + ' ' + line(0.8, -0.8, -0.8, 0.8),
  Metamagic: tri(0.95) + ' ' + star(4, 0.34, 0.1, 0, -0.1), 'Item Creation': square(0.8) + ' ' + tri(0.66).replace(/(-?\d+\.\d+) (-?\d+\.\d+)/g, (m, x, y) => `${x} ${f1(+y - 0.12)}`),
  Divine: circ(0.86), Wild: circ(0.86) + ' ' + [-0.35, 0, 0.35].map((x) => `M${x - 0.15} -0.45 Q${x + 0.2} 0 ${x - 0.1} 0.45`).join(' '),
  Psionic: lens(1, 0.55), Metapsionic: lens(1, 0.55) + ' ' + star(4, 0.3, 0.09), Epic: square(0.8) + ' ' + P([[-0.8, -0.8], [-0.8, -1.25], [-0.4, -0.98], [0, -1.3], [0.4, -0.98], [0.8, -1.25], [0.8, -0.8]], false), Special: poly(4, 1, 0),
};
const ITEM = {
  Armor: P([[-0.7, -0.85], [-0.25, -0.85], [0, -0.6], [0.25, -0.85], [0.7, -0.85], [0.6, 0.85], [-0.6, 0.85]]), Shield: circ(0.9) + ' ' + circ(0.2),
  Weapon: line(0, -1, 0, 0.55) + ' ' + line(-0.45, 0.55, 0.45, 0.55) + ' ' + line(0, 0.55, 0, 1) + ' ' + P([[-0.12, -0.75], [0, -1.05], [0.12, -0.75]], false),
  Ring: circ(0.8) + ' ' + circ(0.55), Rod: line(0, -0.6, 0, 1) + ' ' + circ(0.28, 0, -0.85), Staff: line(0, -0.55, 0, 1.05) + ' ' + triUp(0.32).replace(/(-?\d+\.\d+) (-?\d+\.\d+)/g, (m, x, y) => `${x} ${f1(+y - 0.8)}`),
  Wand: line(-0.8, 0.8, 0.45, -0.45) + ' ' + star(4, 0.38, 0.1, 0.6, -0.6), Wondrous: circ(0.95) + ' ' + star(4, 0.8, 0.22),
  Artifact: P([[-0.9, 0.6], [-0.9, -0.5], [-0.45, 0], [0, -0.8], [0.45, 0], [0.9, -0.5], [0.9, 0.6]]) + ' ' + star(4, 0.22, 0.07, 0, 0.25),
  Potion: circ(0.6, 0, 0.3) + ' ' + P([[-0.18, -0.3], [-0.18, -0.85], [0.18, -0.85], [0.18, -0.3]], false), Oil: `M0 -1 C0.75 -0.1 0.7 0.9 0 0.9 C-0.7 0.9 -0.75 -0.1 0 -1 Z`,
  Scroll: P([[-0.7, -0.6], [0.7, -0.6], [0.7, 0.6], [-0.7, 0.6]]) + ' ' + circ(0.15, -0.7, -0.6) + ' ' + circ(0.15, 0.7, 0.6),
  Cursed: circ(0.9) + ' ' + line(-0.6, -0.6, 0.6, 0.6) + ' ' + line(0.6, -0.6, -0.6, 0.6), Psicrown: P([[-0.9, 0.4], [-0.9, -0.6], [-0.45, -0.15], [0, -0.85], [0.45, -0.15], [0.9, -0.6], [0.9, 0.4]]) + ' ' + lens(0.4, 0.2).replace('M-0.4 0', 'M-0.4 0.15'),
  Universal: circ(0.95) + ' ' + square(0.66),
};
const EQUIP = { Weapons: ITEM.Weapon, 'Armor and Shields': `M-0.75 -0.85 H0.75 V0 C0.75 0.5 0 0.95 0 0.95 C0 0.95 -0.75 0.5 -0.75 0 Z`, 'Goods and Services': circ(0.9) + ' ' + square(0.28), 'Trade Goods': square(0.8) + ' ' + line(-0.8, -0.8, 0.8, 0.8) + ' ' + line(-0.8, 0.8, 0.8, -0.8) };
const ABIL = { Str: square(0.8), Dex: arrow(-0.8, 0.8, 0.8, -0.8, 0.4), Con: `M0 0.9 C-1 0.1 -0.8 -0.9 0 -0.35 C0.8 -0.9 1 0.1 0 0.9 Z`, Int: tri(0.95), Wis: circ(0.86), Cha: star(5, 1, 0.42) };
const CHAPTER = { Combat: square(0.8) + ' ' + line(-0.55, -0.55, 0.55, 0.55) + ' ' + line(0.55, -0.55, -0.55, 0.55), 'Creating Magic Items': FEAT['Item Creation'] };

// ------------------------------------------------------------ the theme alphabet (42, shared by every kind)
const T = {
  Fire: triUp(0.9), Water: tri(0.85), Air: triUp(0.9) + ' ' + line(-0.55, 0.1, 0.55, 0.1), Earth: tri(0.85) + ' ' + line(-0.5, -0.05, 0.5, -0.05),
  Cold: [0, 1, 2].map((i) => { const a = (i * Math.PI) / 3; return line(Math.cos(a) * 0.95, Math.sin(a) * 0.95, -Math.cos(a) * 0.95, -Math.sin(a) * 0.95); }).join(' '),
  Electricity: P([[-0.25, -1], [0.3, -0.1], [-0.25, 0.1], [0.3, 1]], false), Acid: `M0 -0.95 C0.7 -0.1 0.65 0.9 0 0.9 C-0.65 0.9 -0.7 -0.1 0 -0.95 Z ` + circ(0.16, 0, 0.35),
  Sonic: [0.35, 0.65, 0.95].map((r) => `M${f1(r * 0.6)} ${f1(-r * 0.8)} A${r} ${r} 0 0 1 ${f1(r * 0.6)} ${f1(r * 0.8)}`).join(' ') + ' ' + circ(0.12, -0.3, 0),
  Force: poly(4, 1, 0) + ' ' + poly(4, 0.45, 0), Light: circ(0.4) + ' ' + Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return line(Math.cos(a) * 0.62, Math.sin(a) * 0.62, Math.cos(a) * 0.98, Math.sin(a) * 0.98); }).join(' '),
  Shadow: `M0.2 -0.9 A0.9 0.9 0 1 0 0.2 0.9 A0.65 0.65 0 1 1 0.2 -0.9 Z`, Poison: `M0 -0.95 C0.7 -0.1 0.65 0.9 0 0.9 C-0.65 0.9 -0.7 -0.1 0 -0.95 Z ` + line(-0.25, 0.15, 0.25, 0.55) + ' ' + line(0.25, 0.15, -0.25, 0.55),
  Death: line(-0.8, -0.8, 0.8, 0.8) + ' ' + line(0.8, -0.8, -0.8, 0.8), Disease: circ(0.9) + ' ' + circ(0.14, 0, -0.4) + ' ' + circ(0.14, -0.35, 0.3) + ' ' + circ(0.14, 0.35, 0.3),
  Good: star(4, 1, 0.3), Evil: P([[-0.85, -0.9], [0, 0.95], [0.85, -0.9]], false) + ' ' + line(-0.45, -0.1, 0.45, -0.1), Lawful: square(0.75) + ' ' + circ(0.14), Chaotic: Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return arrow(0, 0, Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0.2); }).join(' '),
  Undead: circ(0.6, 0, -0.25) + ' ' + line(-0.35, 0.55, -0.35, 0.95) + ' ' + line(0, 0.4, 0, 0.95) + ' ' + line(0.35, 0.55, 0.35, 0.95) + ' ' + circ(0.12, -0.22, -0.3) + ' ' + circ(0.12, 0.22, -0.3),
  Dragon: P([[-1, 0.6], [0, -0.9], [1, 0.6], [0.4, 0.15], [0, 0.6], [-0.4, 0.15]]), Animal: circ(0.38, 0, 0.35) + ' ' + circ(0.17, -0.55, -0.3) + ' ' + circ(0.17, 0, -0.62) + ' ' + circ(0.17, 0.55, -0.3),
  Plant: `M0 0.95 C-0.95 0 -0.4 -0.95 0 -0.95 C0.4 -0.95 0.95 0 0 0.95 Z ` + line(0, -0.6, 0, 0.95), Construct: circ(0.55) + ' ' + Array.from({ length: 6 }, (_, i) => { const a = (i * Math.PI) / 3; return line(Math.cos(a) * 0.55, Math.sin(a) * 0.55, Math.cos(a) * 0.95, Math.sin(a) * 0.95); }).join(' ') + ' ' + circ(0.18),
  Giant: circ(0.22, 0, -0.75) + ' ' + line(0, -0.5, 0, 0.4) + ' ' + line(-0.55, -0.25, 0.55, -0.25) + ' ' + line(0, 0.4, -0.4, 1) + ' ' + line(0, 0.4, 0.4, 1), Aberration: circ(0.42, 0, -0.35) + ' ' + circ(0.14, 0, -0.35) + ' ' + [-0.4, 0, 0.4].map((x) => `M${x} 0.1 q0.2 0.3 0 0.45 q-0.2 0.2 0 0.4`).join(' '),
  Celestial: circ(0.45, 0, 0.3) + ' ' + `M-0.6 -0.65 A0.6 0.22 0 1 0 0.6 -0.65 A0.6 0.22 0 1 0 -0.6 -0.65`, Fey: `M0 0 C-0.9 -1 -1 0.2 0 0 C1 0.2 0.9 -1 0 0 M0 0 C-0.6 0.9 -0.1 0.9 0 0 C0.1 0.9 0.6 0.9 0 0`,
  Fiendish: `M-0.35 0.9 C-0.35 0 -0.9 -0.3 -0.8 -0.95 M0.35 0.9 C0.35 0 0.9 -0.3 0.8 -0.95 M-0.35 0.9 H0.35`,
  Defense: `M-0.75 -0.85 H0.75 V0 C0.75 0.5 0 0.95 0 0.95 C0 0.95 -0.75 0.5 -0.75 0 Z`, Debuff: arrow(0, -0.95, 0, 0.9, 0.4), Mind: spiral(0.95), 'Mind-Affecting': spiral(0.6) + ' ' + circ(0.95),
  Stealth: Array.from({ length: 8 }, (_, i) => { const a1 = (i * Math.PI) / 4, a2 = a1 + Math.PI / 8; return `M${f1(Math.cos(a1) * 0.85)} ${f1(Math.sin(a1) * 0.85)} A0.85 0.85 0 0 1 ${f1(Math.cos(a2) * 0.85)} ${f1(Math.sin(a2) * 0.85)}`; }).join(' '),
  Mobility: P([[-0.8, -0.7], [-0.1, 0], [-0.8, 0.7]], false) + ' ' + P([[0.05, -0.7], [0.75, 0], [0.05, 0.7]], false), Healing: line(0, -0.9, 0, 0.9) + ' ' + line(-0.9, 0, 0.9, 0),
  Summoning: circ(0.9) + ' ' + arrow(0, -0.9, 0, -0.15, 0.2) + ' ' + circ(0.1, 0, 0.25), Divination: lens(1, 0.5) + ' ' + circ(0.24), Blasting: star(8, 1, 0.42), 'Battlefield control': line(-0.35, -0.9, -0.35, 0.9) + ' ' + line(0.35, -0.9, 0.35, 0.9) + ' ' + line(-0.9, -0.35, 0.9, -0.35) + ' ' + line(-0.9, 0.35, 0.9, 0.35),
  Illusion: SCHOOL.Illusion, Fear: line(0, -0.95, 0, 0.35) + ' ' + circ(0.12, 0, 0.75) + ' ' + circ(0.95), Necromantic: SCHOOL.Necromancy,
};
const THEMES = Object.keys(T);

// ------------------------------------------------------------ 5e additions to the alphabets
ITEM.Ammunition = P([[0, -1], [0.18, -0.65], [0.08, -0.65], [0.08, 0.7], [0.3, 1], [-0.3, 1], [-0.08, 0.7], [-0.08, -0.65], [-0.18, -0.65]]);
ITEM.Tool = line(-0.75, 0.75, 0.3, -0.3) + ' ' + circ(0.32, 0.5, -0.5);
const DOC = P([[-0.7, -0.95], [0.4, -0.95], [0.7, -0.65], [0.7, 0.95], [-0.7, 0.95]]) + ' ' + [-0.45, -0.1, 0.25, 0.6].map((y) => line(-0.45, y, 0.45, y)).join(' ');
const COND = circ(0.9) + ' ' + line(0, -0.55, 0, 0.2) + ' ' + circ(0.08, 0, 0.5);
const BRANCH = line(0, 0.95, 0, 0.05) + ' ' + line(0, 0.05, -0.7, -0.75) + ' ' + line(0, 0.05, 0.7, -0.75) + ' ' + circ(0.18);
const OPTION = square(0.8) + ' ' + circ(0.3);
const BACKGROUND = P([[-0.9, 0.7], [-0.9, -0.5], [0, -0.95], [0.9, -0.5], [0.9, 0.7]]) + ' ' + line(-0.9, 0.7, 0.9, 0.7) + ' ' + square(0.22).replace(/(-?\d+\.\d+) (-?\d+\.\d+)/g, (m, x, y) => `${x} ${f1(+y + 0.35)}`);
const HUMANOID = circ(0.3, 0, -0.6) + ' ' + line(0, -0.3, 0, 0.45) + ' ' + line(-0.55, -0.05, 0.55, -0.05) + ' ' + line(0, 0.45, -0.45, 1) + ' ' + line(0, 0.45, 0.45, 1);
const OOZE = `M-0.9 0.6 C-0.9 -0.2 -0.4 -0.8 0 -0.8 C0.4 -0.8 0.9 -0.2 0.9 0.6 Z ` + circ(0.12, -0.3, 0) + ' ' + circ(0.1, 0.3, 0.2);
const CREATURE = {
  aberration: ['Aberration', T.Aberration], beast: ['Beast', T.Animal], celestial: ['Celestial', T.Celestial], construct: ['Construct', T.Construct],
  dragon: ['Dragon', T.Dragon], elemental: ['Elemental', T.Earth + ' ' + T.Air], fey: ['Fey', T.Fey], fiend: ['Fiend', T.Fiendish], giant: ['Giant', T.Giant],
  humanoid: ['Humanoid', HUMANOID], monstrosity: ['Monstrosity', T.Animal + ' ' + circ(0.95)], ooze: ['Ooze', OOZE], plant: ['Plant', T.Plant], undead: ['Undead', T.Undead],
};
// 5e theme and damage names -> the shared glyph alphabet.
const THEME_GLYPH = {
  Fire: 'Fire', Cold: 'Cold', Lightning: 'Electricity', Thunder: 'Sonic', Acid: 'Acid', Poison: 'Poison', Necrotic: 'Death', Radiant: 'Light',
  Psychic: 'Mind', Force: 'Force', Air: 'Air', Earth: 'Earth', Water: 'Water', Undead: 'Undead', Fiend: 'Fiendish', Celestial: 'Celestial',
  Fey: 'Fey', Dragon: 'Dragon', Giant: 'Giant', Aberration: 'Aberration', Construct: 'Construct', Elemental: 'Earth', Plant: 'Plant', Beast: 'Animal',
  Shadow: 'Shadow', Light: 'Light', Charm: 'Mind-Affecting', Fear: 'Fear', Illusion: 'Illusion', Disease: 'Disease', Healing: 'Healing',
  Summoning: 'Summoning', 'Battlefield control': 'Battlefield control', Defense: 'Defense', Debuff: 'Debuff', Mobility: 'Mobility', Stealth: 'Stealth',
  Divination: 'Divination', 'Area damage': 'Blasting',
};
const SCHOOLS_5E = { ...SCHOOL };

const ord = (n) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`;
const AB6 = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'];
const AB3 = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
const ARCANE = /^(wizard|sorcerer|warlock|bard|artificer)/;
const DIVINE = /^(cleric|druid|paladin|ranger)/;
const RARITY = { common: 1, uncommon: 2, rare: 3, 'very rare': 4, legendary: 4, artifact: 4 };
const crNum = (s) => { const m = String(s ?? '').match(/^(\d+)\/(\d+)|^(\d+)/); return !m ? NaN : m[3] != null ? +m[3] : +m[1] / +m[2]; };

/** Compact input for the grammar, built from a full record (build time). */
export function sigilRow(rec) {
  return { k: rec.kind, n: rec.name, i: rec.id ?? fileNo(rec.slug ?? rec.name), rs: rec.rs, rec };
}
// A stable four-digit file number from the slug (5e records carry no numeric id).
function fileNo(s) {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return 1 + (h % 9999);
}

function famOf(slugs) {
  const out = new Set();
  for (const s of slugs) {
    if (ARCANE.test(s)) out.add('arcane');
    if (DIVINE.test(s)) out.add('divine');
  }
  return [...out];
}
export const themes = (r) => {
  const t = r.rec.tags ?? {};
  const names = [...(t.damage ?? []), ...(t.theme ?? [])].map((x) => THEME_GLYPH[x]).filter((x) => x && T[x]);
  return [...new Set(names)].slice(0, 3);
};
const REACH = { self: 'Range: self — small ring', touch: 'Range: touch — solid dot', area: 'Affects an area — filled disc', target: 'Range: a target at a distance — dot with arrow' };
const outl = (n) => `${n} outline${n > 1 ? 's' : ''}`;
const rings = (n) => `${n} ring${n === 1 ? '' : 's'}`;

export function spec(r) {
  const rec = r.rec;
  const k = r.k;
  const s = { kind: k, fams: [], themes: themes(r), reading: [] };
  const add = (zone, label) => s.reading.push({ zone, label });
  const copies = (d, n) => { s.cores = [d]; s.count = Math.max(1, Math.min(4, n)); s.countMode = 'copies'; };
  const savesOf = (list, mode, label) => {
    s.saves = AB6.map((a) => list.some((x) => String(x).toLowerCase().startsWith(a.slice(0, 3).toLowerCase())));
    s.saveMode = mode;
    add('saves', label);
  };
  if (k === 'class') {
    const base = rec.slug.replace(/-2024$/, '');
    const cast = rec.spellcasting ?? 'none';
    s.fams = cast === 'none' ? ['martial'] : famOf([base]).length ? famOf([base]) : ['arcane'];
    if (cast === 'half' || cast === 'third') s.fams = ['martial', ...s.fams];
    s.cores = s.fams.map((f) => FAMILY[f].d);
    s.count = { 6: 1, 8: 2, 10: 3, 12: 4 }[rec.hit_die] ?? 1; s.countMode = 'copies';
    add('core', s.fams.map((f) => FAMILY[f].label).join(' + ') + (s.fams.length > 1 ? ' (hybrid)' : '') + ' — ' + (s.fams.length > 1 ? 'overlaid shapes' : { martial: 'square', arcane: 'inverted triangle', divine: 'circle' }[s.fams[0]]));
    add('count', `Hit die d${rec.hit_die} — ${outl(s.count)}`);
    const maxSlot = Math.max(0, ...(rec.levels ?? []).map((l) => (l.slots ?? []).reduce((m, n, i) => (n > 0 ? i + 1 : m), 0)), ...(rec.levels ?? []).map((l) => l.pact?.level ?? 0));
    if (maxSlot) { s.inner = { t: 'depth', r: { 9: 26, 8: 24, 7: 22, 6: 19, 5: 16, 4: 13, 3: 11 }[maxSlot] || 10, dash: cast === 'pact' }; add('inner', `Spell slots up to ${ord(maxSlot)} level — ${cast === 'pact' ? 'Pact Magic (broken ring)' : `${cast} caster (solid ring)`}`); }
    else add('inner', 'No spellcasting — empty centre');
    savesOf(rec.saves ?? [], 'good', 'Saving throw proficiencies: ' + ((rec.saves ?? []).join(', ') || 'none'));
    s.meter = (rec.levels ?? []).length || 20;
    s.code = 'CLA'; s.corner = rec.hit_die ? `d${rec.hit_die}` : '';
  } else if (k === 'subclass') {
    const cls = String(rec.cls?.slug ?? '').replace(/-2024$/, '');
    s.fams = famOf([cls]);
    if (!s.fams.length) s.fams = ['martial'];
    copies(BRANCH, 1); s.cores = [BRANCH, FAMILY[s.fams[0]].d];
    add('core', `Subclass of the ${rec.cls?.name ?? 'class'} — the branch over its ${FAMILY[s.fams[0]].label.toLowerCase()} shape`);
    const n = (rec.features ?? []).length;
    s.inner = { t: 'rays', n: n === 0 ? 0 : n <= 3 ? 2 : n <= 6 ? 4 : 8 };
    add('inner', `${n} feature${n === 1 ? '' : 's'} — ${s.inner.n} rays`);
    s.code = 'SUB'; s.corner = rec.cls?.name ? rec.cls.name.slice(0, 3).toUpperCase() : '';
  } else if (k === 'spell') {
    const lvl = Number(rec.level ?? 0);
    s.cores = [SCHOOLS_5E[rec.school] || SCHOOL.Universal]; s.count = lvl; s.countMode = 'rings'; s.coreScale = 0.55;
    add('core', `School: ${rec.school ?? 'unknown'}`);
    add('count', lvl ? `${ord(lvl)} level — ${rings(lvl)}` : 'Cantrip — no rings');
    s.corner = lvl ? 'L' + lvl : 'C0';
    const range = String(rec.range ?? '');
    const text = String(rec.html ?? '');
    const reach = /^self/i.test(range) && !/radius|cone|cube|line|sphere|emanation/i.test(range) ? 'self' : /^touch/i.test(range) ? 'touch'
      : /\d+-foot[- ](?:radius|cone|cube|line|sphere|emanation|square|cylinder)|\(\d+-foot/i.test(range + ' ' + text) ? 'area' : 'target';
    s.inner = { t: reach }; add('inner', REACH[reach]);
    const sv = rec.tags?.save ?? [];
    savesOf(sv, 'allows', sv.length ? `Saving throw: ${sv.join(', ')}` : (rec.tags?.attack ?? []).length ? `No save — ${rec.tags.attack.join(', ').toLowerCase()}` : 'No saving throw');
    s.fams = famOf((rec.classes ?? []).map((c) => c.slug));
    if (s.fams.length) { s.lists = s.fams; add('code', 'Lists: ' + s.fams.map((f) => FAMILY[f].label).join(' + ')); }
    const flags = [rec.concentration && 'concentration', rec.ritual && 'ritual'].filter(Boolean);
    if (flags.length) add('code', `${flags.join(' and ')} — ${flags.map((f) => (f === 'ritual' ? 'R' : 'C')).join('')} beside the level`);
    if (rec.concentration) s.corner += ' C';
    if (rec.ritual) s.corner += ' R';
    s.code = 'SPE';
  } else if (k === 'feat') {
    const cat = String(rec.category ?? 'general').toLowerCase();
    const key = /epic/.test(cat) ? 'Epic' : /fighting/.test(cat) ? 'Fighter' : /origin/.test(cat) ? 'Special' : 'General';
    copies(FEAT[key], rec.prerequisite ? 2 : 1);
    add('core', `Category: ${rec.category ?? 'general'}`);
    add('count', rec.prerequisite ? `Has a prerequisite — ${outl(2)}` : 'No prerequisite — 1 outline');
    s.code = 'FEA'; s.corner = rec.prerequisite ? 'PRE' : rec.repeatable ? 'REP' : '';
  } else if (k === 'species') {
    const b = (rec.bonuses ?? []).find((x) => !/^any/.test(x));
    const ab = b ? b.slice(0, 3) : '';
    copies(ABIL[ab] || circ(0.86), 1 + Math.min(3, (rec.traits ?? []).length > 6 ? 3 : (rec.traits ?? []).length > 3 ? 2 : (rec.traits ?? []).length > 0 ? 1 : 0));
    add('core', ab ? `Best ability: ${ab}` : 'Flexible ability scores — plain circle');
    add('count', `${(rec.traits ?? []).length} traits — ${outl(s.count)}`);
    const size = rec.size ?? 'Medium';
    const t = /Small|Tiny/.test(size) && !/Medium/.test(size) ? 'self' : /Medium/.test(size) ? 'touch' : 'area';
    s.inner = { t }; add('inner', `Size: ${size} — ${{ self: 'small ring', touch: 'solid dot', area: 'filled disc' }[t]}`);
    s.code = 'SPC'; s.corner = rec.speed ? `${rec.speed} ft` : '';
  } else if (k === 'background') {
    copies(BACKGROUND, 1); add('core', 'Background — the house');
    if (rec.feat) { s.inner = { t: 'touch' }; add('inner', `Grants a feat (${rec.feat}) — solid dot`); }
    const sk = String(rec.skills ?? '').split(/,\s*/).filter(Boolean);
    s.code = 'BKG'; s.corner = sk.length ? `${sk.length} skills` : '';
  } else if (k === 'magic_item') {
    const ty = String(rec.item_type ?? 'Wondrous item');
    const key = /^weapon/i.test(ty) ? 'Weapon' : /shield/i.test(ty) ? 'Shield' : /^armou?r/i.test(ty) ? 'Armor' : /^ring/i.test(ty) ? 'Ring' : /^rod/i.test(ty) ? 'Rod'
      : /^staff/i.test(ty) ? 'Staff' : /^wand/i.test(ty) ? 'Wand' : /^potion/i.test(ty) ? 'Potion' : /^scroll/i.test(ty) ? 'Scroll' : /^ammunition/i.test(ty) ? 'Ammunition' : 'Wondrous';
    const rar = String(rec.rarity ?? '').toLowerCase();
    const rk = Object.keys(RARITY).filter((x) => rar.startsWith(x)).sort((a, b) => b.length - a.length)[0];
    copies(ITEM[key], RARITY[rk] ?? 1);
    add('core', `Type: ${ty}`); add('count', rk ? `Rarity: ${rk} — ${outl(s.count)}` : 'Rarity varies — 1 outline');
    s.inner = { t: rec.attunement ? 'self' : 'touch' }; add('inner', rec.attunement ? 'Requires attunement — small ring' : 'No attunement — solid dot');
    const sv = rec.tags?.save ?? [];
    if (sv.length) savesOf(sv, 'allows', `Saving throw: ${sv.join(', ')}`);
    s.code = 'ITM'; s.corner = rk ? rk.split(' ').map((w) => w[0].toUpperCase()).join('') : '';
    if (rk === 'artifact') { s.power = 'epic'; s.powerWhy = 'artifact'; } else if (rk === 'legendary') { s.power = 'mighty'; s.powerWhy = 'legendary'; }
  } else if (k === 'equipment') {
    const cat = rec.category;
    const d = cat === 'weapon' ? ITEM.Weapon : cat === 'armor' ? ITEM.Armor : cat === 'shield' ? ITEM.Shield : cat === 'tool' ? ITEM.Tool : cat === 'gear' && /ammunition/i.test(rec.subcategory ?? '') ? ITEM.Ammunition : circ(0.9) + ' ' + square(0.28);
    const cost = Number(String(rec.cost ?? '').replace(/[^\d.]/g, '')) * (/cp/.test(rec.cost ?? '') ? 0.01 : /sp/.test(rec.cost ?? '') ? 0.1 : /pp/.test(rec.cost ?? '') ? 10 : 1);
    copies(d, isFinite(cost) && cost > 0 ? (cost < 10 ? 1 : cost < 100 ? 2 : cost < 1000 ? 3 : 4) : 1);
    add('core', `${rec.subcategory ?? cat}`); add('count', rec.cost ? `Cost ${rec.cost} — ${outl(s.count)}` : '1 outline');
    const dm = String(rec.damage ?? '');
    if (/bludg|pierc|slash/i.test(dm)) { s.inner = { t: 'dmg', b: /bludg/i.test(dm), p: /pierc/i.test(dm), sl: /slash/i.test(dm) }; add('inner', `Damage: ${dm}`); }
    s.code = 'EQP'; s.corner = rec.cost ?? '';
  } else if (k === 'monster') {
    const ty = String(rec.line ?? '').replace(/^\S+\s+/, '').split(/[\s,(]/)[0].toLowerCase();
    const [label, d] = CREATURE[ty] ?? ['Creature', circ(0.86)];
    const cr = crNum(rec.cr);
    copies(d, !isFinite(cr) ? 1 : cr < 1 ? 1 : cr < 5 ? 2 : cr < 11 ? 3 : 4);
    add('core', `Type: ${label}`); add('count', isFinite(cr) ? `Challenge ${String(rec.cr).split(' ')[0]} — ${outl(s.count)}` : 'Challenge unknown — 1 outline');
    const sv = String(rec.saves ?? '').split(/,\s*/).filter(Boolean);
    savesOf(sv, 'good', sv.length ? `Saving throw proficiencies: ${sv.join(', ')}` : 'No saving throw proficiencies');
    if ((rec.legendary ?? []).length) { s.inner = { t: 'area' }; add('inner', 'Legendary actions — filled disc'); }
    s.code = 'MON'; s.corner = isFinite(cr) ? `CR ${String(rec.cr).split(' ')[0]}` : '';
    if (cr >= 20) { s.power = 'epic'; s.powerWhy = `challenge ${String(rec.cr).split(' ')[0]}`; } else if (cr >= 13 || (rec.legendary ?? []).length) { s.power = 'mighty'; s.powerWhy = cr >= 13 ? `challenge ${String(rec.cr).split(' ')[0]}` : 'legendary'; }
  } else if (k === 'class_option') {
    copies(OPTION, rec.level_min ? Math.min(4, 1 + Math.floor(rec.level_min / 5)) : 1);
    add('core', `${rec.type ?? 'Class option'}${rec.cls?.name ? ` (${rec.cls.name})` : ''}`);
    add('count', rec.level_min ? `From level ${rec.level_min} — ${outl(s.count)}` : 'No level requirement — 1 outline');
    s.code = 'OPT'; s.corner = rec.level_min ? `L${rec.level_min}` : '';
  } else if (k === 'condition') {
    copies(COND, 1); add('core', 'Condition'); s.code = 'CON';
  } else {
    copies(DOC, 1); add('core', `Rules${rec.chapter ? `: ${rec.chapter}` : ''}`); s.code = 'RUL';
  }
  add('themes', s.themes.length ? 'Themes: ' + s.themes.join(', ') : 'No theme tags');
  if (!s.power && k === 'spell' && s.count >= 9) { s.power = 'mighty'; s.powerWhy = '9th-level spell'; }
  if (!s.power && k === 'feat' && /epic/i.test(rec.category ?? '')) { s.power = 'epic'; s.powerWhy = 'epic boon'; }
  if (s.power) add('power', s.power === 'epic' ? `Epic (${s.powerWhy}) — corona, outer frame and stars` : `Mighty (${s.powerWhy}) — corona of rays around the core`);
  return s;
}

// ------------------------------------------------------------ drawing
const WING_BY_GROUP = { Character: 'solid', Magic: 'double', Items: 'brackets', Bestiary: 'heavy', Rules: 'dashed' };
const wingOf = (k) => WING_BY_GROUP[sectionByKind(k)?.group] || 'solid';
const CX = 200, CY = 180, R = 92;
const g = (d, sw = 2, extra = '') => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const at = (x, y, s, inner) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${f1(s)})">${inner.replace(/stroke-width="([\d.]+)"/g, (m, w) => `stroke-width="${(+w / s).toFixed(4)}"`)}</g>`;

/** The finished plate as SVG markup. `r` comes from sigilRow(). */
export function plate(r, opts = {}) {
  const s = spec(r);
  const col = { ink: '#000', line: '#fff', hot: '#ff2a1a', ...(opts.colors || {}) };
  const Z = (zone, content, hit) => `<g class="z" data-zone="${zone}">${hit}${content}</g>`;
  let o = `<svg viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(r.n)} sigil: ${esc(s.reading.map((x) => x.label).join('; '))}" style="color:${col.line}">`;
  o += `<rect width="400" height="400" fill="${col.ink}"/>`;
  const w = wingOf(r.k);
  if (w === 'solid') o += `<rect x="10" y="10" width="380" height="380" fill="none" stroke="currentColor" stroke-width="2"/>`;
  if (w === 'double') o += `<rect x="10" y="10" width="380" height="380" fill="none" stroke="currentColor" stroke-width="2"/><rect x="17" y="17" width="366" height="366" fill="none" stroke="currentColor" stroke-width="1"/>`;
  if (w === 'brackets') o += ['M10 44 V10 H44', 'M356 10 H390 V44', 'M390 356 V390 H356', 'M44 390 H10 V356'].map((d) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="3"/>`).join('');
  if (w === 'heavy') o += `<rect x="12" y="12" width="376" height="376" fill="none" stroke="currentColor" stroke-width="7"/>`;
  if (w === 'dashed') o += `<rect x="10" y="10" width="380" height="380" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="10 7"/>`;
  // code line: file number, the families' small marks, the corner value in red
  const fileNo = `${s.code}-${String(r.i).padStart(4, '0')}`;
  let code = `<text x="30" y="46" fill="currentColor" font-family="IBM Plex Mono, monospace" font-size="15" letter-spacing="2">${esc(fileNo)}</text>`;
  if (s.corner) code += `<text x="370" y="46" fill="${col.hot}" text-anchor="end" font-family="IBM Plex Mono, monospace" font-size="15">${esc(s.corner)}</text>`;
  if (s.lists) code += s.lists.map((f, i) => at(240 - i * 24, 41, 8, g(FAMILY[f].d, 1.6))).join('');
  o += Z('code', code, `<rect class="hit" fill="transparent" x="18" y="22" width="364" height="34"/>`);
  // core + count
  let core = '';
  const cs = s.coreScale || 1;
  if (s.countMode === 'rings') {
    for (let i = 0; i < s.count; i++) core += `<circle class="draw" cx="${CX}" cy="${CY}" r="${f1(R * 0.62 + i * 4.6)}" fill="none" stroke="currentColor" stroke-width="${i === s.count - 1 ? 2 : 1.2}"/>`;
    core += at(CX, CY, R * cs * 0.9, s.cores.map((d) => g(d, 2.4, ' class="draw"')).join(''));
  } else {
    const scales = [1, 0.8, 0.62, 0.46].slice(0, Math.max(1, s.count));
    s.cores.forEach((d, j) => { const sc = j === 0 ? scales : [1]; sc.forEach((k, i) => (core += at(CX, CY, R * k * (j ? 0.86 : 1), g(d, i === 0 ? 3 : 1.6, ' class="draw"')))); });
  }
  o += Z('core', core, `<circle class="hit" fill="transparent" cx="${CX}" cy="${CY}" r="${R + 14}"/>`);
  // inner
  let inner = '';
  const I = s.inner;
  if (I) {
    if (I.t === 'depth') inner = `<circle class="draw" cx="${CX}" cy="${CY}" r="${I.r}" fill="none" stroke="currentColor" stroke-width="2.4"${I.dash ? ' stroke-dasharray="6 5"' : ''}/>`;
    if (I.t === 'self') inner = `<circle cx="${CX}" cy="${CY}" r="8" fill="none" stroke="currentColor" stroke-width="2.4"/>`;
    if (I.t === 'touch') inner = `<circle cx="${CX}" cy="${CY}" r="7" fill="currentColor"/>`;
    if (I.t === 'area') inner = `<circle cx="${CX}" cy="${CY}" r="15" fill="currentColor"/><circle cx="${CX}" cy="${CY}" r="21" fill="none" stroke="currentColor" stroke-width="1.4"/>`;
    if (I.t === 'target') inner = `<circle cx="${CX - 10}" cy="${CY}" r="6" fill="currentColor"/><path d="M${CX - 4} ${CY} H${CX + 20} M${CX + 13} ${CY - 6} L${CX + 20} ${CY} L${CX + 13} ${CY + 6}" fill="none" stroke="currentColor" stroke-width="2.4"/>`;
    if (I.t === 'rays') { inner = `<circle cx="${CX}" cy="${CY}" r="5" fill="currentColor"/>`; for (let i = 0; i < I.n; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / I.n; inner += `<path d="M${f1(CX + Math.cos(a) * 10)} ${f1(CY + Math.sin(a) * 10)} L${f1(CX + Math.cos(a) * 26)} ${f1(CY + Math.sin(a) * 26)}" stroke="currentColor" stroke-width="2.4"/>`; } }
    if (I.t === 'dmg') { if (I.b) inner += `<circle cx="${CX - 14}" cy="${CY}" r="6" fill="currentColor"/>`; if (I.p) inner += `<path d="M${CX} ${CY - 14} V${CY + 14}" stroke="currentColor" stroke-width="3"/>`; if (I.sl) inner += `<path d="M${CX + 6} ${CY + 12} L${CX + 22} ${CY - 12}" stroke="currentColor" stroke-width="3"/>`; }
  }
  o += Z('inner', inner, `<circle class="hit" fill="transparent" cx="${CX}" cy="${CY}" r="30"/>`);
  // saves: the six abilities
  if (s.saves) {
    let sv = '';
    AB3.forEach((a, i) => {
      const x = 85 + i * 46;
      const on = s.saves[i];
      sv += on ? `<circle cx="${x}" cy="312" r="8" fill="currentColor"/>` : `<circle cx="${x}" cy="312" r="7" fill="none" stroke="currentColor" stroke-width="1.6" opacity=".55"/>`;
      sv += `<text x="${x}" y="338" text-anchor="middle" fill="currentColor" opacity="${on ? 1 : 0.7}" font-family="IBM Plex Mono, monospace" font-size="11">${a}</text>`;
    });
    o += Z('saves', sv, `<rect class="hit" fill="transparent" x="62" y="298" width="276" height="46"/>`);
  }
  // themes (right column)
  let th = '';
  s.themes.forEach((t, i) => { th += `<g data-theme="${esc(t)}">${at(356, 96 + i * 34, 9.5, g(T[t], 1.8))}<rect class="hit" fill="transparent" x="340" y="${80 + i * 34}" width="32" height="32"/></g>`; });
  o += Z('themes', th, `<rect class="hit" fill="transparent" x="338" y="78" width="36" height="${Math.max(36, s.themes.length * 34)}"/>`);
  // meter
  if (s.meter) {
    const n = s.meter, cw = 348 / n; let m = '';
    for (let i = 0; i < n; i++) m += `<rect class="lamp" data-l="${i + 1}" x="${f1(26 + i * cw + 1)}" y="352" width="${f1(cw - 2)}" height="22" fill="${col.ink}" stroke="currentColor" stroke-width="1.4"/>`;
    o += Z('meter', m, `<rect class="hit" fill="transparent" x="22" y="348" width="356" height="30"/>`);
    s.reading.push({ zone: 'meter', label: `${n} class levels — one cell each` });
  }
  // power marks
  let pw = '';
  if (s.power) {
    const rr = s.countMode === 'rings' ? R * 0.62 + Math.max(0, s.count - 1) * 4.6 + 12 : R + 16;
    let rays = '';
    const n = s.power === 'epic' ? 36 : 24;
    for (let i = 0; i < n; i++) { const a = (i * 2 * Math.PI) / n, len = s.power === 'epic' && i % 3 === 0 ? 14 : 8; rays += `<path d="M${f1(CX + Math.cos(a) * rr)} ${f1(CY + Math.sin(a) * rr)} L${f1(CX + Math.cos(a) * (rr + len))} ${f1(CY + Math.sin(a) * (rr + len))}" stroke="currentColor" stroke-width="1.6"/>`; }
    pw += `<g class="corona" style="transform-origin:${CX}px ${CY}px">${rays}</g>`;
    if (s.power === 'epic') {
      pw += `<rect x="3" y="3" width="394" height="394" fill="none" stroke="currentColor" stroke-width="1"/>`;
      [[3, 3], [200, 3], [397, 3], [3, 200], [397, 200], [3, 397], [200, 397], [397, 397]].forEach(([x, y]) => (pw += at(x, y, 7, `<path d="${star(4, 1, 0.28)}" fill="${col.ink}" stroke="currentColor" stroke-width="1.6"/>`)));
    }
  }
  if (pw) o += Z('power', pw, '');
  return o + '</svg>';
}

/** A theme glyph's path, for the rules-text damage marks (global.css .rl-g.g-*). */
export const glyphPath = (name) => T[name] ?? '';
export { FAMILY, T, THEMES };
