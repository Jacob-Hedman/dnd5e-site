// Rules-text highlighting for 5e (browser-safe core; src/lib/rules.ts adds entry links on the server), adapted from the 3.5 Codex (dnd35-site src/lib/rules.ts). Each kind of
// rules fact gets its own mark, so a page can be scanned for what matters at the table:
//
//   dice          1d6, 8d6, 2d4 + 1, d20                   yellow fill
//   DCs, saves    DC 15, Dexterity saving throw            black chip
//   attacks       melee spell attack, Weapon Attack Roll   black chip
//   conditions    frightened, prone, restrained            red underline, glossary card (2014 or 2024 text)
//   terms         advantage, concentration, cover          dotted underline, glossary card
//   damage        fire damage, necrotic resistance         the damage type's glyph before the word
//   bonuses       +1 bonus, −2 penalty                     mono; penalties in red ink
//   time          1 minute, bonus action, reaction         mono
//
// Output is HTML: text between tags is escaped and the only tags added are our own.
import type { LinkContext } from './links';
/** Turns plain text into escaped HTML, linking entry names where it can (src/lib/links.ts on the server). */
export type Linker = (text: string, ctx?: LinkContext) => string;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);

const CONDITIONS = ['blinded', 'charmed', 'deafened', 'exhaustion', 'exhausted', 'frightened', 'grappled', 'incapacitated', 'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious'];
const COND_KEY: Record<string, string> = { exhausted: 'exhaustion' };
const TERM: [RegExp, string][] = [
  [/^advantage$/i, 'advantage'],
  [/^disadvantage$/i, 'disadvantage'],
  [/^concentration$/i, 'concentration'],
  [/^opportunity attacks?$|^attacks? of opportunity$/i, 'opportunity-attack'],
  [/^difficult terrain$/i, 'difficult-terrain'],
  [/cover$/i, 'cover'],
  [/^(?:resistance|vulnerability)$/i, 'resistance'],
  [/^temporary hit points$/i, 'temporary-hit-points'],
  [/^critical hits?$/i, 'critical-hit'],
  [/^(?:short|long) rest$/i, ''],
  [/^darkvision$/i, 'darkvision'],
  [/^blindsight$/i, 'blindsight'],
  [/^truesight$/i, 'truesight'],
  [/^tremorsense$/i, 'tremorsense'],
  [/obscured$/i, 'obscured'],
  [/^proficiency bonus$/i, 'proficiency-bonus'],
  [/inspiration$/i, 'heroic-inspiration'],
];
// Damage types -> the theme glyphs the stylesheet has (global.css .rl-g.g-*).
const GLYPH: Record<string, string> = {
  acid: 'Acid', cold: 'Cold', fire: 'Fire', force: 'Force', lightning: 'Electricity', thunder: 'Sonic',
  necrotic: 'Death', radiant: 'Good', poison: 'Poison', psychic: 'Psychic',
};

const AB = '(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma|Str|Dex|Con|Int|Wis|Cha)';
// Alternatives are tried left to right at each position, so longer and more specific forms first.
const RX = new RegExp(
  [
    `(?<dc>\\bDC\\s?\\d+\\b)`,
    `(?<dice>\\b\\d+d\\d+(?:\\s?[-+]\\s?\\d+)?\\b|\\bd(?:4|6|8|10|12|20|100)\\b)`,
    `(?<save>\\b${AB}\\.?\\s(?:saving throws?|saves?)\\b|\\bsaving throws? \\(${AB}\\)|\\b${AB} Saving Throw:)`,
    `(?<atk>\\b(?:melee or ranged |ranged or melee |melee |ranged )?(?:spell|weapon) attacks?(?: rolls?)?\\b|\\b(?:Melee|Ranged|Melee or Ranged) Attack Roll:)`,
    `(?<bon>(?<![\\w/])[+\\-−–]\\d+\\s(?:(?:[a-z]+)\\s)?(?:bonus|penalty)\\b)`,
    `(?<time>\\b\\d+\\s(?:round|minute|hour|day)s?\\b|\\b(?:bonus actions?|reactions?|Magic action|Utilize action)\\b)`,
    `(?<dmg>\\b(?:acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)(?=\\s(?:damage|resistance|immunity|vulnerability)\\b))`,
    `(?<term>\\b(?:advantage|disadvantage|concentration|opportunity attacks?|attacks? of opportunity|difficult terrain|(?:half|three-quarters|total) cover|resistance|vulnerability|temporary hit points|critical hits?|darkvision|blindsight|truesight|tremorsense|(?:lightly|heavily) obscured|proficiency bonus|heroic inspiration)\\b)`,
    `(?<cond>\\b(?:${CONDITIONS.join('|')})\\b)`,
  ].join('|'),
  'gi',
);

export interface HlContext extends LinkContext {
  /** The entry's rules set: condition cards show that edition's text. */
  rs?: string;
}

const g = (key: string, href: string, label: string, cls: string) => `<a class="rl ${cls}" href="${href}" data-g="${key}">${label}</a>`;
const capAb = (s: string) => s.replace(/^(strength|dexterity|constitution|intelligence|wisdom|charisma)\b/, (m) => m[0].toUpperCase() + m.slice(1));

/** Highlights one stretch of plain text (no tags). */
export function highlightRules(input?: string | null, ctx?: HlContext, linkify: Linker = (x) => esc(x)): string {
  const t = String(input ?? '');
  const sfx = ctx?.rs === '2024' ? '-2024' : '';
  let out = '';
  let last = 0;
  for (const m of t.matchAll(RX)) {
    const x = m.groups!;
    const raw = m[0];
    out += linkify(t.slice(last, m.index), ctx);
    last = m.index! + raw.length;
    if (x.dc) out += `<span class="rl rl-dc">${esc(raw)}</span>`;
    else if (x.dice) out += `<span class="rl rl-dice">${esc(raw)}</span>`;
    else if (x.save) out += `<span class="rl rl-save">${esc(capAb(raw))}</span>`;
    else if (x.atk) out += `<span class="rl rl-save">${esc(raw)}</span>`;
    else if (x.bon) out += `<span class="rl ${/penalty/i.test(raw) || /^[-−–]/.test(raw) ? 'rl-pen' : 'rl-bon'}">${esc(raw)}</span>`;
    else if (x.time) out += `<span class="rl rl-time">${esc(raw)}</span>`;
    else if (x.dmg) {
      const gl = GLYPH[raw.toLowerCase()];
      out += `<span class="rl rl-dmg">${gl ? `<i class="rl-g g-${gl}" aria-hidden="true"></i>` : ''}${esc(raw)}</span>`;
    } else if (x.term) {
      const key = TERM.find(([re]) => re.test(raw))?.[1] || (/short rest/i.test(raw) ? 'short-rest' : /long rest/i.test(raw) ? 'long-rest' : '');
      out += key ? g(key, `/reference/glossary/#${key}`, esc(raw), 'rl-term') : esc(raw);
    } else if (x.cond) {
      const base = COND_KEY[raw.toLowerCase()] ?? raw.toLowerCase();
      const key = base + sfx;
      out += g(key, `/conditions/${key}/`, esc(raw), 'rl-cond');
    } else out += esc(raw);
  }
  return out + linkify(t.slice(last), ctx);
}

const DECODE: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
/**
 * Highlighting for the exporter's HTML: only text between tags is marked up, and never inside a link,
 * a heading or a table header (their text stays as it is).
 */
export function highlightHtml(html?: string | null, ctx?: HlContext, linkify?: Linker): string {
  let skip = 0;
  let em = 0;
  return String(html ?? '')
    .split(/(<[^>]+>)/)
    .map((part) => {
      if (part.startsWith('<')) {
        if (/^<(a|h\d|th|code)\b/i.test(part)) skip++;
        else if (/^<\/(a|h\d|th|code)>/i.test(part)) skip = Math.max(0, skip - 1);
        else if (/^<(em|i)>/i.test(part)) em++;
        else if (/^<\/(em|i)>/i.test(part)) em = Math.max(0, em - 1);
        return part;
      }
      if (skip || !part.trim()) return part;
      if (ctx) ctx.em = em > 0;
      return highlightRules(part.replace(/&(#39|[a-z]+);/gi, (m, e) => DECODE[e.toLowerCase()] ?? m), ctx, linkify);
    })
    .join('');
}
