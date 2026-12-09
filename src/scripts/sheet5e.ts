// The 5e character sheet page (src/pages/characters/sheet.astro). Loads the sheet, draws it, keeps every
// total current (src/lib/sheet5e.ts derive) and saves on its own a moment after the last change.
//
// Safety: every save sends the version it was based on; if the sheet was changed elsewhere the server
// refuses (409) and nothing is overwritten until the reader chooses. Every save keeps the version it
// replaced (History, newest 20), and Export downloads the whole sheet.
//
// Markup conventions in the drawn sheet:
//   data-f="path" data-t="num|text|bool|onum"   an input bound to a sheet field ("abilities.str.base")
//   data-o="path" [data-sg]                     a computed value from derive() (data-sg: shown signed)
//   data-dyn="name"                              a block redrawn when what it shows changes
import {
  ABILITIES, AB_NAME, SKILLS, SKILL_BY_NAME, normalize, derive, signed, itemFromCodex,
  planLevel, applyLevel, splitOptions, backgroundSkills, SPECIES_SKIP, removeLevel, featAbility, prereqProblems, speciesBonuses, setGrant, spellLimits, resources, restResources, granted, fxFor, fxKeys,
  type Sheet, type Derived, type Effect, type EffMod, type Ab, type Grant, type RClass, type RSub,
} from '../lib/sheet5e';
import { api, ask, esc, getPin, setPin, when, ApiError, type Loaded } from './api';

interface Rules {
  classes: (RClass & any)[]; subclasses: (RSub & any)[]; species: any[]; backgrounds: any[]; feats: any[]; spells: any[]; equipment: any[]; magic: any[];
}
let rulesP: Promise<Rules> | null = null;
const rules = () => (rulesP ??= fetch('/data/sheet-rules.json', { credentials: 'same-origin' }).then((r) => {
  if (!r.ok) throw new Error(`Codex data unavailable (${r.status})`);
  return r.json();
}));

const INIT = new WeakSet<HTMLElement>();
const ROUTE: Record<string, string> = { class: 'classes', subclass: 'subclasses', species: 'species', background: 'backgrounds', feat: 'feats', spell: 'spells', equipment: 'equipment', magic: 'magic-items' };
const link = (kind: string, slug: string, text: string) => (slug ? `<a href="/${ROUTE[kind]}/${esc(slug)}/" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text));
const base = (slug: string) => slug.replace(/-2024$/, '');
const ord = (l: number) => (l === 0 ? 'Cantrip' : `${l}${l === 1 ? 'st' : l === 2 ? 'nd' : l === 3 ? 'rd' : 'th'}`);

function getAt(o: any, path: string) {
  return path.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
}
function setAt(o: any, path: string, v: unknown) {
  const ks = path.split('.');
  const last = ks.pop()!;
  const t = ks.reduce((x, k) => x[k], o);
  t[last] = v;
}

export function initSheet5e() {
  const found = document.querySelector<HTMLElement>('[data-sheet5e]');
  if (!found || INIT.has(found)) return;
  INIT.add(found);
  const root: HTMLElement = found;
  const id = new URLSearchParams(location.search).get('id') ?? '';
  const form = root.querySelector<HTMLFieldSetElement>('[data-root]')!;
  const statusEl = root.querySelector<HTMLElement>('[data-status]')!;
  const banner = root.querySelector<HTMLElement>('[data-banner]')!;
  const status = (t: string, bad = false) => {
    statusEl.textContent = t;
    statusEl.classList.toggle('is-bad', bad);
  };

  let sh: Sheet;
  let d: Derived;
  let rev = 0;
  let locked = false;
  let readonly = false;
  let dirty = false;
  let saving = false;
  let conflict = false;
  let timer = 0;
  const dynSig = new Map<string, string>();

  // ------------------------------------------------------------------------------------------ fields
  const inp = (path: string, t: 'num' | 'text' | 'onum' = 'text', extra = '') => {
    const v = getAt(sh, path);
    return `<input data-f="${path}" data-t="${t}" value="${esc(v ?? '')}"${t !== 'text' ? ' inputmode="numeric"' : ''} ${extra} />`;
  };
  const chk = (path: string, extra = '') => `<input type="checkbox" data-f="${path}" data-t="bool"${getAt(sh, path) ? ' checked' : ''} ${extra} />`;
  const area = (path: string, rows = 3) => `<textarea data-f="${path}" data-t="text" rows="${rows}">${esc(getAt(sh, path))}</textarea>`;
  const sel = (path: string, opts: [string, string][]) => {
    const v = String(getAt(sh, path));
    return `<select data-f="${path}" data-t="${typeof getAt(sh, path) === 'number' ? 'num' : 'text'}">${opts.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  };
  const out = (path: string, sg = false) => `<output data-o="${path}"${sg ? ' data-sg' : ''}></output>`;
  const lab = (caption: string, inner: string, cls = '') => `<label class="cs-hf ${cls}">${inner}<span>${esc(caption)}</span></label>`;
  const sec = (n: string, title: string, body: string, tools = '') => `<section class="s5-sec"><h2 class="cs-sh"><span class="sn">${n}</span>${esc(title)}${tools}</h2>${body}</section>`;
  const del = (list: string, i: number) => `<button type="button" class="cmp-btn s5-x" data-del="${list}" data-i="${i}" aria-label="Remove">×</button>`;
  const ABOPT: [string, string][] = ABILITIES.map((a) => [a, a.toUpperCase()]);

  // ------------------------------------------------------------------------------------------ drawing
  function draw() {
    const scroll = window.scrollY;
    form.innerHTML = [
      drawHead(), drawClasses(), drawAbilities(), drawCombat(), drawEffects(), drawAttacks(), drawSpells(), drawFeatures(), drawGear(), drawStory(),
    ].join('');
    dynSig.clear();
    recalc();
    window.scrollTo(0, scroll);
  }

  const drawHead = () => `
<header class="cs-file s5-file">
  <h1 class="cs-name" data-o-name>${esc(sh.header.name || 'Unnamed character')}</h1>
  <p class="head"><span data-o-line></span></p>
  <div class="cs-head">
    <div style="--w:4;--wn:6" class="cs-hf">${inp('header.name')}<span>Character name</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${inp('header.player')}<span>Player</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${sel('ruleset', [['2024', '2024 rules'], ['2014', '2014 rules']])}<span>Rules</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${inp('header.alignment')}<span>Alignment</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${inp('header.campaign')}<span>Campaign</span></div>
    <div style="--w:3;--wn:3" class="cs-hf s5-pickf"><span class="s5-val">${link('species', sh.species.slug, sh.species.name || '—')}</span><button type="button" class="cmp-btn" data-pick="species">${sh.species.name ? 'Change' : 'Choose'}</button><span>Species</span></div>
    <div style="--w:3;--wn:3" class="cs-hf s5-pickf"><span class="s5-val">${link('background', sh.background.slug, sh.background.name || '—')}</span><button type="button" class="cmp-btn" data-pick="background">${sh.background.name ? 'Change' : 'Choose'}</button><span>Background</span></div>
    <div style="--w:2;--wn:2" class="cs-hf">${inp('header.xp', 'num')}<span>XP</span></div>
    <div style="--w:2;--wn:2" class="cs-hf">${sel('header.size', ['Tiny', 'Small', 'Medium', 'Large'].map((x) => [x, x]))}<span>Size</span></div>
    <div style="--w:2;--wn:2" class="cs-hf">${inp('header.age')}<span>Age</span></div>
  </div>
  <dl class="glance cs-glance s5-glance">
    <div><dt>Level</dt><dd>${out('level')}</dd></div>
    <div><dt>Proficiency</dt><dd>${out('pb', true)}</dd></div>
    <div><dt>Armor class</dt><dd>${out('ac.total')}</dd></div>
    <div><dt>Hit points</dt><dd><span data-o-hp></span></dd></div>
    <div><dt>Initiative</dt><dd>${out('init', true)}</dd></div>
    <div><dt>Speed</dt><dd><span data-o-speed></span></dd></div>
    <div><dt>Passive Perception</dt><dd>${out('passive.perception')}</dd></div>
    <div><dt>Spell save DC</dt><dd><span data-o-dc></span></dd></div>
  </dl>
  <ul class="cs-notes-list" data-dyn="notes"></ul>
</header>`;

  const drawClasses = () => {
    const rows = sh.classes
      .map(
        (c, i) => `<tr>
  <td>${c.slug ? link('class', c.slug, c.name) : inp(`classes.${i}.name`)}</td>
  <td class="s5-lvcell">${inp(`classes.${i}.levels`, 'num', 'class="cs-num"')}${c.slug ? `<button type="button" class="cmp-btn s5-lvb" data-lvl-up="${i}" title="Take the next ${esc(c.name)} level" aria-label="Level up ${esc(c.name)}">+1</button><button type="button" class="cmp-btn s5-lvb" data-lvl-down="${i}" title="Take back the highest ${esc(c.name)} level" aria-label="Remove a ${esc(c.name)} level">−1</button>` : ''}</td>
  <td><input data-f="classes.${i}.subclass" data-t="text" value="${esc(c.subclass)}" list="s5-sub-${i}" placeholder="Subclass" /><datalist id="s5-sub-${i}" data-subs="${esc(c.slug)}"></datalist></td>
  <td>${sel(`classes.${i}.hitDie`, [6, 8, 10, 12].map((x) => [String(x), `d${x}`]))}</td>
  <td>${sel(`classes.${i}.caster`, [['none', 'No spells'], ['full', 'Full caster'], ['half', 'Half caster'], ['third', 'Third caster'], ['pact', 'Pact Magic']])}</td>
  <td>${sel(`classes.${i}.castAbility`, [['', '—'], ...ABOPT])}</td>
  <td>${del('classes', i)}</td>
</tr>`,
      )
      .join('');
    return sec(
      '01',
      'Classes',
      `<table class="cs-t s5-classes"><thead><tr><th>Class</th><th>Levels</th><th>Subclass</th><th>Hit die</th><th>Spellcasting</th><th>Ability</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="s5-empty">No class yet.</td></tr>'}</tbody></table>
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="class">${sh.classes.length ? '+ Multiclass' : '+ Class from the Codex'}</button><button type="button" class="cmp-btn" data-add="classes">+ Custom class</button><button type="button" class="cmp-btn" data-act="features">Add missing class &amp; species features</button></div>
<p class="cs-hint">+1 takes the next level: its features, hit points, subclass, Ability Score Improvement or feat, and (at 1st level) saves, proficiencies and skills. −1 takes the highest level back exactly. Multiclass spell slots follow the ${sh.ruleset} rules.</p>
<div data-dyn="res"></div>`,
    );
  };

  const drawAbilities = () => {
    const g = granted(sh);
    const fromAb = (a: Ab) => sh.grants.filter((x) => x.ab?.[a]).map((x) => `${x.label} ${signed(x.ab![a]!)}`).join(', ');
    const abil = ABILITIES.map(
      (a) => `<tr><th class="cs-lab" title="${AB_NAME[a]}">${a.toUpperCase()}</th>
  <td>${inp(`abilities.${a}.base`, 'num', 'class="cs-num"')}</td><td>${inp(`abilities.${a}.bonus`, 'num', 'class="cs-num"')}</td>
  <td class="s5-o" title="${esc(fromAb(a))}">${g.ab[a] ? signed(g.ab[a]) : '—'}</td>
  <td class="s5-o s5-big">${out(`scores.${a}`)}</td><td class="s5-o s5-big">${out(`mods.${a}`, true)}</td>
  <td class="s5-c">${g.saves[a] ? `<input type="checkbox" checked disabled title="From ${esc(g.saves[a])}" aria-label="${AB_NAME[a]} save proficiency, from ${esc(g.saves[a])}" />` : chk(`saves.${a}`, `aria-label="${AB_NAME[a]} save proficiency"`)}</td><td class="s5-o">${out(`saves.${a}`, true)}</td></tr>`,
    ).join('');
    const skills = SKILLS.map(
      ([k, name, a]) => `<tr><td class="s5-c">${sel(`skills.${k}`, [['0', '—'], ['1', 'Prof'], ['2', 'Expert']])}</td><td class="s5-sk">${esc(name)} <small>${a.toUpperCase()}</small>${g.skills[k] ? ` <small class="s5-from" title="From ${esc(g.skills[k].from)}">${g.skills[k].expert ? 'expert' : 'prof'} · ${esc(g.skills[k].from)}</small>` : ''}</td>
  <td>${inp(`skillMisc.${k}`, 'num', 'class="cs-num" aria-label="Misc"')}</td><td class="s5-o">${out(`skills.${k}`, true)}</td></tr>`,
    ).join('');
    return sec(
      '02',
      'Abilities & skills',
      `<div class="s5-two">
<div><table class="cs-t s5-abil"><thead><tr><th></th><th>Base</th><th>Bonus</th><th title="From species, background, Ability Score Improvements and feats">Choices</th><th>Score</th><th>Mod</th><th>Save prof</th><th>Save</th></tr></thead><tbody>${abil}</tbody></table>
<div class="cs-row s5-mini">${lab('Save misc', inp('saveMisc', 'num'))}<label class="cs-check">${chk('joat')}<span>Jack of All Trades (half proficiency on other checks)</span></label></div>
<p class="cs-hint" data-dyn="abhint"></p>
<dl class="s5-pass"><div><dt>Passive Perception</dt><dd>${out('passive.perception')}</dd></div><div><dt>Passive Investigation</dt><dd>${out('passive.investigation')}</dd></div><div><dt>Passive Insight</dt><dd>${out('passive.insight')}</dd></div></dl></div>
<div><table class="cs-t s5-skills"><thead><tr><th>Prof</th><th>Skill</th><th>Misc</th><th>Total</th></tr></thead><tbody>${skills}</tbody></table></div>
</div>`,
    );
  };

  const drawCombat = () => {
    const c = 'combat';
    return sec(
      '03',
      'Combat',
      `<div class="s5-combat">
<div class="cs-row">
  ${lab('Armor class', `<output class="s5-bigout" data-o="ac.total"></output>`)}
  ${lab('From', `<output data-o="ac.from"></output>`, 'cs-grow')}
  ${lab('AC misc', inp(`${c}.acMisc`, 'num'))}
  ${lab('AC set by hand', inp(`${c}.acOverride`, 'onum', 'placeholder="auto"'))}
  ${lab('Initiative', `<output class="s5-bigout" data-o="init" data-sg></output>`)}
  ${lab('Init misc', inp(`${c}.initMisc`, 'num'))}
  ${lab('Speed (ft)', inp(`${c}.speed`, 'num'))}
</div>
<div class="cs-row s5-hp">
  ${lab('Current HP', inp(`${c}.hp`, 'num', 'class="cs-big"'))}
  ${lab('Max HP', `<output class="s5-bigout" data-o="hpMax"></output>`)}
  ${lab('Temp HP', inp(`${c}.tempHp`, 'num'))}
  ${lab('Max set by hand', inp(`${c}.hpMaxOverride`, 'onum', 'placeholder="auto"'))}
  ${lab('HP per level bonus', inp(`${c}.hpPerLevel`, 'num'))}
  <span class="s5-hpq"><input data-hpq inputmode="numeric" placeholder="Amount" aria-label="Damage or healing" /><button type="button" class="cmp-btn" data-hpq-act="dmg">Damage</button><button type="button" class="cmp-btn" data-hpq-act="heal">Heal</button></span>
</div>
<div class="cs-row">
  <div class="s5-hd" data-dyn="hitdice"></div>
  ${lab('Death saves ✓', sel(`${c}.deathOk`, [0, 1, 2, 3].map((x) => [String(x), String(x)])))}
  ${lab('Death saves ✗', sel(`${c}.deathFail`, [0, 1, 2, 3].map((x) => [String(x), String(x)])))}
  ${lab('Exhaustion', sel(`${c}.exhaustion`, [0, 1, 2, 3, 4, 5, 6].map((x) => [String(x), String(x)])))}
  <label class="cs-check">${chk(`${c}.inspiration`)}<span>${sh.ruleset === '2024' ? 'Heroic Inspiration' : 'Inspiration'}</span></label>
  <button type="button" class="cmp-btn" data-act="short-rest">Short rest</button>
  <button type="button" class="cmp-btn" data-act="long-rest">Long rest</button>
</div></div>`,
    );
  };

  const drawAttacks = () => {
    const rows = sh.attacks
      .map(
        (a, i) => `<tr>
  <td>${inp(`attacks.${i}.name`)}</td>
  <td>${sel(`attacks.${i}.ability`, [['str', 'STR'], ['dex', 'DEX'], ['finesse', 'Finesse'], ['spell', 'Spell'], ['con', 'CON'], ['int', 'INT'], ['wis', 'WIS'], ['cha', 'CHA']])}</td>
  <td class="s5-c">${chk(`attacks.${i}.prof`, 'aria-label="Proficient"')}</td>
  <td>${inp(`attacks.${i}.magic`, 'num', 'class="cs-num" aria-label="Magic bonus"')}</td>
  <td class="s5-o s5-big">${out(`attacks.${i}.toHit`, true)}</td>
  <td>${inp(`attacks.${i}.damage`, 'text', 'placeholder="1d8"')}</td>
  <td>${inp(`attacks.${i}.type`, 'text', 'placeholder="slashing"')}</td>
  <td class="s5-c">${chk(`attacks.${i}.addMod`, 'aria-label="Add ability modifier to damage"')}</td>
  <td class="s5-o">${out(`attacks.${i}.dmg`)}</td>
  <td>${inp(`attacks.${i}.notes`)}</td>
  <td>${del('attacks', i)}</td>
</tr>`,
      )
      .join('');
    return sec(
      '05',
      'Attacks',
      `<div class="s5-scroll"><table class="cs-t s5-attacks"><thead><tr><th>Name</th><th>Ability</th><th>Prof</th><th>Magic</th><th>To hit</th><th>Damage</th><th>Type</th><th>+Mod</th><th>Total</th><th>Notes</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="11" class="s5-empty">No attacks yet. Weapons added from the Codex add their attack here.</td></tr>'}</tbody></table></div>
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="weapon">+ Weapon from the Codex</button><button type="button" class="cmp-btn" data-add="attacks">+ Attack</button></div>`,
    );
  };

  const drawSpells = () => {
    const byLevel = new Map<number, number[]>();
    sh.spells.forEach((s, i) => byLevel.set(s.level, [...(byLevel.get(s.level) ?? []), i]));
    const lists = [...byLevel.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(
        ([l, idx]) => `<h3 class="s5-lv">${ord(l)}${l ? ' level' : 's'}</h3><table class="cs-t s5-spells"><tbody>${idx
          .map(
            (i) => `<tr><td class="s5-c">${sh.spells[i].level ? chk(`spells.${i}.prepared`, 'aria-label="Prepared"') : ''}</td>
  <td class="s5-sn">${sh.spells[i].slug ? link('spell', sh.spells[i].slug, sh.spells[i].name) : inp(`spells.${i}.name`)}</td>
  <td>${inp(`spells.${i}.cls`, 'text', 'placeholder="Class"')}</td><td>${inp(`spells.${i}.notes`, 'text', 'placeholder="Notes"')}</td><td>${del('spells', i)}</td></tr>`,
          )
          .join('')}</tbody></table>`,
      )
      .join('');
    return sec(
      '06',
      'Spellcasting',
      `<div data-dyn="casting"></div><div data-dyn="slots"></div><div data-dyn="limits"></div>
${lists || '<p class="s5-empty">No spells yet.</p>'}
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="spell">+ Spell from the Codex</button><button type="button" class="cmp-btn" data-add="spells">+ Custom spell</button></div>
<p class="cs-hint">The tick marks a prepared spell.</p>`,
    );
  };

  const drawFeatures = () => {
    const rows = sh.features
      .map(
        (f, i) => `<div class="s5-feat">
  <div class="s5-feat-h">${inp(`features.${i}.name`, 'text', 'class="s5-fname" aria-label="Feature"')}${inp(`features.${i}.source`, 'text', 'placeholder="Source" aria-label="Source"')}${inp(`features.${i}.uses`, 'text', 'placeholder="Uses" aria-label="Uses"')}${del('features', i)}</div>
  ${area(`features.${i}.text`, 2)}
</div>`,
      )
      .join('');
    return sec(
      '07',
      'Features & traits',
      `${rows || '<p class="s5-empty">No features yet. “Add class &amp; species features” fills them in from the Codex.</p>'}
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="feat">+ Feat from the Codex</button><button type="button" class="cmp-btn" data-add="features">+ Feature</button></div>
${drawChoices()}
<div class="s5-profs">${lab('Armor', area('profs.armor', 2))}${lab('Weapons', area('profs.weapons', 2))}${lab('Tools', area('profs.tools', 2))}${lab('Languages', area('profs.languages', 2))}</div>
${drawGrantedProfs()}`,
    );
  };

  const grantLine = (x: Grant) =>
    [
      ...ABILITIES.filter((a) => x.ab?.[a]).map((a) => `${a.toUpperCase()} ${signed(x.ab![a]!)}`),
      x.saves?.length ? `saves ${x.saves.map((a) => a.toUpperCase()).join(', ')}` : '',
      x.skills?.length ? `skills ${x.skills.map((k) => SKILLS.find((s) => s[0] === k)?.[1] ?? k).join(', ')}` : '',
      x.expertise?.length ? `expertise ${x.expertise.map((k) => SKILLS.find((s) => s[0] === k)?.[1] ?? k).join(', ')}` : '',
      [...(x.armor ?? []), ...(x.weapons ?? []), ...(x.tools ?? []), ...(x.languages ?? [])].join(', '),
    ].filter(Boolean).join(' · ');
  // What each choice gave (a level's are taken back with −1; the others can be removed here).
  const drawChoices = () => {
    if (!sh.grants.length) return '';
    const rows = sh.grants
      .map((x) => ({ x, line: grantLine(x) }))
      .filter((r) => r.line || !r.x.src.startsWith('class:'))
      .map(
        ({ x, line }) => `<li><b>${esc(x.label)}</b>${line ? ` <span>${esc(line)}</span>` : ''}${x.src.startsWith('class:') ? '' : `<button type="button" class="cmp-btn s5-x" data-ungrant="${esc(x.src)}" aria-label="Remove ${esc(x.label)}">×</button>`}</li>`,
      )
      .join('');
    return `<h3 class="s5-lv">What your choices give</h3><ul class="s5-grants">${rows}</ul>`;
  };
  const drawGrantedProfs = () => {
    const g = granted(sh).profs;
    const parts = (
      [['Armor', g.armor], ['Weapons', g.weapons], ['Tools', g.tools], ['Languages', g.languages]] as [string, string[]][]
    ).filter(([, v]) => v.length);
    return parts.length ? `<p class="cs-hint">Also from your choices: ${parts.map(([k, v]) => `${k}: ${esc(v.join(', '))}`).join('. ')}.</p>` : '';
  };

  const drawGear = () => {
    const rows = sh.inventory
      .map(
        (it, i) => `<tr>
  <td class="s5-c">${chk(`inventory.${i}.equipped`, 'aria-label="Equipped"')}</td>
  <td>${it.slug ? `<span class="s5-iname">${link(it.kind === 'magic' ? 'magic' : 'equipment', it.slug, it.name)}</span>` : inp(`inventory.${i}.name`)}</td>
  <td>${sel(`inventory.${i}.kind`, [['gear', 'Gear'], ['weapon', 'Weapon'], ['armor', 'Armor'], ['shield', 'Shield'], ['magic', 'Magic item']])}</td>
  <td>${inp(`inventory.${i}.qty`, 'num', 'class="cs-num" aria-label="Quantity"')}</td>
  <td>${inp(`inventory.${i}.weight`, 'num', 'class="cs-num" aria-label="Weight each"')}</td>
  <td>${inp(`inventory.${i}.ac`, 'text', 'placeholder="AC" aria-label="Armor class"')}</td>
  <td>${inp(`inventory.${i}.acBonus`, 'num', 'class="cs-num" aria-label="AC bonus"')}</td>
  <td class="s5-c">${chk(`inventory.${i}.attuned`, 'aria-label="Attuned"')}</td>
  <td>${inp(`inventory.${i}.notes`)}</td>
  <td>${del('inventory', i)}</td>
</tr>`,
      )
      .join('');
    return sec(
      '08',
      'Equipment',
      `<div class="s5-scroll"><table class="cs-t s5-inv"><thead><tr><th>Worn</th><th>Item</th><th>Kind</th><th>Qty</th><th>Lb each</th><th>AC</th><th>AC bonus</th><th>Attuned</th><th>Notes</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="10" class="s5-empty">Nothing carried yet.</td></tr>'}</tbody></table></div>
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="equipment">+ Equipment</button><button type="button" class="cmp-btn" data-pick="magic">+ Magic item</button><button type="button" class="cmp-btn" data-add="inventory">+ Item</button></div>
<div class="cs-row s5-money">${(['cp', 'sp', 'ep', 'gp', 'pp'] as const).map((k) => lab(k.toUpperCase(), inp(`money.${k}`, 'num'))).join('')}
  ${lab('Carried (lb)', `<output data-o="carry.weight"></output>`)}${lab('Capacity (lb)', `<output data-o="carry.capacity"></output>`)}${lab('Attuned', `<output data-o-att></output>`)}</div>
<p class="cs-hint">Worn armour, a shield and worn items with an AC bonus count toward armour class.</p>`,
    );
  };

  // Effect targets, for the modifier pickers.
  const FX_TARGETS: [string, string][] = [
    ...ABILITIES.map((a): [string, string] => [a, `${AB_NAME[a]} score`]),
    ...ABILITIES.map((a): [string, string] => [`check:${a}`, `${AB_NAME[a]} checks`]),
    ...ABILITIES.map((a): [string, string] => [`save:${a}`, `${AB_NAME[a]} saves`]),
    ['save:all', 'All saves'], ['skill:all', 'All skills'],
    ...SKILLS.map(([k, n]): [string, string] => [`skill:${k}`, n]),
    ['ac', 'Armor class'], ['init', 'Initiative'], ['speed', 'Speed'], ['hpmax', 'Max HP'],
    ['attack', 'Attack rolls'], ['damage', 'Weapon damage'], ['spelldc', 'Spell save DC'], ['spellatk', 'Spell attack'],
  ];
  const FX_KINDS: [string, string][] = [['bonus', 'Bonus'], ['set', 'Set score to'], ['adv', 'Advantage'], ['dis', 'Disadvantage']];

  // Blood Hunter mutagens (Order of the Mutant) as effect presets, scaled by Blood Hunter level.
  const bhLevel = () => sh.classes.filter((c) => base(c.slug) === 'blood-hunter').reduce((t, c) => t + c.levels, 0);
  const MUTAGENS: Record<string, (L: number) => { mods: [string, EffMod['kind'], number?][]; note?: string }> = {
    Aether: () => ({ mods: [['check:str', 'dis'], ['check:dex', 'dis']], note: 'Flying speed 20 ft for 1 hour.' }),
    Alluring: () => ({ mods: [['check:cha', 'adv'], ['init', 'dis']] }),
    Celerity: (L) => ({ mods: [['dex', 'bonus', L >= 18 ? 5 : L >= 11 ? 4 : 3], ['save:wis', 'dis']], note: 'Dexterity maximum rises by the same amount.' }),
    Conversant: () => ({ mods: [['check:int', 'adv'], ['check:wis', 'dis']] }),
    Cruelty: () => ({ mods: [['save:int', 'dis'], ['save:wis', 'dis'], ['save:cha', 'dis']], note: 'Attack action: one extra weapon attack as a bonus action.' }),
    Deftness: () => ({ mods: [['check:dex', 'adv'], ['check:wis', 'dis']] }),
    Embers: () => ({ mods: [], note: 'Resistance to fire, vulnerability to cold.' }),
    Gelid: () => ({ mods: [], note: 'Resistance to cold, vulnerability to fire.' }),
    Impermeable: () => ({ mods: [], note: 'Resistance to piercing, vulnerability to slashing.' }),
    Mobility: (L) => ({ mods: [['check:str', 'dis']], note: `Immune to grappled and restrained${L >= 11 ? ' and paralyzed' : ''}.` }),
    Nighteye: () => ({ mods: [], note: 'Darkvision +60 ft. Disadvantage on attacks and sight-based Perception in sunlight.' }),
    Percipient: () => ({ mods: [['check:wis', 'adv'], ['check:cha', 'dis']] }),
    Potency: (L) => ({ mods: [['str', 'bonus', L >= 18 ? 5 : L >= 11 ? 4 : 3], ['save:dex', 'dis']], note: 'Strength maximum rises by the same amount.' }),
    Precision: () => ({ mods: [['save:str', 'dis']], note: 'Weapon attacks crit on 19–20.' }),
    Rapidity: (L) => ({ mods: [['speed', 'bonus', L >= 15 ? 15 : 10], ['check:int', 'dis']] }),
    Reconstruction: () => ({ mods: [['speed', 'bonus', -10]], note: 'For 1 hour: below half HP (and above 0), regain HP equal to proficiency bonus at the start of each turn.' }),
    Sagacity: (L) => ({ mods: [['int', 'bonus', L >= 18 ? 5 : L >= 11 ? 4 : 3], ['save:cha', 'dis']], note: 'Intelligence maximum rises by the same amount.' }),
    Shielded: () => ({ mods: [], note: 'Resistance to slashing, vulnerability to bludgeoning.' }),
    Unbreakable: () => ({ mods: [], note: 'Resistance to bludgeoning, vulnerability to piercing.' }),
    Vermillion: () => ({ mods: [], note: 'One extra Blood Maledict use. Disadvantage on death saving throws.' }),
  };

  const drawEffects = () => {
    const rows = sh.effects
      .map((e, i) => {
        const mods = e.mods
          .map((m, j) => `<div class="s5-fxmod">${sel(`effects.${i}.mods.${j}.target`, FX_TARGETS)}${sel(`effects.${i}.mods.${j}.kind`, FX_KINDS)}${m.kind === 'bonus' || m.kind === 'set' ? inp(`effects.${i}.mods.${j}.value`, 'num', 'class="cs-num" aria-label="Value"') : ''}<button type="button" class="cmp-btn s5-x" data-delmod="${i}.${j}" aria-label="Remove modifier">×</button></div>`)
          .join('');
        return `<div class="s5-fx${e.on ? '' : ' is-off'}">
  <div class="s5-fx-h"><label class="cs-check">${chk(`effects.${i}.on`, 'aria-label="Active"')}<span>On</span></label>${inp(`effects.${i}.name`, 'text', 'class="s5-fname" placeholder="Effect name" aria-label="Effect"')}${del('effects', i)}</div>
  ${mods}<div class="s5-fx-f"><button type="button" class="cmp-btn" data-addmod="${i}">+ Modifier</button>${inp(`effects.${i}.note`, 'text', 'placeholder="Note (what the sheet can’t count)" aria-label="Note" class="cs-grow"')}</div>
</div>`;
      })
      .join('');
    const mut = bhLevel() > 0 || sh.effects.some((e) => /^Mutagen: /.test(e.name))
      ? `<select data-mutagen aria-label="Add a mutagen"><option value="">+ Mutagen…</option>${Object.keys(MUTAGENS).map((k) => `<option>${k}</option>`).join('')}</select>`
      : '';
    return sec(
      '04',
      'Effects',
      `${rows || '<p class="s5-empty">No effects. Add one for a spell, item, mutagen or condition.</p>'}
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-add="effects">+ Effect</button>${mut}</div>
<p class="cs-hint">Switched-on effects change the numbers they target. A changed number is outlined; ▲ marks advantage, ▼ disadvantage. Hover it for the effects behind it.</p>`,
    );
  };

  const drawStory = () =>
    sec(
      '09',
      'Story & notes',
      `<div class="s5-story">${lab('Personality traits', area('story.personality'))}${lab('Ideals', area('story.ideals'))}${lab('Bonds', area('story.bonds'))}${lab('Flaws', area('story.flaws'))}${lab('Appearance', area('header.appearance'))}</div>
${lab('Backstory', area('story.backstory', 6))}${lab('Notes', area('story.notes', 6))}`,
    );

  // ------------------------------------------------------------------------------------------ totals
  function recalc() {
    d = derive(sh);
    form.querySelectorAll<HTMLOutputElement>('[data-o]').forEach((o) => {
      const v = getAt(d, o.dataset.o!);
      o.textContent = v == null ? '' : o.hasAttribute('data-sg') && typeof v === 'number' ? signed(v) : String(v);
    });
    const q = (s: string) => form.querySelector<HTMLElement>(s);
    q('[data-o-name]')!.textContent = sh.header.name || 'Unnamed character';
    q('[data-o-line]')!.textContent = [
      sh.species.name, sh.classes.filter((c) => c.levels > 0).map((c) => `${c.name || 'Class'}${c.subclass ? ` (${c.subclass})` : ''} ${c.levels}`).join(' / '),
      sh.background.name, `${sh.ruleset} rules`,
    ].filter(Boolean).join(' · ');
    q('[data-o-hp]')!.textContent = `${sh.combat.hp}/${d.hpMax}${sh.combat.tempHp ? ` +${sh.combat.tempHp}` : ''}`;
    q('[data-o-speed]')!.textContent = `${d.speed} ft`;
    markFx(q('[data-o-speed]')!, 'speed');
    form.querySelectorAll<HTMLElement>('[data-o]').forEach((o) => markFx(o, o.dataset.o!));
    q('[data-o-dc]')!.textContent = d.casting.length ? [...new Set(d.casting.map((c) => c.dc))].join(' / ') : '—';
    q('[data-o-att]')!.textContent = `${sh.inventory.filter((i) => i.attuned).length}/3`;
    form.querySelector<HTMLInputElement>('[data-f="combat.hp"]')?.classList.toggle('is-bad', sh.combat.hp > d.hpMax + 0 && sh.combat.hpMaxOverride === null && d.hpMax > 0);

    dyn('notes', d.notes, () => d.notes.map((n) => `<li class="is-warn">${esc(n)}</li>`).join(''));
    dyn('hitdice', [d.hitDice], () =>
      d.hitDice.length
        ? `<span class="s5-hd-h">Hit dice</span>${d.hitDice
            .map((h) => `<label class="cs-hf">${inp(`combat.hitDiceSpent.d${h.die}`, 'num', `placeholder="0" aria-label="d${h.die} spent"`)}<span>d${h.die} spent of ${h.total}</span></label>`)
            .join('')}`
        : '',
    );
    dyn('casting', [d.casting, d.pact, d.casterLevel, d.multiclassSlots], () =>
      d.casting.length
        ? `<table class="cs-t s5-cast"><thead><tr><th>Class</th><th>Ability</th><th>Save DC</th><th>Attack</th></tr></thead><tbody>${d.casting
            .map((c) => `<tr><td>${esc(c.cls)}</td><td>${c.ability.toUpperCase()}</td><td class="s5-o s5-big">${c.dc}</td><td class="s5-o s5-big">${signed(c.attack)}</td></tr>`)
            .join('')}</tbody></table>${d.multiclassSlots ? `<p class="cs-hint">Multiclass spellcaster level ${d.casterLevel}.</p>` : ''}`
        : '<p class="s5-empty">No spellcasting class. Set a class’s Spellcasting column, or choose an Eldritch Knight or Arcane Trickster subclass.</p>',
    );
    dyn('slots', [d.slots, d.pact], () => {
      const cells = d.slots
        .map((n, i) => (n ? `<label class="cs-hf s5-slot">${inp(`slotsUsed.${i}`, 'num', `aria-label="${ord(i + 1)} level slots used"`)}<span>${ord(i + 1)}: used of ${n}</span></label>` : ''))
        .join('');
      const pact = d.pact ? `<label class="cs-hf s5-slot">${inp('pactUsed', 'num', 'aria-label="Pact slots used"')}<span>Pact (${ord(d.pact.level)}): used of ${d.pact.slots}</span></label>` : '';
      return cells || pact ? `<div class="s5-slots"><span class="s5-hd-h">Spell slots</span>${cells}${pact}</div>` : '';
    });
    dyn('abhint', [sh.species.slug, sh.background.slug, !!rulesCache, sh.grants.map((x) => x.src)], () => abilityHint());
    if (rulesCache) {
      const R = rulesCache;
      const lim = spellLimits(sh, R.classes);
      dyn('limits', [lim], () =>
        lim.length
          ? `<table class="cs-t s5-lim"><thead><tr><th>Class</th><th>Cantrips</th><th>Spells</th></tr></thead><tbody>${lim
              .map((l) => {
                const cell = (have: number, max: number | null) => (max == null ? `${have}` : `<span class="${have > max ? 's5-over' : have === max ? 's5-full' : ''}">${have} / ${max}</span>`);
                const what = l.mode === 'spellbook' ? 'prepared from the spellbook' : l.mode === 'prepared' ? 'prepared' : 'known';
                return `<tr><td>${esc(l.cls)}</td><td>${cell(l.haveCantrips, l.cantrips)}</td><td>${cell(l.haveLeveled, l.leveled)} <small>${what}</small></td></tr>`;
              })
              .join('')}</tbody></table>`
          : '',
      );
      const res = resources(sh, R.classes);
      dyn('res', [res.map((r) => [r.key, r.value, r.max])], () =>
        res.length
          ? `<div class="s5-res"><span class="s5-hd-h">Class resources</span>${res
              .map((r) =>
                r.max
                  ? `<label class="cs-hf s5-slot">${inp(`resUsed.${r.key}`, 'num', `placeholder="0" aria-label="${esc(r.label)} used"`)}<span>${esc(r.label)}: used of ${r.max}${r.rest ? ` · ${r.rest} rest` : ''}</span></label>`
                  : `<span class="cs-hf s5-resv"><b>${esc(r.value)}</b><span>${esc(r.label)}</span></span>`,
              )
              .join('')}</div>`
          : '',
      );
    }
  }

  // A block redrawn only when what it shows changes (so typing into it keeps focus).
  /** Outline a number that effects change, mark advantage/disadvantage, and name the effects in its tooltip. */
  function markFx(el: HTMLElement, path: string) {
    const keys = fxKeys(path);
    const f = keys.length ? fxFor(d.fx, keys) : null;
    const on = !!f && f.from.length > 0;
    el.classList.toggle('s5-fxd', on);
    el.classList.toggle('s5-fx-up', on && (f!.bonus > 0 || f!.set > 0));
    el.classList.toggle('s5-fx-down', on && f!.bonus < 0);
    const ad = on ? (f!.adv && !f!.dis ? '▲' : f!.dis && !f!.adv ? '▼' : f!.adv && f!.dis ? '▲▼' : '') : '';
    if (ad) el.dataset.adv = ad;
    else delete el.dataset.adv;
    if (on) {
      const bits = [f!.bonus ? signed(f!.bonus) : '', f!.set ? `at least ${f!.set}` : '', f!.adv ? 'advantage' : '', f!.dis ? 'disadvantage' : ''].filter(Boolean);
      el.title = `${bits.join(', ')}: ${f!.from.join(', ')}${f!.adv && f!.dis ? ' (they cancel)' : ''}`;
    } else el.removeAttribute('title');
  }

  function dyn(name: string, sig: unknown, html: () => string) {
    const el = form.querySelector<HTMLElement>(`[data-dyn="${name}"]`);
    if (!el) return;
    const s = JSON.stringify(sig);
    if (dynSig.get(name) === s) return;
    dynSig.set(name, s);
    el.innerHTML = html();
  }

  let rulesCache: Rules | null = null;
  function abilityHint() {
    if (!rulesCache) return '';
    const sp = rulesCache.species.find((x) => x.slug === sh.species.slug);
    const parent = sp?.parent ? rulesCache.species.find((x) => x.slug === sp.parent) : null;
    const bon = [...(parent?.bonuses ?? []), ...(sp?.bonuses ?? [])];
    const bg = rulesCache.backgrounds.find((x) => x.slug === sh.background.slug);
    const parts = [];
    const has = (src: string) => sh.grants.some((x) => x.src === src && x.ab && Object.keys(x.ab).length);
    if (bon.length && !has('species')) parts.push(`${esc(sh.species.name)}: ${esc(bon.join(', '))}`);
    if (bg?.ability_options && !has('background')) parts.push(`${esc(bg.name)}: +2 and +1, or +1 to all three, among ${esc(bg.ability_options.toUpperCase().replace(/,/g, ', '))}`);
    return parts.length ? `Ability bonuses not applied yet (choose the species or background again to apply them, or enter them in Bonus). ${parts.join('. ')}.` : '';
  }

  // ------------------------------------------------------------------------------------------ saving
  function changed(redraw = false) {
    if (readonly) return;
    dirty = true;
    root.classList.add('is-dirty');
    status('Not saved yet');
    if (redraw) draw();
    else recalc();
    clearTimeout(timer);
    timer = window.setTimeout(save, 1200);
  }

  async function save(keepalive = false, force = false) {
    if (!dirty || readonly || (conflict && !force)) return;
    if (saving) {
      clearTimeout(timer);
      timer = window.setTimeout(save, 600);
      return;
    }
    saving = true;
    dirty = false;
    status('Saving…');
    try {
      const r = await api.save(id, sh, rev, getPin(id), force, keepalive);
      rev = r.rev;
      conflict = false;
      banner.hidden = true;
      if (!dirty) {
        root.classList.remove('is-dirty');
        status(`Saved ${when(r.updated)}`);
      }
    } catch (e: any) {
      dirty = true;
      if (e instanceof ApiError && e.status === 409) {
        conflict = true;
        status('Not saved: changed elsewhere', true);
        banner.hidden = false;
        banner.innerHTML = `<b>This sheet was changed somewhere else</b> (${esc(when(e.body?.updated ?? ''))}). Nothing has been overwritten.
<span class="s5-ban-acts"><button type="button" class="cmp-btn" data-act="export">Download my version</button><button type="button" class="cmp-btn" data-act="take-theirs">Load the other version</button><button type="button" class="cmp-btn cs-primary" data-act="keep-mine">Keep my version</button></span>
<small>Keeping yours saves it as the newest version; the other one stays in History.</small>`;
      } else if (e instanceof ApiError && e.status === 403) {
        readonly = true;
        setPin(id, '');
        applyLock();
        status('Not saved: wrong PIN. Unlock to edit.', true);
      } else {
        status(`Not saved: ${e.message}. Retrying…`, true);
        clearTimeout(timer);
        timer = window.setTimeout(save, 5000);
      }
    } finally {
      saving = false;
    }
  }

  function applyLock() {
    readonly = locked && !getPin(id);
    form.disabled = readonly;
    root.classList.toggle('is-readonly', readonly);
    root.querySelector<HTMLElement>('[data-act="unlock"]')!.hidden = !readonly;
    root.querySelector<HTMLElement>('[data-act="pin"]')!.textContent = locked ? 'PIN ✓' : 'PIN';
  }

  function loaded(r: Loaded) {
    sh = normalize(r.data);
    rev = r.rev;
    locked = r.locked;
    applyLock();
    draw();
    status(`Saved ${when(r.updated)}`);
    if (!rulesCache)
      rules()
        .then((R) => {
          rulesCache = R;
          recalc();
        })
        .catch(() => {});
    document.title = `${sh.header.name || 'Character'} · Character sheet`;
  }

  // ------------------------------------------------------------------------------------------ input
  form.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    const path = el.dataset.f;
    if (!path || el.type === 'checkbox' || el.tagName === 'SELECT') return;
    setField(el, path);
    changed();
  });
  form.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.matches('[data-mutagen]')) {
      const name = (el as unknown as HTMLSelectElement).value;
      const m = MUTAGENS[name]?.(bhLevel());
      if (!m) return;
      const eff: Effect = { name: `Mutagen: ${name}`, on: true, note: m.note ?? '', mods: m.mods.map(([target, kind, value]) => ({ target, kind, value: value ?? 0 })) };
      sh.effects.push(eff);
      return changed(true);
    }
    const path = el.dataset.f;
    if (!path || (el.type !== 'checkbox' && el.tagName !== 'SELECT')) return;
    setField(el, path);
    // The rules set and the classes table change what other sections show.
    changed(path === 'ruleset' || /^classes\./.test(path) || /^effects\.\d+\.(on|mods)/.test(path));
  });
  function setField(el: HTMLInputElement, path: string) {
    // At full hit points, a hand edit that raises the maximum (levels, hit die, Con) keeps them full.
    const full = /^(classes\.\d+\.(levels|hitDie)|abilities\.con\.|combat\.hpPerLevel)/.test(path) && sh.combat.hp === d.hpMax && sh.combat.hpMaxOverride === null;
    setField0(el, path);
    if (full) sh.combat.hp = derive(sh).hpMax;
  }
  function setField0(el: HTMLInputElement, path: string) {
    const t = el.dataset.t;
    if (t === 'bool') setAt(sh, path, el.checked);
    else if (t === 'num') setAt(sh, path, Number(el.value) || 0);
    else if (t === 'onum') setAt(sh, path, el.value.trim() === '' || !Number.isFinite(Number(el.value)) ? null : Number(el.value));
    else setAt(sh, path, el.value);
  }

  root.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    const delBtn = t.closest<HTMLElement>('[data-del]');
    if (delBtn) {
      const list = delBtn.dataset.del as 'classes' | 'attacks' | 'spells' | 'features' | 'inventory' | 'effects';
      (sh[list] as unknown[]).splice(Number(delBtn.dataset.i), 1);
      return changed(true);
    }
    const add = t.closest<HTMLElement>('[data-add]')?.dataset.add;
    if (add) {
      const blank: Record<string, any> = {
        classes: { name: '', levels: 1 },
        attacks: { name: '' },
        spells: { name: '', level: 0 },
        features: { name: '' },
        inventory: { name: '' },
        effects: { name: '', mods: [{ target: 'ac', kind: 'bonus', value: 1 }] },
      };
      const n = normalize({ [add]: [blank[add]] }) as any;
      const wasFull = add === 'classes' && sh.combat.hp === d.hpMax && sh.combat.hpMaxOverride === null;
      (sh as any)[add].push(n[add][0]);
      if (wasFull) sh.combat.hp = derive(sh).hpMax;
      return changed(true);
    }
    const am = t.closest<HTMLElement>('[data-addmod]')?.dataset.addmod;
    if (am != null) {
      sh.effects[Number(am)]?.mods.push({ target: 'ac', kind: 'bonus', value: 1 });
      return changed(true);
    }
    const dm = t.closest<HTMLElement>('[data-delmod]')?.dataset.delmod;
    if (dm != null) {
      const [i, j] = dm.split('.').map(Number);
      sh.effects[i]?.mods.splice(j, 1);
      return changed(true);
    }
    const up = t.closest<HTMLElement>('[data-lvl-up]')?.dataset.lvlUp;
    if (up != null) return levelUp(sh.classes[Number(up)]?.slug ?? '');
    const down = t.closest<HTMLElement>('[data-lvl-down]')?.dataset.lvlDown;
    if (down != null) return levelDown(Number(down));
    const ung = t.closest<HTMLElement>('[data-ungrant]')?.dataset.ungrant;
    if (ung) return ungrant(ung);
    const pick = t.closest<HTMLElement>('[data-pick]')?.dataset.pick;
    if (pick) return pickFromCodex(pick);
    const q = t.closest<HTMLElement>('[data-hpq-act]')?.dataset.hpqAct;
    if (q) {
      const box = form.querySelector<HTMLInputElement>('[data-hpq]')!;
      const amt = Math.max(0, Math.trunc(Number(box.value) || 0));
      if (!amt) return;
      const c = sh.combat;
      if (q === 'dmg') {
        const fromTemp = Math.min(c.tempHp, amt);
        c.tempHp -= fromTemp;
        c.hp = Math.max(0, c.hp - (amt - fromTemp));
      } else {
        c.hp = Math.min(d.hpMax, c.hp + amt);
        if (c.hp > 0) c.deathOk = c.deathFail = 0;
      }
      box.value = '';
      return changed(true);
    }
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'long-rest') {
      const c = sh.combat;
      c.hp = d.hpMax;
      c.tempHp = 0;
      c.deathOk = c.deathFail = 0;
      sh.slotsUsed = sh.slotsUsed.map(() => 0);
      sh.pactUsed = 0;
      // Hit dice: regain spent dice up to half the total (2014 and 2024 alike), largest first.
      let back = Math.max(1, Math.floor(d.level / 2));
      for (const h of d.hitDice) {
        const k = `d${h.die}`;
        const r = Math.min(back, c.hitDiceSpent[k] ?? 0);
        c.hitDiceSpent[k] = (c.hitDiceSpent[k] ?? 0) - r;
        back -= r;
      }
      if (c.exhaustion > 0) c.exhaustion -= 1;
      if (rulesCache) restResources(sh, resources(sh, rulesCache.classes), 'long');
      else sh.resUsed = {};
      return changed(true);
    }
    if (act === 'short-rest') {
      sh.pactUsed = 0;
      if (rulesCache) restResources(sh, resources(sh, rulesCache.classes), 'short');
      status('Short rest: Pact Magic slots and short-rest resources are back. Spend hit dice above.');
      return changed(true);
    }
    if (act === 'features') return addFeatures();
    if (act === 'export') return exportJson();
    if (act === 'history') return history();
    if (act === 'pin') return pinDialog();
    if (act === 'unlock') return unlock();
    if (act === 'delete') return remove();
    if (act === 'keep-mine') {
      dirty = true;
      return save(false, true);
    }
    if (act === 'take-theirs') {
      const ok = await ask(root, 'Load the other version?', '<p>Your unsaved changes on this page are dropped. Download your version first if you want to keep it.</p>', 'Load it');
      if (!ok) return;
      conflict = false;
      dirty = false;
      banner.hidden = true;
      root.classList.remove('is-dirty');
      loaded(await api.get(id));
    }
  });

  // ------------------------------------------------------------------------------------------ the Codex
  async function pickFromCodex(kind: string) {
    let R: Rules;
    try {
      R = rulesCache ??= await rules();
    } catch (e: any) {
      return status(e.message, true);
    }
    const sameRules = (x: any) => x.rs === sh.ruleset;
    let items: any[] = [];
    let sub = (x: any) => x.source ?? '';
    let title = '';
    const myClasses = new Set(sh.classes.map((c) => base(c.slug || c.name.toLowerCase())));
    if (kind === 'class') (items = R.classes), (title = 'Add a class'), (sub = (x) => `d${x.hit_die} · ${x.spellcasting === 'none' ? 'no spells' : `${x.spellcasting} caster`}`);
    if (kind === 'species') (items = R.species), (title = 'Choose a species'), (sub = (x) => [x.source, x.parent ? 'subrace' : ''].filter(Boolean).join(' · '));
    if (kind === 'background') (items = R.backgrounds), (title = 'Choose a background'), (sub = (x) => [x.skills, x.source].filter(Boolean).join(' · '));
    if (kind === 'feat') (items = R.feats), (title = 'Add a feat'), (sub = (x) => [x.category, x.prerequisite, x.source].filter(Boolean).join(' · '));
    if (kind === 'spell') {
      items = R.spells.filter((s) => !myClasses.size || s.classes.some((c: string) => myClasses.has(base(c))));
      title = myClasses.size ? 'Add a spell (your classes’ lists)' : 'Add a spell';
      const top = Math.max(d.pact?.level ?? 0, ...d.slots.map((n, i) => (n ? i + 1 : 0)));
      sub = (x) => `${ord(x.level)}${x.level ? ' level' : ''} ${x.school ?? ''} · ${x.source}${sh.classes.length && x.level > top ? ' · above your spell slots' : ''}`;
    }
    if (kind === 'weapon') (items = R.equipment.filter((e) => e.category === 'weapon')), (title = 'Add a weapon'), (sub = (x) => [x.damage, x.properties].filter(Boolean).join(' · '));
    if (kind === 'equipment') (items = R.equipment), (title = 'Add equipment'), (sub = (x) => [x.subcategory || x.category, x.armor_class && `AC ${x.armor_class}`, x.damage, x.cost].filter(Boolean).join(' · '));
    if (kind === 'magic') (items = R.magic), (title = 'Add a magic item'), (sub = (x) => [x.type, x.rarity, x.attunement && 'attunement'].filter(Boolean).join(' · '));

    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="cs-cx"><input type="search" placeholder="Search" aria-label="Search" data-q /><label class="cs-check s5-both"><input type="checkbox" data-both /><span>Both rule sets</span></label></div><ul class="cs-cx-list" data-res></ul>`;
    const q = wrap.querySelector<HTMLInputElement>('[data-q]')!;
    const both = wrap.querySelector<HTMLInputElement>('[data-both]')!;
    const res = wrap.querySelector<HTMLElement>('[data-res]')!;
    let chosen: any = null;
    const show = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const ql = q.value.trim().toLowerCase();
      const rank = (x: any) => { const nm = x.name.toLowerCase(); return nm === ql ? 0 : nm.startsWith(ql) ? 1 : 2; };
      const hits = items
        .filter((x) => (both.checked || sameRules(x)) && words.every((w) => x.name.toLowerCase().includes(w)))
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, 150);
      res.innerHTML = hits.length
        ? hits.map((x) => `<li><button type="button" data-slug="${esc(x.slug)}"><span>${esc(x.name)}${x.rs !== sh.ruleset ? ` <small>(${esc(x.rs)})</small>` : ''}</span><small>${esc(sub(x))}</small></button></li>`).join('')
        : '<li class="s5-empty">Nothing found.</li>';
    };
    q.addEventListener('input', show);
    both.addEventListener('change', show);
    res.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-slug]');
      if (!b) return;
      chosen = items.find((x) => x.slug === b.dataset.slug);
      root.querySelector<HTMLDialogElement>('[data-dlg]')!.close('ok');
    });
    show();
    const v = await ask(root, title, wrap, '');
    if (!v || !chosen) return;
    applyPick(kind, chosen, R);
  }

  function addFeature(name: string, source: string, text: string) {
    if (sh.features.some((f) => f.name.toLowerCase() === name.toLowerCase() && f.source === source)) return false;
    sh.features.push({ name, source, text, uses: '' });
    return true;
  }

  function applyPick(kind: string, x: any, R: Rules) {
    if (kind === 'class') return levelUp(x.slug);
    if (kind === 'species') return chooseSpecies(x, R);
    if (kind === 'background') return chooseBackground(x, R);
    if (kind === 'feat') return chooseFeat(x);
    if (kind === 'spell') {
      const cls = sh.classes.find((c) => x.classes.some((s: string) => base(s) === base(c.slug || c.name.toLowerCase())));
      sh.spells.push({ name: x.name, slug: x.slug, level: x.level ?? 0, cls: cls?.name ?? '', prepared: false, notes: '' });
    }
    if (kind === 'weapon' || kind === 'equipment') {
      const { item, attack } = itemFromCodex(x);
      sh.inventory.push(item);
      if (attack) sh.attacks.push(attack);
    }
    if (kind === 'magic') {
      sh.inventory.push({ name: x.name, slug: x.slug, kind: 'magic', qty: 1, weight: 0, equipped: false, ac: '', acBonus: 0, attuned: false, notes: [x.rarity, x.attunement && 'requires attunement'].filter(Boolean).join(', ') });
    }
    changed(true);
    status(`Added ${x.name}`);
  }

  // ------------------------------------------------------------------------------------------ building
  const getRules = async (): Promise<Rules | null> => {
    try {
      return (rulesCache ??= await rules());
    } catch (e: any) {
      status(e.message, true);
      return null;
    }
  };
  const abSel = (name: string, from: readonly Ab[], blank = '—') =>
    `<select data-${name}><option value="">${blank}</option>${from.map((a) => `<option value="${a}">${AB_NAME[a]}</option>`).join('')}</select>`;
  const pickAb = (wrap: HTMLElement, name: string) => (wrap.querySelector<HTMLSelectElement>(`[data-${name}]`)?.value ?? '') as Ab | '';
  const scoreNow = (a: Ab) => d.scores[a];
  /** Adds up chosen increases; null with a reason when one would pass the maximum. */
  const sumAb = (list: [Ab | '', number][], max: number): [Partial<Record<Ab, number>>, string | null] => {
    const out: Partial<Record<Ab, number>> = {};
    for (const [a, v] of list) if (a) out[a] = (out[a] ?? 0) + v;
    for (const [a, v] of Object.entries(out) as [Ab, number][]) if (scoreNow(a) + v > max) return [out, `${AB_NAME[a]} would go past ${max}.`];
    return [out, null];
  };
  const featOptions = (rs: string, filter: (f: any) => boolean) =>
    (rulesCache?.feats ?? [])
      .filter((f) => f.rs === rs && filter(f))
      .map((f) => {
        const pr = prereqProblems(sh, f.prerequisite, d.scores);
        return `<option value="${esc(f.slug)}">${esc(f.name)}${pr.length ? ' (prerequisite not met)' : ''}</option>`;
      })
      .join('');
  /** The ability choice a feat offers, drawn into `box`. */
  const featAbBox = (box: HTMLElement, f: any) => {
    const fa = f ? featAbility(f.ab || f.t || '') : null;
    const pr = f ? prereqProblems(sh, f.prerequisite, d.scores) : [];
    box.innerHTML = [
      pr.length ? `<p class="cs-dlg-err">${esc(pr.join('. '))}.</p>` : '',
      fa && fa.asi ? `<p>Increase: ${abSel('fa1', ABILITIES)} +1 and ${abSel('fa2', ABILITIES)} +1 (the same twice is +2).</p>` : '',
      fa && !fa.asi ? `<p>${esc(f.name)}: ${abSel('fa1', fa.from)} +${fa.n} (maximum ${fa.max}).</p>` : '',
      f?.t ? `<p class="cs-hint">${esc(String(f.t).slice(0, 300))}${String(f.t).length > 300 ? '…' : ''}</p>` : '',
    ].join('');
    return fa;
  };
  const featAbOf = (box: HTMLElement, fa: ReturnType<typeof featAbility>): [Partial<Record<Ab, number>>, string | null] => {
    if (!fa) return [{}, null];
    if (fa.asi) return sumAb([[pickAb(box, 'fa1'), 1], [pickAb(box, 'fa2'), 1]], fa.max);
    const a = pickAb(box, 'fa1');
    if (!a) return [{}, 'Choose the ability the feat increases.'];
    return sumAb([[a, fa.n]], fa.max);
  };

  async function levelUp(slug: string) {
    const R = await getRules();
    if (!R) return;
    const cls: RClass | undefined = R.classes.find((x) => x.slug === slug);
    if (!cls) return status('That class is not in the Codex; change its levels by hand.', true);
    const p = planLevel(sh, cls, R.subclasses, d.scores);
    if (d.level >= 20) return status('Already level 20.', true);
    const wrap = document.createElement('div');
    wrap.className = 's5-lvl';
    const subs = R.subclasses.filter((x) => x.cls === cls.slug);
    const die = p.hitDie;
    const html: string[] = [];
    if (p.problems.length) html.push(`<p class="cs-dlg-err">${esc(p.problems.join('. '))}. You can still take the level.</p>`);
    html.push(
      d.level === 0
        ? `<p>Hit points: ${die} (the full hit die at 1st level) ${signed(d.mods.con)} Con.</p>`
        : `<fieldset class="s5-fs"><legend>Hit points: d${die} ${signed(d.mods.con)} Con</legend>
<label class="cs-check"><input type="radio" name="hpm" value="avg" checked /><span>Average (${die / 2 + 1})</span></label>
<label class="cs-check"><input type="radio" name="hpm" value="roll" /><span>Rolled</span></label>
<input data-hproll class="cs-num" inputmode="numeric" aria-label="Rolled hit points" placeholder="1–${die}" />
<button type="button" class="cmp-btn" data-roll>Roll d${die}</button></fieldset>`,
    );
    if (p.pickSubclass && subs.length)
      html.push(`<label class="cs-hf s5-dlgf"><select data-sub><option value="">Choose…</option>${subs.map((x) => `<option value="${esc(x.slug)}">${esc(x.name)}${x.source ? ` (${esc(x.source)})` : ''}</option>`).join('')}</select><span>Subclass</span></label>`);
    if (p.skills)
      html.push(`<fieldset class="s5-fs"><legend>Skills: choose ${p.skills.n}</legend><div class="s5-skillpick">${p.skills.from
        .map((n) => {
          const k = SKILL_BY_NAME[n.toLowerCase()];
          const already = k && (sh.skills[k] > 0 || d.granted.skills[k]);
          return `<label class="cs-check"><input type="checkbox" data-skill value="${esc(n)}"${already ? ' disabled' : ''} /><span>${esc(n)}${already ? ' (have)' : ''}</span></label>`;
        })
        .join('')}</div></fieldset>`);
    if (p.expertise)
      html.push(`<fieldset class="s5-fs"><legend>Expertise: choose ${p.expertise} proficient skills</legend><div class="s5-skillpick">${SKILLS.map(([k, n]) => {
        const has = sh.skills[k] === 2 || d.granted.skills[k]?.expert;
        return `<label class="cs-check"><input type="checkbox" data-exp value="${esc(n)}"${has ? ' disabled' : ''} /><span>${esc(n)}${has ? ' (expert)' : ''}</span></label>`;
      }).join('')}</div><p class="cs-hint">Thieves’ Tools expertise: note it on the Tools line.</p></fieldset>`);
    if (p.asi)
      html.push(`<fieldset class="s5-fs"><legend>Ability Score Improvement</legend>
<label class="cs-check"><input type="radio" name="asim" value="asi" checked /><span>Increase scores:</span></label> ${abSel('asi1', ABILITIES)} +1 and ${abSel('asi2', ABILITIES)} +1 <small>(the same twice is +2; maximum 20)</small><br />
<label class="cs-check"><input type="radio" name="asim" value="feat" /><span>Or a feat:</span></label> <select data-feat><option value="">Choose…</option>${featOptions(cls.rs, (f) => !/epic|origin|fighting/.test(f.category ?? ''))}</select>
<div data-featbox></div></fieldset>`);
    if (p.boon)
      html.push(`<fieldset class="s5-fs"><legend>Epic Boon</legend><select data-feat><option value="">Choose…</option>${featOptions(cls.rs, (f) => /epic/.test(f.category ?? ''))}</select><div data-featbox></div></fieldset>`);
    for (const o of p.options)
      html.push(`<label class="cs-hf s5-dlgf"><select data-opt="${esc(o.parent)}"><option value="">Choose…</option>${o.list.map((f) => `<option value="${esc(f.n)}">${esc(f.n.slice(o.parent.length + 2))}</option>`).join('')}</select><span>${esc(o.parent)}</span></label>`);
    const feats = [...p.features.map((f) => f.n), ...(p.pickSubclass ? ['(the subclass’s features)'] : [])];
    html.push(`<p><b>Gains:</b> ${feats.length ? esc(feats.join(', ')) : 'no new features'}.</p>`);
    if (p.profs.length) html.push(`<p><b>Proficiencies:</b> ${esc(p.profs.join(', '))}${p.saves.length ? `; saving throws ${p.saves.map((a) => a.toUpperCase()).join(', ')}` : ''}.</p>`);
    if (p.other.length) html.push(`<p class="cs-hint">Also: ${esc(p.other.join('; '))}. Enter these under Tools.</p>`);
    wrap.innerHTML = html.join('');
    let fa: ReturnType<typeof featAbility> = null;
    const featSel = wrap.querySelector<HTMLSelectElement>('[data-feat]');
    const featBox = wrap.querySelector<HTMLElement>('[data-featbox]');
    const curFeat = () => R.feats.find((f) => f.slug === featSel?.value);
    featSel?.addEventListener('change', () => {
      fa = featAbBox(featBox!, curFeat());
      const r = wrap.querySelector<HTMLInputElement>('input[name="asim"][value="feat"]');
      if (r) r.checked = true;
    });
    wrap.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('[data-roll]')) return;
      const v = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % die);
      wrap.querySelector<HTMLInputElement>('[data-hproll]')!.value = String(v);
      wrap.querySelector<HTMLInputElement>('input[name="hpm"][value="roll"]')!.checked = true;
    });
    wrap.addEventListener('input', (e) => {
      if ((e.target as HTMLElement).matches('[data-hproll]')) wrap.querySelector<HTMLInputElement>('input[name="hpm"][value="roll"]')!.checked = true;
    });
    let choices: Parameters<typeof applyLevel>[2] = {};
    const check = async () => {
      const ch: typeof choices = {};
      const mode = wrap.querySelector<HTMLInputElement>('input[name="hpm"]:checked')?.value;
      if (mode === 'roll') {
        const v = Math.trunc(Number(wrap.querySelector<HTMLInputElement>('[data-hproll]')!.value));
        if (!(v >= 1 && v <= die)) return `Enter the roll (1–${die}) or take the average.`;
        ch.hp = v;
      }
      if (p.pickSubclass && subs.length) {
        const sc = subs.find((x) => x.slug === wrap.querySelector<HTMLSelectElement>('[data-sub]')!.value);
        if (!sc) return 'Choose a subclass.';
        ch.subclass = sc;
      }
      if (p.skills) {
        const picked = [...wrap.querySelectorAll<HTMLInputElement>('[data-skill]:checked')].map((x) => x.value);
        const open = wrap.querySelectorAll('[data-skill]:not([disabled])').length;
        if (picked.length > p.skills.n) return `Choose at most ${p.skills.n} skills.`;
        if (picked.length < Math.min(p.skills.n, open)) return `Choose ${Math.min(p.skills.n, open)} skills.`;
        ch.skills = picked;
      }
      if (p.expertise) {
        const ex = [...wrap.querySelectorAll<HTMLInputElement>('[data-exp]:checked')].map((x) => x.value);
        if (ex.length > p.expertise) return `Choose at most ${p.expertise} skills for Expertise.`;
        const profNow = (n: string) => {
          const k = SKILL_BY_NAME[n.toLowerCase()];
          return sh.skills[k] > 0 || !!d.granted.skills[k] || (ch.skills ?? []).includes(n);
        };
        const bad = ex.filter((n) => !profNow(n));
        if (bad.length) return `Expertise needs proficiency: ${bad.join(', ')}.`;
        ch.expertise = ex;
      }
      ch.options = {};
      for (const sEl of wrap.querySelectorAll<HTMLSelectElement>('[data-opt]')) {
        if (!sEl.value) return `Choose your ${sEl.dataset.opt}.`;
        ch.options[sEl.dataset.opt!] = sEl.value;
      }
      const featMode = p.boon || wrap.querySelector<HTMLInputElement>('input[name="asim"]:checked')?.value === 'feat';
      if ((p.asi || p.boon) && featMode) {
        const f = curFeat();
        if (!f) return p.boon ? 'Choose an Epic Boon.' : 'Choose a feat, or take the Ability Score Improvement.';
        const [ab, err] = featAbOf(featBox!, fa);
        if (err) return err;
        ch.feat = { name: f.name, slug: f.slug, t: f.t ?? '', ab };
      } else if (p.asi) {
        const [ab, err] = sumAb([[pickAb(wrap, 'asi1'), 1], [pickAb(wrap, 'asi2'), 1]], 20);
        if (err) return err;
        if (!Object.keys(ab).length) return 'Choose the scores to increase.';
        ch.asi = ab;
      }
      choices = ch;
      return null;
    };
    const ok = await ask(root, `${cls.name} level ${p.level}${p.multiclass ? ' (multiclass)' : ''}`, wrap, 'Take the level', check);
    if (!ok) return;
    applyLevel(sh, p, choices);
    changed(true);
    status(`${cls.name} ${p.level} added`);
  }

  async function levelDown(i: number) {
    const c = sh.classes[i];
    if (!c) return;
    const ok = await ask(root, `Remove ${c.name} level ${c.levels}?`, `<p>Takes back that level’s hit points, features and choices${c.levels === 1 ? ', and the class' : ''}. History keeps the current version.</p>`, 'Remove the level');
    if (!ok) return;
    removeLevel(sh, i);
    changed(true);
    status(`${c.name} level removed`);
  }

  function ungrant(src: string) {
    const g = sh.grants.find((x) => x.src === src);
    sh.grants = sh.grants.filter((x) => x.src !== src);
    if (g && src.startsWith('feat:')) sh.features = sh.features.filter((f) => !(f.name === g.label && f.source.startsWith('Feat')));
    changed(true);
  }

  async function chooseSpecies(x: any, R: Rules) {
    const parent = x.parent ? R.species.find((p) => p.slug === x.parent) : null;
    const b = speciesBonuses([...(parent?.bonuses ?? []), ...(x.bonuses ?? [])]);
    let ab: Partial<Record<Ab, number>> = { ...b.fixed };
    if (b.any.length) {
      const wrap = document.createElement('div');
      wrap.innerHTML = `${Object.keys(b.fixed).length ? `<p>Fixed: ${esc(Object.entries(b.fixed).map(([a, v]) => `${a.toUpperCase()} +${v}`).join(', '))}</p>` : ''}${b.any
        .map((v, i) => `<p>${abSel(`sp${i}`, ABILITIES, 'Choose…')} +${v}</p>`)
        .join('')}<p class="cs-hint">Each increase goes to a different score.</p>`;
      const ok = await ask(root, `${x.name}: ability scores`, wrap, 'Apply', async () => {
        const picks = b.any.map((_, i) => pickAb(wrap, `sp${i}`));
        if (picks.some((a) => !a)) return 'Choose a score for each increase.';
        if (new Set(picks).size < picks.length) return 'Choose different scores.';
        return null;
      });
      if (!ok) return;
      b.any.forEach((v, i) => {
        const a = pickAb(wrap, `sp${i}`) as Ab;
        ab[a] = (ab[a] ?? 0) + v;
      });
    }
    const old = sh.species.name;
    if (old) sh.features = sh.features.filter((f) => f.source !== old);
    sh.species = { slug: x.slug, name: x.name };
    const speed = x.speed ?? parent?.speed;
    if (speed) sh.combat.speed = speed;
    const size = x.size ?? parent?.size;
    if (size && /^(tiny|small|medium|large)/i.test(size)) sh.header.size = size.split(/\s/)[0].replace(/^\w/, (m: string) => m.toUpperCase());
    for (const t of [...(parent?.traits ?? []), ...(x.traits ?? [])]) if (!SPECIES_SKIP.test(t.n)) addFeature(t.n, x.name, t.t);
    sh.grants = sh.grants.filter((g) => g.src !== 'species');
    if (Object.keys(ab).length) setGrant(sh, { src: 'species', label: x.name, ab });
    changed(true);
    status(`Species: ${x.name}`);
  }

  async function chooseBackground(x: any, R: Rules) {
    const opts = String(x.ability_options ?? '').split(',').map((a) => a.trim()).filter((a) => (ABILITIES as readonly string[]).includes(a)) as Ab[];
    const bs = backgroundSkills(x.skills);
    const choice = (v: string | null | undefined) => !!v && /choose|of your choice|any one|one other/i.test(v);
    const none = (v: string | null | undefined) => !v || /^none\.?$/i.test(v.trim());
    const wrap = document.createElement('div');
    wrap.className = 's5-lvl';
    const html: string[] = [];
    if (opts.length === 3)
      html.push(`<fieldset class="s5-fs"><legend>Ability scores: ${opts.map((a) => AB_NAME[a]).join(', ')}</legend>
<label class="cs-check"><input type="radio" name="bgm" value="21" checked /><span>+2 and +1:</span></label> ${abSel('bg2', opts)} +2, ${abSel('bg1', opts)} +1<br />
<label class="cs-check"><input type="radio" name="bgm" value="111" /><span>+1 to all three</span></label></fieldset>`);
    if (bs.fixed.length) html.push(`<p><b>Skills:</b> ${esc(bs.fixed.join(', '))}</p>`);
    if (bs.choose)
      html.push(`<fieldset class="s5-fs"><legend>Skills: choose ${bs.choose}</legend><div class="s5-skillpick">${bs.from
        .map((n) => `<label class="cs-check"><input type="checkbox" data-bsk value="${esc(n)}" /><span>${esc(n)}</span></label>`)
        .join('')}</div><p class="cs-hint">${esc(x.skills)}</p></fieldset>`);
    const txt = (key: string, label: string, v: string | null | undefined) =>
      none(v) ? '' : choice(v) ? `<label class="cs-hf s5-dlgf"><input data-${key} placeholder="${esc(v)}" /><span>${label}: ${esc(v)}</span></label>` : `<p><b>${label}:</b> ${esc(v)}</p>`;
    html.push(txt('btools', 'Tools', x.tools), txt('blang', 'Languages', x.languages));
    if (x.feat) html.push(`<p><b>Feat:</b> ${esc(x.feat)}</p>`);
    wrap.innerHTML = html.join('');
    let ab: Partial<Record<Ab, number>> = {};
    let picked: string[] = [];
    const ok = await ask(root, `Background: ${x.name}`, wrap, 'Apply', async () => {
      if (bs.choose) {
        picked = [...wrap.querySelectorAll<HTMLInputElement>('[data-bsk]:checked')].map((i) => i.value);
        if (picked.length !== bs.choose) return `Choose ${bs.choose} skill${bs.choose > 1 ? 's' : ''}.`;
      }
      if (opts.length !== 3) return null;
      if (wrap.querySelector<HTMLInputElement>('input[name="bgm"]:checked')?.value === '111') {
        const [r, err] = sumAb(opts.map((a) => [a, 1]), 20);
        ab = r;
        return err;
      }
      const a2 = pickAb(wrap, 'bg2');
      const a1 = pickAb(wrap, 'bg1');
      if (!a2 || !a1 || a1 === a2) return 'Choose two different scores.';
      const [r, err] = sumAb([[a2, 2], [a1, 1]], 20);
      ab = r;
      return err;
    });
    if (!ok) return;
    const old = sh.background.name;
    if (old) sh.features = sh.features.filter((f) => f.source !== `${old} (background feat)`);
    sh.background = { slug: x.slug, name: x.name };
    const g: Grant = { src: 'background', label: x.name };
    if (Object.keys(ab).length) g.ab = ab;
    const sk = [...bs.fixed, ...picked].map((n) => SKILL_BY_NAME[n.trim().toLowerCase()]).filter(Boolean);
    if (sk.length) g.skills = sk;
    const val = (key: string, v: string | null | undefined) =>
      none(v) ? [] : choice(v) ? (wrap.querySelector<HTMLInputElement>(`[data-${key}]`)?.value.trim() ? [wrap.querySelector<HTMLInputElement>(`[data-${key}]`)!.value.trim()] : []) : [String(v)];
    const tools = val('btools', x.tools);
    const langs = val('blang', x.languages);
    if (tools.length) g.tools = tools;
    if (langs.length) g.languages = langs;
    setGrant(sh, g);
    if (x.feat) {
      const f = R.feats.find((f) => f.name.toLowerCase() === String(x.feat).toLowerCase() && f.rs === x.rs) ?? R.feats.find((f) => f.name.toLowerCase() === String(x.feat).toLowerCase());
      addFeature(f?.name ?? x.feat, `${x.name} (background feat)`, f?.t ?? '');
    }
    changed(true);
    status(`Background: ${x.name}`);
  }

  async function chooseFeat(f: any) {
    const wrap = document.createElement('div');
    const fa = featAbBox(wrap, f);
    const have = sh.grants.filter((g) => g.src === `feat:${f.slug}` || g.src.startsWith(`feat:${f.slug}:`)).length;
    if (have && !f.repeatable) wrap.insertAdjacentHTML('afterbegin', '<p class="cs-dlg-err">Already on the sheet, and this feat cannot be taken twice.</p>');
    let ab: Partial<Record<Ab, number>> = {};
    const ok = await ask(root, `Feat: ${f.name}`, wrap, 'Add the feat', async () => {
      const [r, err] = featAbOf(wrap, fa);
      ab = r;
      return err;
    });
    if (!ok) return;
    setGrant(sh, { src: have ? `feat:${f.slug}:${have + 1}` : `feat:${f.slug}`, label: f.name, ...(Object.keys(ab).length ? { ab } : {}) });
    sh.features.push({ name: f.name, source: `Feat${f.source ? `, ${f.source}` : ''}`, text: f.t ?? '', uses: '' });
    changed(true);
    status(`Added ${f.name}`);
  }

  async function addFeatures() {
    let R: Rules;
    try {
      R = rulesCache ??= await rules();
    } catch (e: any) {
      return status(e.message, true);
    }
    let n = 0;
    for (const c of sh.classes) {
      const cr = R.classes.find((x) => x.slug === c.slug);
      const opts = new Set(splitOptions(cr?.features ?? []).options.flatMap((o) => o.list));
      for (const f of cr?.features ?? []) if (f.l <= c.levels && !opts.has(f) && !/^ability score improvement$/i.test(f.n) && addFeature(f.n, `${c.name} ${f.l}`, f.t)) n++;
      const sc = R.subclasses.find((x) => x.cls === c.slug && x.name.toLowerCase() === c.subclass.trim().toLowerCase());
      for (const f of sc?.features ?? []) if (f.l <= c.levels && addFeature(f.n, `${sc.name} ${f.l}`, f.t)) n++;
    }
    const sp = R.species.find((x) => x.slug === sh.species.slug);
    const parent = sp?.parent ? R.species.find((p) => p.slug === sp.parent) : null;
    for (const t of [...(parent?.traits ?? []), ...(sp?.traits ?? [])]) if (!SPECIES_SKIP.test(t.n) && addFeature(t.n, sh.species.name, t.t)) n++;
    if (n) changed(true);
    status(n ? `Added ${n} feature${n === 1 ? '' : 's'}` : 'Every feature up to your levels is already on the sheet');
  }

  // Subclass suggestions for each class row (a datalist; any name can still be typed).
  form.addEventListener('focusin', async (e) => {
    const el = e.target as HTMLInputElement;
    const dl = el.list as HTMLDataListElement | null;
    if (!dl || dl.dataset.filled || !dl.dataset.subs) return;
    try {
      const R: Rules = (rulesCache ??= await rules());
      dl.innerHTML = R.subclasses.filter((s) => s.cls === dl.dataset.subs).map((s) => `<option value="${esc(s.name)}">${esc(s.source ?? '')}</option>`).join('');
      dl.dataset.filled = '1';
    } catch {
      /* typed by hand */
    }
  });

  // ------------------------------------------------------------------------------------------ tools
  function exportJson() {
    const blob = new Blob([JSON.stringify({ codex5eCharacter: 1, id, rev, exported: new Date().toISOString(), data: sh }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(sh.header.name || 'character').replace(/[^\w-]+/g, '-').toLowerCase()}-5e.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function history() {
    let list: { rev: number; saved: string; name: string }[];
    try {
      list = (await api.revisions(id)).revisions;
    } catch (e: any) {
      return status(e.message, true);
    }
    const wrap = document.createElement('div');
    wrap.innerHTML = list.length
      ? `<p>Earlier versions (the newest 20). Restoring one saves it as the newest version; the current one stays here.</p><ul class="cs-cx-list">${list
          .map((r) => `<li><button type="button" data-rev="${r.rev}"><span>Version ${r.rev} · ${esc(r.name || 'Unnamed')}</span><small>${esc(when(r.saved))} ${esc(new Date(r.saved).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</small></button></li>`)
          .join('')}</ul>`
      : '<p>No earlier versions yet. Each save keeps the version it replaces.</p>';
    let pick = 0;
    wrap.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rev]');
      if (!b) return;
      pick = Number(b.dataset.rev);
      root.querySelector<HTMLDialogElement>('[data-dlg]')!.close('ok');
    });
    const v = await ask(root, 'History', wrap, '');
    if (!v || !pick || readonly) return;
    try {
      const r = await api.revision(id, pick);
      sh = normalize(r.data);
      changed(true);
      status(`Restored version ${pick}; saving…`);
    } catch (e: any) {
      status(e.message, true);
    }
  }

  async function pinDialog() {
    if (readonly) return unlock();
    const v = await ask(
      root,
      locked ? 'Change or remove the PIN' : 'Protect with a PIN',
      `<p>A PIN stops accidental edits: without it the sheet opens read-only. Anyone who can open the Codex can still read it.</p><label class="cs-hf"><input name="pin" type="password" autocomplete="new-password" inputmode="numeric" /><span>${locked ? 'New PIN (empty removes it)' : 'PIN'}</span></label>`,
      'Save PIN',
    );
    if (!v) return;
    try {
      const r = await api.setPin(id, v.pin, getPin(id));
      locked = r.locked;
      setPin(id, v.pin);
      applyLock();
      status(locked ? 'PIN set' : 'PIN removed');
    } catch (e: any) {
      status(e.message, true);
    }
  }

  async function unlock() {
    const v = await ask(root, 'Unlock to edit', '<label class="cs-hf"><input name="pin" type="password" autocomplete="off" inputmode="numeric" /><span>PIN</span></label>', 'Unlock', async (vals) => {
      try {
        await api.unlock(id, vals.pin);
        return null;
      } catch {
        return 'Wrong PIN';
      }
    });
    if (!v) return;
    setPin(id, v.pin);
    applyLock();
    draw();
  }

  async function remove() {
    const v = await ask(root, `Delete ${sh.header.name || 'this character'}?`, '<p>The sheet is removed from the library for everyone. It can be put back from “Recently deleted” on the Characters page.</p>', 'Delete');
    if (!v) return;
    try {
      await api.remove(id, getPin(id));
      dirty = false;
      location.href = '/characters/';
    } catch (e: any) {
      status(`Not deleted: ${e.message}`, true);
    }
  }

  // Changes made elsewhere: picked up while this page has nothing unsaved.
  const poll = window.setInterval(async () => {
    if (!document.body.contains(root)) return clearInterval(poll);
    if (dirty || saving || conflict || document.hidden || !rev) return;
    const r = await api.newer(id, rev);
    if (r && !dirty) {
      loaded(r);
      status('Updated with changes made elsewhere');
    }
  }, 30000);
  const flush = () => {
    if (dirty && !conflict) {
      clearTimeout(timer);
      save(true);
    }
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('astro:before-preparation', flush, { once: true });
  window.addEventListener('beforeunload', (e) => {
    if (dirty && document.body.contains(root)) e.preventDefault();
  });

  if (!id) {
    status('No character chosen. Open one from the Characters page.', true);
    return;
  }
  api
    .get(id)
    .then((r) => {
      loaded(r);
      rules()
        .then((R) => {
          rulesCache = R;
          dynSig.delete('abhint');
          recalc();
        })
        .catch(() => {});
    })
    .catch((e) => status(e.message, true));
}
