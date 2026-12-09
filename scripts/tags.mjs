// Tags for the browse filters and the entry pages, derived from an entry's own text (5e).
// Used by export-data.mjs. Adapted from the 3.5 Codex's theme engine (dnd35-site scripts/facets.mjs):
// the same idea (a short, curated list of themes matched against name and text), with 5e's damage
// types, conditions, saving throws and creature types.
//
//   tagsFor(kind, name, text) -> { theme: [], damage: [], save: [], condition: [], attack: [] }
//     theme      cross-section themes ("Fire", "Undead", "Healing", "Battlefield control" …)
//     damage     damage types the entry deals ("Fire", "Necrotic" …)
//     save       saving throws it calls for ("Dexterity" …)
//     condition  conditions it can impose ("Frightened" …)
//     attack     "Spell attack", "Weapon attack"

export const DAMAGE = ['Acid', 'Bludgeoning', 'Cold', 'Fire', 'Force', 'Lightning', 'Necrotic', 'Piercing', 'Poison', 'Psychic', 'Radiant', 'Slashing', 'Thunder'];
export const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Exhaustion', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];
export const ABILITIES = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'];

// Themes: matched word-ish against name + the start of the text. Kept curated so the filter stays legible.
const THEMES = {
  Fire: /\b(fire|flames?|flaming|burn|inferno|magma|lava|ember|scorch|blaze)\w*/i,
  Cold: /\b(cold|ice|icy|frost|freez|glacial|winter|rime|frozen)\w*/i,
  Lightning: /\b(lightning|electric|shock|storm)\w*/i,
  Thunder: /\b(thunder|sonic|boom|shatter)\w*/i,
  Acid: /\b(acid|corros)\w*/i,
  Poison: /\b(poison|venom|toxic|toxin)\w*/i,
  Necrotic: /\b(necrotic|necroman|wither|life ?drain)\w*/i,
  Radiant: /\b(radiant|radiance|holy|sacred|divine light|sunlight|sunburst|daylight)\w*/i,
  Psychic: /\b(psychic|psionic|telepath|mind)\w*/i,
  Force: /\bforce (?:damage|field|wall)|\bwall of force\b/i,
  Air: /\b(winds?|whirlwind|gale|cyclone|gust|air elemental)\b/i,
  Earth: /\b(earth|stone|rock|boulder|tremor|seismic)\w*/i,
  Water: /\b(water|aquatic|tidal|ocean|wave|flood|drown|underwater)\w*/i,
  Undead: /\b(undead|zombie|skeleton|ghoul|vampir|lich|wraith|spectr|ghost|wight|mummy|revenant)\w*/i,
  Fiend: /\b(fiend|demon|devil|infernal|abyss|hell|yugoloth)\w*/i,
  Celestial: /\b(celestial|angel|deva|planetar|solar\b|empyrean|unicorn)\w*/i,
  Fey: /\b(fey|faerie|feywild|pixie|sprite|dryad|satyr|hag)\b/i,
  Dragon: /\b(dragon|draconic|wyrm|drake|breath weapon)\w*/i,
  Giant: /\b(giant|titan|ogre|troll)\w*/i,
  Aberration: /\b(aberrat|tentacle|far realm|mind flayer|beholder|aboleth)\w*/i,
  Construct: /\b(construct|golem|clockwork|automaton|animated object|modron)\w*/i,
  Elemental: /\b(elemental|genie|djinni|efreeti|primordial)\w*/i,
  Plant: /\b(plants?|trees?|forest|vines?|thorns?|bloom|flowers?|brambles?|fung\w*)\b/i,
  Beast: /\b(beasts?|animals?|wild shape|wolf|bear|hawk|serpent)\b/i,
  Shadow: /\b(shadow|gloom|darkness|shadowfell|nightmare)\w*/i,
  Light: /\b(bright light|dim light|sheds? light|glow|luminous|light cantrip)\b/i,
  Charm: /\b(charm|compuls|dominat|suggestion|beguil|enthrall)\w*/i,
  Fear: /\b(fear|frighten|terror|dread|horror|panic)\w*/i,
  Illusion: /\b(illusion|illusory|phantasm|figment|disguise|mirage)\w*/i,
  Disease: /\b(disease|plague|contagi|pestilen|rot\b)\w*/i,
  Time: /\b(time stop|haste\b|slow\b|chronurg|temporal|initiative)\w*/i,
};
const PLAYSTYLE = {
  Healing: /\b(regains? (?:a number of )?hit points|heal|cure wounds|restore|revivify|resurrect|raise dead|temporary hit points)\w*/i,
  Summoning: /\b(summons?|summoned|conjures? (?:a|an|one|two|three|\w+ )?(?:creatures?|spirits?|elementals?|fey|beasts?|animals?|celestials?|fiends?|minions?|woodland)|animate dead|create undead|find familiar|find steed|planar ally|planar binding|familiar\b)/i,
  'Battlefield control': /\b(wall of|difficult terrain|entangle|web\b|grease|restrained|knocked prone|pushed? (?:up to )?\d+ feet|speed (?:becomes|is reduced))\w*/i,
  Defense: /\b(bonus to (?:AC|armor class)|resistance to|immune to|immunity|ward\b|protect|shield|sanctuary|absorb|deflect)\w*/i,
  Debuff: /\b(disadvantage on|curse|weaken|penalty|subtract|reduced by|can't take reactions)\w*/i,
  Mobility: /\b(teleport|misty step|dimension door|flying speed|fly speed|\bfly\b|climbing speed|swimming speed|jump|speed increases|dash\b)\w*/i,
  Stealth: /\b(becomes? invisible|turns? invisible|invisibility|silence|hide\b|pass without trace|nondetection|stealth)\w*/i,
  Divination: /\b(detect|scrying|scry\b|locate|augury|divinat|true seeing|truesight|comprehend|clairvoy|arcane eye|identify)\w*/i,
  Social: /\b(persuasion|deception|intimidation|charisma \((?:persuasion|deception)|speak with|tongues|friends\b)\w*/i,
  Utility: /\b(mending|prestidigitation|thaumaturgy|druidcraft|unseen servant|tiny hut|rope trick|floating disk|bag of holding|alarm)\b/i,
};

const has = (re, s) => re.test(s);
const uniq = (a) => [...new Set(a)];

export function tagsFor(kind, name, text) {
  const t = String(text ?? '');
  // "This spell has no effect on undead or constructs": not what the entry is about.
  const about = t.replace(/[^.]*\b(?:no effect on|doesn't affect|does not affect|can't affect|immune to this|aren't affected|isn't affected|are not affected|unaffected)\b[^.]*\./gi, ' ');
  const hay = `${name} ${about.slice(0, 900)}`;
  const theme = [];
  for (const [k, re] of Object.entries(THEMES)) if (has(re, hay)) theme.push(k);
  for (const [k, re] of Object.entries(PLAYSTYLE)) if (has(re, hay)) theme.push(k);
  if (/\b(?:takes?|taking|deals?|dealing|extra|additional)\b[^.]{0,60}\bdamage\b/i.test(t) && /\b(?:each|every) creature (?:in|within)\b|\bcreatures? in (?:a|an|the) (?:\d+-foot|area|sphere|cone|cube|line|emanation)/i.test(t)) theme.push('Area damage');

  const damage = uniq(DAMAGE.filter((d) => new RegExp(`\\b${d}\\s+damage\\b`, 'i').test(t)));
  const save = uniq(ABILITIES.filter((a) => new RegExp(`\\b${a}\\s+saving throw|\\b${a}\\s+save\\b|\\b${a.slice(0, 3)}\\.?\\s+save\\b`, 'i').test(t)));
  const condition = uniq(
    CONDITIONS.filter((c) => {
      const w = c === 'Exhaustion' ? 'exhaustion|exhausted' : c === 'Grappled' ? 'grappled' : c.toLowerCase();
      // "is frightened", "becomes paralyzed", "the frightened condition", "knocked prone"
      return new RegExp(`\\b(?:is|are|be|becomes?|become|knocked|falls?|level of|levels of|the|have the|has the)\\s+(?:${w})\\b|\\b(?:${w}) condition\\b`, 'i').test(t);
    }),
  );
  const attack = [];
  if (/\b(?:ranged|melee)?\s*spell attack\b/i.test(t)) attack.push('Spell attack');
  if (/\b(?:ranged|melee)\s+weapon attack\b|\bweapon attack\b|\bAttack Roll:/i.test(t)) attack.push('Weapon attack');
  return { theme: uniq(theme), damage, save, condition, attack };
}

/** Plain text from the exporter's HTML (tags dropped, entities decoded). */
export function textOf(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
