// The printable 5e character sheet (/characters/print/?id=…): the whole sheet drawn as paper pages for play at
// the table, then printed or saved as a PDF by the browser. Pure: sheet + derived numbers in, HTML out.
//
// Layout, blended from the sheets players already know:
//   page 1  "At the table": the official sheet's anatomy (abilities down the left, the combat cluster at
//           the top, attacks in the middle), the 2024 sheet's skills grouped under their ability, HeroQuill's
//           action-economy panels (Action / Bonus action / Reaction) and resource pips, and a strip of
//           conditions to tick in pencil.
//   page 2  Features, equipment with attunement slots, coins, proficiencies.
//   page 3  Spellcasting (only when the character casts): DC and attack up top, slot pips, spells by level.
//   page 4  Story and notes (only when there is text, or when asked for a blank notes page).
// Two looks on this one markup: Modern (the Codex's white paper, hard black rules, one black plate, signal red
// for what you roll; print5e.css) and Classic (serif, parchment and crimson; print5e-classic.css).
// Every number added to a d20 is printed in a red-edged chip; numbers you compare against (AC, DC,
// passives) sit in black outline boxes.
import {
  ABILITIES, AB_NAME, SKILLS, fxFor, fxKeys,
  type Sheet, type Derived, type Resource, type Ab, type EffMod, type Fx,
} from './sheet5e.ts';

export interface PrintOpts {
  spells: boolean;
  story: boolean;
  notes: boolean;
  /** Class slug -> sigil plate SVG (the Codex's class sigils). */
  sigils: Record<string, string>;
  /** Spell slug -> [time, range, duration, concentration, ritual, components, school, save, damage]. */
  spellData: Record<string, (string | number)[]>;
  /** Glyph name -> inline SVG (game-icons). */
  icon: (name: string) => string;
  printed: string;
  rev: number;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Signed with a real minus sign. */
export const sg = (x: number) => (x >= 0 ? `+${x}` : `−${Math.abs(x)}`);
const ord = (l: number) => `${l}${l === 1 ? 'st' : l === 2 ? 'nd' : l === 3 ? 'rd' : 'th'}`;
const pips = (n: number, cls = 'pip') => (n > 0 ? `<span class="pips">${`<i class="${cls}"></i>`.repeat(Math.min(n, 30))}</span>` : '');
const abShort = (a: string) => a.toUpperCase();

const TARGET: Record<string, string> = {
  ac: 'AC', init: 'initiative', speed: 'speed', hpmax: 'hit point maximum', attack: 'attack rolls', damage: 'damage',
  spelldc: 'spell save DC', spellatk: 'spell attacks', 'save:all': 'all saves', 'skill:all': 'all skills',
};
export function targetName(t: string): string {
  if (TARGET[t]) return TARGET[t];
  if ((ABILITIES as readonly string[]).includes(t)) return AB_NAME[t as Ab];
  const [k, v] = t.split(':');
  if (k === 'save') return `${AB_NAME[v as Ab] ?? v} saves`;
  if (k === 'check') return `${AB_NAME[v as Ab] ?? v} checks`;
  if (k === 'skill') return SKILLS.find(([s]) => s === v)?.[1] ?? v;
  return t;
}
/** "+1 AC, advantage on Strength checks" */
export function modsText(mods: EffMod[]): string {
  return mods
    .map((m) =>
      m.kind === 'bonus' ? `${sg(m.value)}${['speed'].includes(m.target) ? ' ft' : ''} ${targetName(m.target)}`
      : m.kind === 'set' ? `${targetName(m.target)} becomes ${m.value}`
      : `${m.kind === 'adv' ? 'advantage' : 'disadvantage'} on ${targetName(m.target)}`,
    )
    .join(', ');
}

/** A d20 bonus: the number you add to the roll. Advantage / disadvantage from effects ride along as a tag. */
const roll = (x: number, f?: Fx | null, cls = '') => {
  const tag = f && f.adv !== f.dis ? `<b class="advtag ${f.adv ? 'is-adv' : 'is-dis'}" title="${esc(f.from.join(', '))}">${f.adv ? 'ADV' : 'DIS'}</b>` : '';
  const touched = f && (f.bonus || f.set) ? ' is-fx' : '';
  return `<span class="roll${touched} ${cls}">${sg(x)}</span>${tag}`;
};
const fxOf = (d: Derived, path: string) => {
  const f = fxFor(d.fx, fxKeys(path));
  return f.from.length ? f : null;
};

// Which turn slot a feature uses, read from its own text. Only the first sentence that names one counts.
type Slot = 'action' | 'bonus' | 'reaction' | '';
export function slotOf(text: string): Slot {
  const t = text.replace(/\s+/g, ' ');
  if (/\bbonus action\b/i.test(t)) return 'bonus';
  if (/\b(as a|use your|you can use your|take a) reaction\b|\breaction\b[^.]{0,40}\bwhen\b/i.test(t)) return 'reaction';
  if (/\b(as an|use an|use your|take the|take a|you can use an?|magic) action\b/i.test(t)) return 'action';
  return '';
}

const passiveFeature = /^(languages?|ability score (increase|improvement)|bonus proficienc|expertise|fighting style|.*order$|blood hunter order|roguish archetype|subclass)/i;

export function renderPrint(sh: Sheet, d: Derived, res: Resource[], o: PrintOpts): string {
  const name = sh.header.name || 'Unnamed hero';
  const classLine = sh.classes.filter((c) => c.levels > 0).map((c) => `${esc(c.name)} ${c.levels}${c.subclass ? ` <small>${esc(c.subclass)}</small>` : ''}`).join(' <span class="sep">/</span> ');
  const ic = o.icon;
  const foot = () => `<footer class="pf"><span><b>${esc(name)}</b> · level ${d.level} · ${esc(sh.ruleset)} rules</span><span class="pf-key"><span class="roll">+0</span> add to a d20 <span class="box">00</span> a target number</span><span>D&amp;D 5e Codex · rev ${o.rev} · ${esc(o.printed)}</span></footer>`;

  // ------------------------------------------------------------------------------------ hero plate
  const sig = sh.classes.filter((c) => c.levels > 0 && o.sigils[c.slug]).slice(0, 3).map((c) => `<span class="ph-sig">${o.sigils[c.slug]}</span>`).join('');
  const portrait = sh.header.portrait ? `<span class="ph-por" style="background-image:url(${esc(sh.header.portrait)})"></span>` : '';
  const ident = [
    sh.species.name && ['Race', sh.species.name], sh.background.name && ['Background', sh.background.name],
    sh.header.alignment && ['Alignment', sh.header.alignment], sh.header.size && ['Size', sh.header.size], sh.header.player && ['Player', sh.header.player],
  ].filter(Boolean) as string[][];
  const xp = d.xpNext ? `${sh.header.xp.toLocaleString('en-US')} / ${d.xpNext.toLocaleString('en-US')} XP` : `${sh.header.xp.toLocaleString('en-US')} XP`;
  const hero = `<header class="ph">
  ${portrait || sig ? `<div class="ph-art">${portrait}${sig}</div>` : ''}
  <div class="ph-id">
    <div class="ph-file">CHARACTER · ${esc(sh.ruleset)}${sh.header.campaign ? ` · ${esc(sh.header.campaign)}` : ''}</div>
    <h1 class="ph-name">${esc(name)}</h1>
    <div class="ph-cls">${classLine || '<small>No class</small>'}</div>
    <dl class="ph-tags">${ident.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
  </div>
  <div class="ph-lvl"><small>Level</small><b>${d.level}</b><small class="ph-xp">${xp}</small></div>
</header>`;

  // ------------------------------------------------------------------------------------ vitals
  const acFx = fxOf(d, 'ac.total');
  const hd = d.hitDice.map((h) => `<div class="hd"><b>d${h.die}</b>${pips(h.total, 'pip sq')}</div>`).join('');
  const vitals = `<section class="vit">
  <div class="v v-ac"><svg viewBox="0 0 100 112" aria-hidden="true"><path d="M50 3 L95 16 V52 C95 80 76 100 50 109 C24 100 5 80 5 52 V16 Z"/></svg><b>${d.ac.total}</b><small>Armor class</small><em>${esc(d.ac.from)}${acFx ? ` · ${esc(acFx.from.join(', '))}` : ''}</em></div>
  <div class="v v-hp"><div class="v-h">${ic('hp')}Hit points <small>write the running total in pencil</small></div>
    <div class="hp-grid"><div class="hp-max"><small>Max</small><b>${d.hpMax}</b></div><div class="hp-w is-cur"><small>Current</small></div><div class="hp-w is-temp"><small>Temp</small></div></div>
    <div class="hp-tally"><small>Damage / healing</small></div>
  </div>
  <div class="v v-stat"><div class="v-h">${ic('init')}Initiative</div>${roll(d.init, fxOf(d, 'init'), 'is-xl')}</div>
  <div class="v v-stat"><div class="v-h">${ic('speed')}Speed</div><b class="v-big">${d.speed}<small> ft</small></b></div>
  <div class="v v-stat"><div class="v-h">${ic('bab')}Prof. bonus</div><b class="v-big">${sg(d.pb)}</b></div>
  <div class="v v-hd"><div class="v-h">Hit dice <small>short rest</small></div>${hd || '<small>—</small>'}</div>
  <div class="v v-ds"><div class="v-h">Death saves</div><div class="ds"><span>Pass</span>${pips(3, 'pip')}</div><div class="ds"><span>Fail</span>${pips(3, 'pip is-x')}</div></div>
</section>`;

  // ------------------------------------------------------------------------------------ abilities column
  const abil = ABILITIES.map((a) => {
    const prof = !!(sh.saves[a] || d.granted.saves[a]);
    const skills = SKILLS.filter(([, , ab]) => ab === a).map(([k, n]) => {
      const p = Math.max(sh.skills[k], d.granted.skills[k] ? (d.granted.skills[k].expert ? 2 : 1) : 0);
      return `<li><i class="dot d${p}"></i><span>${esc(n)}</span>${roll(d.skills[k], fxOf(d, `skills.${k}`))}<i class="adj"></i></li>`;
    }).join('');
    const scoreFx = fxOf(d, `scores.${a}`);
    return `<div class="ab">
  <div class="ab-h">${ic(a)}<span>${AB_NAME[a]}</span><span class="ab-sc${scoreFx ? ' is-fx' : ''}">${d.scores[a]}</span><i class="adj is-inv" title="pencil: changed score"></i></div>
  <div class="ab-b"><div class="ab-mod">${roll(d.mods[a], null, 'is-xl')}<small>check</small></div>
    <ul><li class="is-save"><i class="dot d${prof ? 1 : 0}"></i><span>Saving throw</span>${roll(d.saves[a], fxOf(d, `saves.${a}`))}<i class="adj"></i></li>${skills}</ul>
  </div>
</div>`;
  }).join('');
  const darkv = sh.features.find((f) => /darkvision/i.test(f.name));
  const dvFt = darkv ? (darkv.text.match(/(\d+)\s*(feet|ft)/i)?.[1] ?? '60') : '';
  const senses = `<div class="sen"><h3>Senses</h3>
  <div><span class="box">${d.passive.perception}</span>Passive Perception</div>
  <div><span class="box">${d.passive.insight}</span>Passive Insight</div>
  <div><span class="box">${d.passive.investigation}</span>Passive Investigation</div>
  ${dvFt ? `<div><span class="box is-wide">${dvFt} ft</span>Darkvision</div>` : ''}
</div>`;
  const abLegend = `<p class="legend"><i class="dot d1"></i> proficient <i class="dot d2"></i> expertise${sh.joat ? ' · Jack of All Trades included' : ''}</p>`;

  // ------------------------------------------------------------------------------------ attacks
  const attackRows = sh.attacks.map((x, i) => {
    const a = d.attacks[i];
    return `<tr><td class="at-n"><b>${esc(x.name || 'Attack')}</b>${x.notes ? `<small>${esc(x.notes)}</small>` : ''}</td><td class="at-r">${roll(a.toHit, fxOf(d, 'attacks'))}</td><td class="at-d">${esc(a.dmg || '—')}</td></tr>`;
  });
  for (const c of d.casting) attackRows.push(`<tr class="is-spell"><td class="at-n"><b>Spell attack</b><small>${esc(c.cls)} · ${abShort(c.ability)}</small></td><td class="at-r">${roll(c.attack)}</td><td class="at-d">save DC <span class="box">${c.dc}</span></td></tr>`);
  const blank = Math.max(3, 6 - attackRows.length);
  for (let i = 0; i < blank; i++) attackRows.push(`<tr class="is-blank"><td></td><td></td><td></td></tr>`);
  const extra = sh.features.find((f) => /^extra attack/i.test(f.name));
  const nAtk = extra ? (/three|four/i.test(extra.text) && /(three|four) times/i.test(extra.text) ? 3 : 2) : 1;
  const attacks = `<section class="blk at"><h2>${ic('melee')}Attacks${nAtk > 1 ? ` <small>${nAtk} attacks per Attack action (Extra Attack)</small>` : ''}</h2>
<table><thead><tr><th>Weapon or spell</th><th>To hit</th><th>Damage</th></tr></thead><tbody>${attackRows.join('')}</tbody></table></section>`;

  // ------------------------------------------------------------------------------------ action economy
  const slot: Record<Exclude<Slot, ''>, string[]> = { action: [], bonus: [], reaction: [] };
  for (const f of sh.features) {
    if (!f.name || passiveFeature.test(f.name)) continue;
    const s = slotOf(f.text);
    if (s && !slot[s].includes(f.name)) slot[s].push(f.name);
  }
  const econ = `<section class="eco">
  <div class="eco-c"><h3><i class="shape s-circle"></i>Action</h3><ul>${['Attack', ...slot.action].map((n) => `<li>${esc(n)}</li>`).join('')}</ul><p>Dash · Disengage · Dodge · Help · Hide · Influence · Magic · Ready · Search · Study · Utilize</p></div>
  <div class="eco-c"><h3><i class="shape s-tri"></i>Bonus action</h3><ul>${slot.bonus.map((n) => `<li>${esc(n)}</li>`).join('') || '<li class="dim">—</li>'}</ul></div>
  <div class="eco-c"><h3><i class="shape s-sq"></i>Reaction</h3><ul>${['Opportunity Attack', ...slot.reaction].map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>
</section>`;

  // ------------------------------------------------------------------------------------ resources
  const restTag = (r: Resource['rest']) => (r === 'short' ? '<em class="rest is-sr">SR</em>' : r === 'long' ? '<em class="rest is-lr">LR</em>' : '');
  const featUses = sh.features.filter((f) => f.uses.trim()).map((f) => {
    const n = Number(f.uses.match(/\d+/)?.[0] ?? 0);
    return `<li><span>${esc(f.name)}</span>${n > 0 && n <= 20 ? pips(n) : `<b>${esc(f.uses)}</b>`}</li>`;
  });
  const resRows = [
    ...res.map((r) => `<li${r.names ? ' class="is-names"' : ''}><span>${esc(r.label.replace(/ \(([^)]+)\)$/, ''))}<small>${esc(r.names?.length ? r.names.join(', ') : r.label.match(/\(([^)]+)\)$/)?.[1] ?? '')}</small></span>${r.max > 0 ? pips(r.max) : `<b>${esc(r.value)}</b>`}${restTag(r.rest)}</li>`),
    ...featUses,
  ];
  const resources = `<section class="blk rs"><h2>${ic('regen')}Resources <small>tick as you spend · <em class="rest is-sr">SR</em> back on a short rest · <em class="rest is-lr">LR</em> long rest</small></h2>
<ul class="rs-l">${resRows.join('') || '<li class="dim">No tracked resources.</li>'}${'<li class="is-blank"><span></span><span class="pips"><i class="pip"></i><i class="pip"></i><i class="pip"></i></span></li>'.repeat(resRows.length % 2 ? 1 : 2)}</ul></section>`;

  // ------------------------------------------------------------------------------------ effects
  const itemFx = sh.inventory.filter((i) => i.mods.length).map((i) => ({ name: i.name, on: i.equipped && (!i.attune || i.attuned), mods: i.mods, note: i.attune ? 'needs attunement' : 'while equipped', until: '' as const }));
  const effs = [...sh.effects, ...itemFx];
  const effects = `<section class="blk ef"><h2>${ic('mods')}Effects <small>switch on in pencil · already counted in the numbers above when ✓</small></h2>
<ul class="ef-l">${effs.map((e) => `<li><i class="cb${e.on ? ' on' : ''}"></i><b>${esc(e.name || 'Effect')}</b><span>${esc(modsText(e.mods))}${e.note ? ` <small>${esc(e.note)}</small>` : ''}${e.until ? ` <em class="rest is-${e.until === 'short' ? 'sr' : 'lr'}">ends ${e.until === 'short' ? 'SR' : 'LR'}</em>` : ''}</span></li>`).join('')}<li class="is-blank"><i class="cb"></i><b></b><span></span></li><li class="is-blank"><i class="cb"></i><b></b><span></span></li></ul></section>`;

  const CONDS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];
  const conds = `<section class="cnd"><div class="cnd-l"><h3>Conditions</h3>${CONDS.map((c) => `<span><i class="cb"></i>${c}</span>`).join('')}</div>
<div class="cnd-r"><div class="chk"><i class="pip dia${sh.combat.inspiration ? ' on' : ''}"></i>${sh.ruleset === '2024' ? 'Heroic Inspiration' : 'Inspiration'}</div><div class="ex"><span>Exhaustion</span>${[1, 2, 3, 4, 5, 6].map((i) => `<i class="exb${i <= sh.combat.exhaustion ? ' on' : ''}">${i}</i>`).join('')}</div></div></section>`;

  const page1 = `<section class="pg pg-1">${hero}${vitals}
<div class="p1">
  <aside class="p1-l">${abil}${abLegend}</aside>
  <div class="p1-r">${attacks}${econ}${resources}${effects}${senses}<section class="blk n1"><h2>${ic('story')}Notes <small>changes on the fly, loot, names, clues</small></h2><div class="lines is-fill"></div></section></div>
</div>${conds}${foot()}</section>`;

  // ------------------------------------------------------------------------------------ page 2: gear + features
  const g = d.granted.profs;
  const join = (hand: string, auto: string[]) => [...auto, ...hand.split(/[,;]\s*/).filter(Boolean)].filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).join(', ');
  const langFeat = sh.features.find((f) => /^languages?$/i.test(f.name));
  const langs = join(sh.profs.languages, g.languages) || (langFeat ? langFeat.text.replace(/^You can (speak, read, and write|speak, read and write) /i, '').replace(/\.$/, '') : '');
  const profs = `<section class="blk pr"><h2>${ic('skills')}Proficiencies &amp; languages</h2><dl>
  <div><dt>Armor</dt><dd>${esc(join(sh.profs.armor, g.armor) || '—')}</dd></div>
  <div><dt>Weapons</dt><dd>${esc(join(sh.profs.weapons, g.weapons) || '—')}</dd></div>
  <div><dt>Tools</dt><dd>${esc(join(sh.profs.tools, g.tools) || '—')}</dd></div>
  <div><dt>Languages</dt><dd>${esc(langs || '—')}</dd></div>${sh.masteries.length ? `
  <div><dt>Weapon mastery</dt><dd>${esc(sh.masteries.join(', '))}</dd></div>` : ''}</dl></section>`;

  const inv = sh.inventory;
  const att = inv.filter((i) => i.attune && i.attuned);
  const attSlots = [0, 1, 2].map((i) => `<div class="att-s${att[i] ? ' on' : ''}"><i class="pip dia${att[i] ? ' on' : ''}"></i><span>${esc(att[i]?.name ?? '')}</span></div>`).join('');
  const invRows = inv.map((i) => `<tr${i.equipped ? ' class="is-eq"' : ''}><td><i class="cb${i.equipped ? ' on' : ''}"></i></td><td><b>${esc(i.name)}</b>${i.attune ? ' <em class="att">A</em>' : ''}${i.mods.length ? `<small>${esc(modsText(i.mods))}</small>` : i.notes ? `<small>${esc(i.notes)}</small>` : ''}${i.kind === 'armor' && i.ac ? `<small>AC ${esc(i.ac)}</small>` : ''}</td><td class="n">${i.qty}</td><td class="n">${i.weight ? +(i.qty * i.weight).toFixed(2) : ''}</td></tr>`).join('');
  const blanks = '<tr class="is-blank"><td><i class="cb"></i></td><td></td><td></td><td></td></tr>'.repeat(Math.max(6, 16 - inv.length));
  const coins = (['pp', 'gp', 'ep', 'sp', 'cp'] as const).map((k) => `<div class="coin c-${k}"><small>${k.toUpperCase()}</small><b></b></div>`).join('');
  const gear = `<section class="blk gr"><h2>${ic('gear')}Equipment <small>✓ worn or wielded · <em class="att">A</em> needs attunement</small></h2>
<div class="gr-top"><div class="att-w"><h3>Attuned (3 max)</h3>${attSlots}</div><div class="coins">${coins}</div>
<div class="carry"><small>Carried</small><b>${d.carry.weight} lb</b><small>of ${d.carry.capacity} lb · push/drag ${d.carry.push}</small></div></div>
<table><thead><tr><th></th><th>Item</th><th>Qty</th><th>lb</th></tr></thead><tbody>${invRows}${blanks}</tbody></table></section>`;

  const groups = new Map<string, typeof sh.features>();
  for (const f of sh.features) {
    const k = f.source || 'Other';
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const feats = [...groups.entries()].map(([src, fs]) => `<div class="ft-g"><h3>${esc(src)}</h3>${fs.map((f) => {
    const s = slotOf(f.text);
    const n = Number(f.uses.match(/\d+/)?.[0] ?? 0);
    return `<div class="ft"><h4>${s ? `<i class="shape s-${s === 'action' ? 'circle' : s === 'bonus' ? 'tri' : 'sq'}" title="${s}"></i>` : ''}${esc(f.name)}${f.uses ? (n > 0 && n <= 20 ? pips(n) : ` <small>${esc(f.uses)}</small>`) : ''}</h4><p>${esc(f.text)}</p></div>`;
  }).join('')}</div>`).join('');
  const page2 = `<section class="pg pg-2"><div class="p2-top">${gear}${profs}</div>
<section class="blk n2"><h2>${ic('story')}Notes &amp; changes <small>new gear, level-up changes, stat adjustments</small></h2><div class="lines"></div></section>
<section class="blk ft-w"><h2>${ic('features')}Features &amp; traits <small><i class="shape s-circle"></i> action <i class="shape s-tri"></i> bonus action <i class="shape s-sq"></i> reaction</small></h2><div class="ft-cols">${feats || '<p class="dim">No features.</p>'}</div></section>
${foot()}</section>`;

  // ------------------------------------------------------------------------------------ page 3: spells
  const casts = d.casting.length > 0 || d.pact || sh.spells.length > 0;
  const talents = (sh.talents ?? []).length
    ? `<section class="blk ft-w"><h2>${ic('features')}Talents</h2><div class="ft-cols">${sh.talents.map((t) => `<div class="ft"><h4>${esc(t.name)}${t.source || t.uses ? ` <small>${esc([t.source, t.uses].filter(Boolean).join(' · '))}</small>` : ''}</h4>${t.text ? `<p>${esc(t.text)}</p>` : ''}</div>`).join('')}</div></section>`
    : '';
  let page3 = '';
  if (o.spells && !casts && talents) page3 = `<section class="pg pg-3">${talents}${foot()}</section>`;
  if (o.spells && casts) {
    const head = d.casting.map((c) => `<div class="sc"><div class="sc-c">${esc(c.cls)}</div><div class="sc-n"><small>Ability</small><b>${abShort(c.ability)}</b></div><div class="sc-n"><small>Save DC</small><span class="box is-xl">${c.dc}</span></div><div class="sc-n"><small>Attack</small>${roll(c.attack, null, 'is-xl')}</div></div>`).join('');
    const levels = Array.from({ length: 10 }, (_, l) => l).filter((l) => l === 0 || d.slots[l - 1] > 0 || sh.spells.some((s) => s.level === l) || (d.pact && d.pact.level === l));
    const lv = levels.map((l) => {
      const list = sh.spells.filter((s) => s.level === l).sort((a, b) => a.name.localeCompare(b.name));
      const slots = l ? d.slots[l - 1] : 0;
      const pact = d.pact && d.pact.level === l ? `<span class="pact">Pact ${pips(d.pact.slots, 'pip is-pact')}</span>` : '';
      const rows = list.map((s) => {
        const x = o.spellData[s.slug];
        const short = (t: unknown) => String(t ?? '').replace(/\bbonus action\b/i, 'bonus').replace(/\breaction\b.*/i, 'reaction').replace(/(\d+) (minute|hour|round)s?/i, '$1 $2').replace(/^Instantaneous$/i, 'instant').replace(/^Concentration, up to /i, '').replace(/feet/g, 'ft');
        const flags = x ? `${x[3] ? '<em class="fl is-c" title="concentration">C</em>' : ''}${x[4] ? '<em class="fl is-r" title="ritual">R</em>' : ''}` : '';
        const what = x ? [x[7] && `${x[7]} save`, x[8]].filter(Boolean).join(' · ') : '';
        return `<tr><td>${l ? `<i class="cb${s.prepared ? ' on' : ''}"></i>` : '<i class="dot d1"></i>'}</td><td class="sn"><b>${esc(s.name)}</b>${flags}${s.notes || what ? `<small>${esc([what, s.notes].filter(Boolean).join(' · '))}</small>` : ''}</td><td>${esc(short(x?.[0]))}</td><td>${esc(short(x?.[1]))}</td><td>${esc(short(x?.[2]))}</td></tr>`;
      }).join('');
      return `<div class="sl"><h3><span>${l ? `${ord(l)} level` : 'Cantrips'}</span>${l ? `${pips(slots, 'pip')}${pact}` : '<small>at will</small>'}</h3><table><thead><tr><th></th><th>Spell</th><th>Time</th><th>Range</th><th>Duration</th></tr></thead><tbody>${rows}${'<tr class="is-blank"><td><i class="cb"></i></td><td></td><td></td><td></td><td></td></tr>'.repeat(list.length ? 1 : 2)}</tbody></table></div>`;
    }).join('');
    page3 = `<section class="pg pg-3"><section class="blk sp"><h2>${ic('spells')}Spellcasting${d.multiclassSlots ? ` <small>multiclass caster level ${d.casterLevel}</small>` : ''}</h2>
<div class="sc-w">${head}${d.pact ? `<div class="sc"><div class="sc-c">Pact Magic</div><div class="sc-n"><small>Slots</small><b>${d.pact.slots}</b></div><div class="sc-n"><small>Slot level</small><b>${ord(d.pact.level)}</b></div><div class="sc-n"><small>Back on</small><b>short rest</b></div></div>` : ''}</div>
<p class="legend"><i class="cb on"></i> prepared <em class="fl is-c">C</em> concentration <em class="fl is-r">R</em> ritual · tick a slot pip when you spend it</p>
<div class="sl-cols">${lv}</div></section>${talents}${foot()}</section>`;
  }

  // ------------------------------------------------------------------------------------ page 4: story
  const st = sh.story;
  const hasStory = [st.personality, st.ideals, st.bonds, st.flaws, st.backstory, st.notes, sh.header.appearance, sh.header.age].some((x) => x.trim());
  let page4 = '';
  if ((o.story && hasStory) || o.notes) {
    const box = (k: string, v: string) => `<div class="sb"><h3>${k}</h3>${v.trim() ? `<p>${esc(v)}</p>` : '<div class="lines"></div>'}</div>`;
    page4 = `<section class="pg pg-4">${o.story && hasStory ? `<section class="blk sy"><h2>${ic('story')}Story</h2>
<div class="sy-g">${box('Personality', st.personality)}${box('Ideals', st.ideals)}${box('Bonds', st.bonds)}${box('Flaws', st.flaws)}</div>
${sh.header.appearance || sh.header.age ? `<div class="sb"><h3>Appearance</h3><p>${esc([sh.header.age && `Age ${sh.header.age}`, sh.header.appearance].filter(Boolean).join(' · '))}</p></div>` : ''}
${st.backstory ? `<div class="sb"><h3>Backstory</h3><p>${esc(st.backstory)}</p></div>` : ''}${st.notes ? `<div class="sb"><h3>Notes</h3><p>${esc(st.notes)}</p></div>` : ''}</section>` : ''}
${o.notes ? `<section class="blk nt"><h2>${ic('story')}Session notes</h2><div class="lines is-tall"></div></section>` : ''}${foot()}</section>`;
  }

  const pages = [page1, page2, page3, page4].filter(Boolean);
  return pages.join('');
}
