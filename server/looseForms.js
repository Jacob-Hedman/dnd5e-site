// Looser forms of a name typed on the character sheet, shared by the sheet page's links
// (src/lib/searchcore.js linkEntry) and the API's resolved view (server/codex.js nameForms).

/**
 * Looser forms of a typed name, tried after the exact ones (linkEntry in src/lib/searchcore.js,
 * nameForms in server/codex.js): a number at the end ("Regeneration 15", "Smite 2/day"); for gear the container
 * of a named thing ("Ring of Friend Shield" → Friend Shield, "Potion of Death Ward" → Death Ward,
 * "Brick of Soul Steel" → Soul Steel), "Rod" in a metamagic rod ("Metamagic Rod, Quicken, Greater"),
 * a last comma part ("Crown of White Ravens, Master"); for weapons and armor the base weapon at
 * the end ("Everdancing Dancing Longsword" → Longsword, "Soul Steel Dagger of Holy" → Dagger).
 * @param {string} name @param {string} list
 * @returns {{ form: string, kinds?: string[], exact?: boolean }[]}
 */
export function looseForms(name, list) {
  const out = [];
  const t = name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/^\s*\(?\d+\)?\s*[×x]?\s+/, ' ').replace(/\s+/g, ' ').trim();
  const nonum = t.replace(/\s*[+−-]?\d+(?:d\d+)?(?:\/(?:day|round|-|—))?$/i, '').trim();
  if (nonum && nonum !== t) out.push({ form: nonum });
  if (['weapons', 'armor', 'possessions'].includes(list)) {
    // Only an entry of exactly that name: "Ring of Protection" is not Protection +6.
    const of = t.match(/^(ring|rod|staff|wand|potion|oil|scroll|elixir|brick|ingot|bar)s? of (.+)$/i);
    if (of) {
      const what = of[1].toLowerCase();
      const kinds = /potion|oil|scroll|elixir/.test(what) ? ['spell'] : /brick|ingot|bar/.test(what) ? ['crafting_material'] : ['item'];
      out.push({ form: of[2], kinds, exact: true });
    }
    if (/\brod\b/i.test(t)) out.push({ form: t.replace(/\s*\brod\b/i, ''), kinds: ['item'] });
    if (t.includes(',')) out.push({ form: t.replace(/,[^,]*$/, '') });
  }
  if (list === 'weapons' || list === 'armor') {
    const words = t.replace(/\s+of\s.*$/i, '').replace(/(^|\s)\+\d+(?=\s|$)/g, ' ').trim().split(/\s+/);
    for (let n = Math.min(2, words.length - 1); n >= 1; n--) out.push({ form: words.slice(-n).join(' '), kinds: ['equipment'] });
  }
  return out;
}
