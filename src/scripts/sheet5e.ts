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
import { highlightRules } from '../lib/rules-core';
import {
  ABILITIES, AB_NAME, SKILLS, SKILL_BY_NAME, normalize, derive, signed, itemFromCodex,
  casterOf, optionLimits, planLevel, applyLevel, splitOptions, backgroundSkills, SPECIES_SKIP, removeLevel, featAbility, prereqProblems, speciesBonuses, setGrant, spellLimits, roomToPrepare, lineagesOf, speciesTraits, featChoices, speciesSpeed, speciesSkills, speciesOriginFeat, armorProblems, resources, restResources, granted, fxFor, fxKeys, magicItemFromCodex,
  hpPerLevelOf, costCp, payCp, languagesFromText, knownLanguages, languagesWanted, kitFromText, findItem, categoryItems, masteryMax, fightingStyles, STANDARD_LANGUAGES, RARE_LANGUAGES,
  type Kit, type KitPick, type Sheet, type Derived, type Feature, type Effect, type EffMod, type Item, type Attack, type Ab, type Grant, type RClass, type RSub, groupFeatures, fillCutTexts,
} from '../lib/sheet5e';
import { gi } from '../lib/gameicons';
import { evalText, formulaVars, hasFormula } from '../lib/formula5e';
import { api, ask, esc, getPin, setPin, when, ApiError, closedWith, clearClosed, type Loaded } from './api';

interface Rules {
  classes: (RClass & any)[]; subclasses: (RSub & any)[]; species: any[]; backgrounds: any[]; feats: any[]; spells: any[]; equipment: any[]; magic: any[]; options: any[];
}
let rulesP: Promise<Rules> | null = null;
const rules = () => (rulesP ??= fetch('/data/sheet-rules.json', { credentials: 'same-origin' }).then((r) => {
  if (!r.ok) throw new Error(`Codex data unavailable (${r.status})`);
  return r.json();
}));

const INIT = new WeakSet<HTMLElement>();
const ROUTE: Record<string, string> = { class: 'classes', subclass: 'subclasses', species: 'species', background: 'backgrounds', feat: 'feats', spell: 'spells', equipment: 'equipment', magic: 'magic-items', option: 'class-options' };
const link = (kind: string, slug: string, text: string) => (slug ? `<a href="/${ROUTE[kind]}/${esc(slug)}/" target="_blank" rel="noopener" data-tip="${kind}:${esc(slug)}">${esc(text)}</a>` : esc(text));
/** A small ⓘ that shows an entry's tooltip on tap (touch screens have no hover). */
const tipb = (key: string, name: string) => `<button type="button" class="s5-tipb" data-tipb="${esc(key)}" aria-label="About ${esc(name)}" title="About ${esc(name)}">i</button>`;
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
  const heroEl = root.querySelector<HTMLElement>('[data-hero]')!;
  const toastEl = root.querySelector<HTMLElement>('[data-toast]')!;
  const statusEl = root.querySelector<HTMLElement>('[data-status]')!;
  const banner = root.querySelector<HTMLElement>('[data-banner]')!;
  const saveBtn = root.querySelector<HTMLButtonElement>('[data-savebtn]')!;
  let lastBad = false;
  let savedAt = '';
  const status = (t: string, bad = false) => {
    statusEl.textContent = t;
    statusEl.classList.toggle('is-bad', bad);
    lastBad = bad;
    syncSave();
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

  // ------------------------------------------------------------------------------------------ save button
  /** "14:12" today, else "Dec 9, 14:12". */
  const stamp = (iso: string) => {
    const t = new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return new Date(iso).toDateString() === new Date().toDateString() ? t : `${when(iso)}, ${t}`;
  };
  // Always on screen (bottom right): says whether everything is saved, and saves at once when pressed.
  // States: saved, dirty (unsaved changes), saving, error (the last save failed; pressing retries).
  function syncSave() {
    if (!saveBtn) return;
    const state = !rev || readonly ? 'off' : saving ? 'saving' : conflict || (dirty && lastBad) ? 'error' : dirty ? 'dirty' : 'saved';
    saveBtn.hidden = state === 'off';
    saveBtn.dataset.state = state;
    const [label, title] =
      state === 'saving' ? ['Saving…', 'Saving to the library']
      : state === 'error' ? [conflict ? 'Not saved: see above' : 'Not saved: retry', statusEl.textContent ?? '']
      : state === 'dirty' ? ['Save now', 'Unsaved changes: they save by themselves in a moment, or press to save now']
      : ['✓ Saved', savedAt ? `Everything is saved (${savedAt})` : 'Everything is saved'];
    saveBtn.textContent = label;
    saveBtn.title = title;
    saveBtn.setAttribute('aria-label', `${label}. ${title}`);
  }
  saveBtn?.addEventListener('click', async () => {
    if (conflict) {
      banner.hidden = false;
      return banner.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (saving) return;
    if (!dirty) return toast(`<b>Saved</b> Everything is in the library${savedAt ? ` (${esc(savedAt)})` : ''}.`, 3000);
    clearTimeout(timer);
    await save();
    if (!dirty && !conflict) toast('<b>Saved</b> Your character is in the library.', 3000);
  });

  // ------------------------------------------------------------------------------------------ local backup
  // Unsaved changes are also kept in this browser until the library has them, so a failed save (signed
  // out, offline, tab closed mid-save) never loses work: the next visit offers them back.
  const draftKey = `codex5e-draft:${id}`;
  const keepDraft = () => {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ rev, at: new Date().toISOString(), data: sh }));
    } catch {
      /* storage full or private mode: the library save still runs */
    }
  };
  const dropDraft = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* nothing kept */
    }
  };
  function offerDraft(r: Loaded) {
    let dr: { rev: number; at: string; data: any } | null = null;
    try {
      dr = JSON.parse(localStorage.getItem(draftKey) ?? 'null');
    } catch {
      dr = null;
    }
    if (!dr?.data || readonly) return;
    if (JSON.stringify(normalize(dr.data)) === JSON.stringify(sh)) return dropDraft();
    banner.hidden = false;
    banner.innerHTML = `<b>This browser has changes that did not reach the library</b> (made ${esc(stamp(dr.at))}).
<span class="s5-ban-acts"><button type="button" class="cmp-btn" data-act="draft-drop">Discard them</button><button type="button" class="cmp-btn cs-primary" data-act="draft-use">Restore and save them</button></span>
<small>${dr.rev === r.rev ? 'The library version is the one they were made on.' : 'The sheet was also saved since; restoring asks which version to keep. History has every saved version.'}</small>`;
    pendingDraft = dr;
  }
  let pendingDraft: { rev: number; at: string; data: any } | null = null;
  // The setup prompt sits above the hero, so a new player sees it first.
  // One box only, even if the sheet script starts twice on this page.
  root.querySelectorAll('.s5-next').forEach((x) => x.remove());
  const nextEl = document.createElement('div');
  nextEl.className = 's5-next';
  heroEl.before(nextEl);
  let nextSig = '';
  // What is unfolded, kept across redraws: feature lists (Expand all), single feature rows, item details.
  const openLists = new Set<string>();
  const openRows = new Set<string>();
  const openItems = new Set<number>();
  // This turn's action economy (not saved): what has been used since New turn.
  const turnUsed = new Set<string>();

  // ------------------------------------------------------------------------------------------ fields
  const inp = (path: string, t: 'num' | 'text' | 'onum' = 'text', extra = '') => {
    const v = getAt(sh, path);
    return `<input data-f="${path}" data-t="${t}" value="${esc(v ?? '')}"${t !== 'text' ? ' inputmode="numeric"' : ''} ${extra} />`;
  };
  const chk = (path: string, extra = '') => `<input type="checkbox" data-f="${path}" data-t="bool"${getAt(sh, path) ? ' checked' : ''} ${extra} />`;
  /** Rules text: highlighted (dice, actions, conditions with glossary cards…) in Play, a plain textarea in Edit. */
  const rtext = (path: string, rows = 2) => {
    const v = fml(String(getAt(sh, path) ?? ''));
    return `${v.trim() ? `<div class="s5-rt">${v.split(/\n+/).map((p) => `<p>${highlightRules(p, { rs: sh.ruleset, seen: new Set() })}</p>`).join('')}</div>` : ''}${area(path, rows)}`;
  };
  /** [[formulas]] worked out from the current numbers (src/lib/formula5e.ts). */
  const fml = (t: string) => (hasFormula(t) ? evalText(t, formulaVars(sh, d ?? derive(sh))) : t);
  /** A number typed over by hand (sh.overrides); empty = the calculation. */
  const ovr = (key: string, label: string) =>
    `<input class="cs-num s5-ov" data-ov="${key}" inputmode="numeric" placeholder="auto" value="${sh.overrides[key] ?? ''}" aria-label="${esc(label)} set by hand" title="Type a number to set ${esc(label)} by hand. Clear it to use the calculation again." />`;
  /** Edit-mode row tools: move up, move down, remove. */
  const tools = (list: string, i: number) =>
    `<span class="s5-rtools s5-edit"><button type="button" class="s5-drag" data-drag="${list}.${i}" aria-label="Drag to move" title="Drag to move${list === 'features' || list === 'talents' ? ', also under another heading' : ''}">⠿</button><button type="button" data-mv="${list}.${i}.-1" aria-label="Move up" title="Move up">↑</button><button type="button" data-mv="${list}.${i}.1" aria-label="Move down" title="Move down">↓</button><button type="button" data-del="${list}" data-i="${i}" aria-label="Remove" title="Remove">×</button></span>`;
  /** Uses as boxes to tick (spell slots, class resources): a ticked box is a spent use; click one to spend or get it back. */
  const pips = (path: string, max: number, label: string, rest = '', tally = false) => {
    const used = Math.min(max, Number(getAt(sh, path)) || 0);
    const boxes = Array.from({ length: max }, (_, k) => `<button type="button" class="s5-pip${k < used ? ' is-used' : ''}" data-pip="${path}" data-n="${k}" aria-label="${esc(label)}: ${k < used ? (tally ? 'marked, click to clear' : 'spent, click to get it back') : tally ? 'click to mark' : 'click to spend'}" aria-pressed="${k < used}"></button>`).join('');
    return `<div class="s5-pips"><span class="s5-pips-l">${esc(label)} <b>${tally ? used : max - used}/${max}</b>${rest ? ` <small>${esc(rest)}</small>` : ''}</span><span class="s5-pips-b">${boxes}</span></div>`;
  };
  const area = (path: string, rows = 3) => `<textarea data-f="${path}" data-t="text" rows="${rows}">${esc(getAt(sh, path))}</textarea>`;
  const sel = (path: string, opts: [string, string][]) => {
    const v = String(getAt(sh, path));
    return `<select data-f="${path}" data-t="${typeof getAt(sh, path) === 'number' ? 'num' : 'text'}">${opts.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  };
  const out = (path: string, sg = false) => `<output data-o="${path}"${sg ? ' data-sg' : ''}></output>`;
  const lab = (caption: string, inner: string, cls = '') => `<label class="cs-hf ${cls}">${inner}<span>${esc(caption)}</span></label>`;
  // Which tabs show a section (sheet-hero.css hides the rest; "Everything" shows all).
  const TAB_OF: Record<string, string> = {
    Classes: 'build', 'Abilities & skills': 'abilities', Combat: 'combat', Effects: 'effects combat', Attacks: 'combat', Spellcasting: 'spells', 'Spells/Talents': 'spells',
    'Features & traits': 'features', Equipment: 'gear', 'Story & notes': 'story', Identity: 'build story',
  };
  // A short "how this works" for each section: open until the reader presses Got it, then behind the ? button.
  const HELP: Record<string, string[]> = {
    Identity: ['Your character’s name, rules (2014 or 2024), race and background.', 'Press <b>Change</b> next to Race or Background to pick one from the Codex: its skills, languages and ability bonuses are added for you.'],
    Classes: ['Your class and level. <b>+ Class from the Codex</b> adds a class at level 1.', '<b>+1</b> takes the next level: it asks for each choice (subclass, ability increase, feat, spells) and adds the class features for you. <b>−1</b> takes a level back.'],
    'Abilities & skills': ['The <b>boxed numbers</b> are what you add to a d20. Tap one to roll it.', 'Type your rolled or point-buy scores in the <b>Base</b> boxes; race, background and level-up choices are added on top to make the <b>Score</b>. A spell or item that changes a number for a while goes in an effect: press <b>±</b>.'],
    Combat: ['Hit points, armour class, initiative and speed. Use <b>Damage</b> and <b>Heal</b> during a fight.', 'Tick a box when you spend a class resource; a rest gives them back (<b>Short rest</b>, <b>Long rest</b>).'],
    Effects: ['Temporary changes: a spell like Bless, a potion, a mutagen or a condition.', 'Press <b>+ Temporary effect</b>, say what it changes, and the numbers update everywhere until you end it (× on its tag).'],
    Attacks: ['Each row is something you attack with. Tap the <b>To hit</b> number to roll the attack and its damage.', 'Weapons from the Codex add their attack here on their own. <b>+ Attack</b> adds one by hand (a spell attack, an unarmed strike).'],
    'Spells/Talents': ['Spells you know or have prepared, by level, and the slots you have.', '<b>Talents</b> are special powers that are not spells: mutagens, blood curses, invocations, psionics. Add them with the buttons below each list.'],
    'Features & traits': ['What your race, background, classes and feats let you do. Level-ups add class features for you.', 'Tap a feature’s text to read all of it. <b>+ Feature</b> adds anything else (a boon, a homebrew ability).'],
    Equipment: ['Everything you carry. <b>Starting equipment</b> gives your class and background kits; <b>+ Add items</b> picks from the Codex; <b>+ Custom item</b> adds anything else.', 'Tick <b>Worn/Wielded</b> for what you have on: armour sets your AC, and magic items apply their effects. In Edit mode, <b>Details</b> on an item edits its damage, bonuses and notes.'],
    'Story & notes': ['Personality, backstory and free notes. Nothing here changes the numbers.'],
  };
  const helpSeen = (t: string) => { try { return localStorage.getItem(`cs5-help:${t}`) === '0'; } catch { return false; } };
  const sec = (n: string, title: string, body: string, tools = '') => {
    const h = HELP[title];
    const open = h && !helpSeen(title);
    return `<section class="s5-sec" data-tab="${TAB_OF[title] ?? 'all'}" data-sec="${esc(title)}"><h2 class="cs-sh"><span class="sn">${n}</span>${esc(title)}${h ? `<button type="button" class="s5-help" data-help="${esc(title)}" aria-expanded="${!!open}" title="How this section works" aria-label="How ${esc(title)} works">?</button>` : ''}${tools}</h2>${
      h ? `<div class="s5-helpbox"${open ? '' : ' hidden'} data-helpbox="${esc(title)}">${h.map((x) => `<p>${x}</p>`).join('')}<button type="button" class="s5-linkbtn" data-help-close="${esc(title)}">Got it</button></div>` : ''
    }${body}</section>`;
  };
  /** A small ± button that adds an effect on a target (a spell, item or mutagen that changes that number). */
  const fxb = (target: string, what: string) => `<button type="button" class="s5-fxb" data-fx-add="${target}" title="Temporary effect on ${esc(what)} (a spell, potion, mutagen or condition). The base score stays as it is." aria-label="Add a temporary effect on ${esc(what)}">±</button>`;
  /** A computed number you roll: click rolls d20 + it (with advantage/disadvantage from effects). */
  const rollo = (path: string, name: string, cls = '') => `<button type="button" class="s5-rollb ${cls}" data-roll="${path}" data-roll-name="${esc(name)}" title="Roll d20 ${'+'} this">${out(path, true)}</button>`;
  const del = (list: string, i: number) => `<button type="button" class="cmp-btn s5-x" data-del="${list}" data-i="${i}" aria-label="Remove">×</button>`;
  const ABOPT: [string, string][] = ABILITIES.map((a) => [a, a.toUpperCase()]);

  // ------------------------------------------------------------------------------------------ drawing
  function draw() {
    const scroll = window.scrollY;
    // An open quick-edit box survives the redraw, with its focus.
    const qeFocus = qeEl?.contains(document.activeElement) ? (document.activeElement as HTMLInputElement) : null;
    const qeSel = qeFocus && 'selectionStart' in qeFocus ? [qeFocus.selectionStart, qeFocus.selectionEnd] : null;
    heroEl.innerHTML = drawHero();
    form.innerHTML = [
      drawHead(), drawClasses(), drawAbilities(), drawCombat(), drawEffects(), drawAttacks(), drawSpells(), drawFeatures(), drawGear(), drawStory(),
    ].join('');
    // Column names on each cell, so narrow screens can show the wide tables as stacked cards (sheet5e.css).
    form.querySelectorAll<HTMLTableElement>('table.s5-attacks, table.s5-inv, table.s5-classes').forEach((t) => {
      const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
      t.querySelectorAll('tbody tr').forEach((tr) => [...tr.children].forEach((td, i) => heads[i] && !td.hasAttribute('colspan') && td.setAttribute('data-l', heads[i])));
    });
    if (qeEl) {
      form.append(qeEl);
      qeFocus?.focus();
      if (qeSel && qeFocus) try { qeFocus.setSelectionRange(qeSel[0], qeSel[1]); } catch { /* not a text box */ }
    }
    dynSig.clear();
    recalc();
    window.scrollTo(0, scroll);
  }

  const drawHead = () =>
    sec(
      '00',
      'Identity',
      `<div class="cs-head">
    <div style="--w:4;--wn:6" class="cs-hf">${inp('header.name')}<span>Character name</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${inp('header.player')}<span>Player</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${sel('ruleset', [['2024', '2024 rules'], ['2014', '2014 rules']])}<span>Rules</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${inp('header.alignment')}<span>Alignment</span></div>
    <div style="--w:2;--wn:3" class="cs-hf">${inp('header.campaign')}<span>Campaign</span></div>
    <div style="--w:3;--wn:3" class="cs-hf s5-pickf"><span class="s5-val">${link('species', sh.species.slug, sh.species.name || '—')}</span><button type="button" class="cmp-btn" data-pick="species">${sh.species.name ? 'Change' : 'Choose'}</button><span>Race</span></div>
    <div style="--w:3;--wn:3" class="cs-hf s5-pickf"><span class="s5-val">${link('background', sh.background.slug, sh.background.name || '—')}</span><button type="button" class="cmp-btn" data-pick="background">${sh.background.name ? 'Change' : 'Choose'}</button><span>Background</span></div>
    <div style="--w:2;--wn:2" class="cs-hf">${inp('header.xp', 'num')}<span>XP</span></div>
    <div style="--w:2;--wn:2" class="cs-hf">${sel('header.size', ['Tiny', 'Small', 'Medium', 'Large'].map((x) => [x, x]))}<span>Size</span></div>
    <div style="--w:2;--wn:2" class="cs-hf">${inp('header.age')}<span>Age</span></div>
  </div>
  <ul class="cs-notes-list" data-dyn="notes"></ul>`,
    );

  // ------------------------------------------------------------------------------------------ the hero
  const AB_ICON: Record<Ab, string> = { str: 'str', dex: 'dex', con: 'con', int: 'int', wis: 'wis', cha: 'cha' };
  const drawHero = () => {
    const abs = ABILITIES.map(
      (a) => `<div class="s5-abw"><button type="button" class="cs-ab" data-roll="mods.${a}" data-roll-name="${AB_NAME[a]} check" data-ab="${a}" title="${AB_NAME[a]} check: roll d20 + this number">
  ${gi(AB_ICON[a])}<small>${AB_NAME[a]}</small><b><output data-o="mods.${a}" data-sg></output></b><span class="cs-ab-sc" title="${AB_NAME[a]} score"><output data-o="scores.${a}"></output></span></button>${fxb(a, `${AB_NAME[a]}`)}</div>`,
    ).join('');
    const svs = ABILITIES.map(
      (a) => `<button type="button" class="cs-sv" data-roll="saves.${a}" data-roll-name="${AB_NAME[a]} save" title="${AB_NAME[a]} saving throw: roll d20 + this number"><small>${a.toUpperCase()} save<i class="s5-pdot" data-save-prof="${a}"></i></small><b><output data-o="saves.${a}" data-sg></output></b></button>`,
    ).join('');
    const atks = sh.attacks
      .map((x, i) => `<button type="button" class="cs-atk-main s5-atk" data-roll="attacks.${i}.toHit" data-roll-name="${esc(x.name || 'Attack')}" data-dmg="${i}" title="Attack roll: d20 + this number; click rolls the damage too">${gi(x.ability === 'dex' || /bow|crossbow|dart|sling/i.test(x.name) ? 'ranged' : x.ability === 'spell' ? 'spells' : 'melee')}<small>${esc(x.name || 'Attack')}</small><b><output data-o="attacks.${i}.toHit" data-sg></output></b><span class="s5-atk-d"><output data-o="attacks.${i}.dmg"></output></span></button>`)
      .join('');
    return `<div class="cs-hero-top">
  <div class="cs-por">
    <div class="cs-portrait" data-portrait data-act="portrait" title="Portrait: click to add or change it">${gi('story', 'gi cs-por-ph')}</div>
    <span class="cs-lvl" title="Character level" data-qe="level"><small>Level</small><output data-o="level"></output></span>
  </div>
  <div class="cs-hero-id">
    <div class="fileline cs-fileline"><span>Character</span><span class="hot">5e sheet</span><span class="dim">${sh.ruleset} rules</span></div>
    <h1 class="cs-name" data-o-name data-qe="name"></h1>
    <p class="cs-headline" data-o-line data-qe="build"></p>
    <ul class="cs-tags" data-hero-tags></ul>
  </div>
  <div class="cs-vit cs-glance">
    <div class="cs-hpc" data-hpc>
      <div class="cs-hpc-h" data-qe="hp">${gi('hp')}<span class="lbl">Hit points</span><span class="cs-hpc-n"><b data-hp-now></b><span>/</span><span data-hp-max></span></span></div>
      <div class="cs-bar-hp" data-hp-bar role="meter" aria-label="Hit points" aria-valuemin="0"><i class="cs-bar-fill"></i><i class="cs-bar-temp"></i></div>
      <p class="cs-hpc-sub" data-hp-sub></p>
      <div class="cs-hpq"><input data-hq-amt inputmode="numeric" autocomplete="off" placeholder="0" aria-label="Damage or healing amount" /><button type="button" class="cs-hpq-d" data-hq="dmg">Damage</button><button type="button" class="cs-hpq-h" data-hq="heal">Heal</button></div>
    </div>
    <div class="cs-acb" title="Armor Class" data-qe="ac">
      <svg viewBox="0 0 100 116" aria-hidden="true"><path class="sh-back" d="${SHIELD}" transform="translate(5 5)" /><path class="sh-face" d="${SHIELD}" /></svg>
      <span class="cs-acb-n"><small>AC</small><output data-o="ac.total"></output></span>
    </div>
    <dl class="cs-acsub">
      <div><dt>Armor</dt><dd><output data-o="ac.from"></output></dd></div>
      <div><dt>Proficiency</dt><dd><output data-o="pb" data-sg></output></dd></div>
      <div><dt>Spell DC</dt><dd data-o-dc2></dd></div>
    </dl>
    <div class="cs-minis">
      <button type="button" class="cs-mini" data-roll="init" data-roll-name="Initiative" title="Initiative: roll d20 + this">${gi('init')}<small>Initiative</small><b><output data-o="init" data-sg></output></b></button>
      <div class="cs-mini" data-qe="passive">${gi('skills')}<small>Passive Perc.</small><b><output data-o="passive.perception"></output></b></div>
      <div class="cs-mini is-text" data-qe="speed">${gi('speed')}<small>Speed</small><b data-o-speed2></b></div>
    </div>
  </div>
</div>
<div class="cs-abs" role="list" aria-label="Ability checks">${abs}</div>
<p class="s5-key s5-edit-key">Edit mode: click any number up here (a score, save, AC, HP, speed, an attack) to change it.</p>
<p class="s5-key s5-play-key">Tap a number to roll it. <b>Big number</b> = what you add to the d20 (the modifier); the small box is the score. A temporary change (a spell, potion, mutagen) goes in an effect: <span class="s5-fxb-k">±</span>. Permanent increases come with the level-up.</p>
<div class="cs-rolls"><div class="cs-svs s5-svs" role="list" aria-label="Saving throws">${svs}</div><div class="cs-atks s5-atks">${atks || '<p class="s5-empty">No attacks yet. <button type="button" class="cmp-btn" data-pick="weapon">+ Add a weapon</button></p>'}</div></div>`;
  };
  const SHIELD = 'M50 3 L95 14 V52 C95 82 75 102 50 113 C25 102 5 82 5 52 V14 Z';

  const drawClasses = () => {
    const rows = sh.classes
      .map(
        (c, i) => `<tr>
  <td>${c.slug ? link('class', c.slug, c.name) : inp(`classes.${i}.name`)}</td>
  <td class="s5-lvcell">${c.slug ? `<b class="s5-lvn" title="Use +1 and −1: each level asks for its choices and adds its features">${c.levels}</b>` : inp(`classes.${i}.levels`, 'num', 'class="cs-num"')}${c.slug ? `<button type="button" class="cmp-btn s5-lvb" data-lvl-up="${i}" title="Take the next ${esc(c.name)} level" aria-label="Level up ${esc(c.name)}">+1</button><button type="button" class="cmp-btn s5-lvb" data-lvl-down="${i}" title="Take back the highest ${esc(c.name)} level" aria-label="Remove a ${esc(c.name)} level">−1</button>` : ''}</td>
  <td><input data-f="classes.${i}.subclass" data-t="text" value="${esc(c.subclass)}" list="s5-sub-${i}" placeholder="Subclass" /><datalist id="s5-sub-${i}" data-subs="${esc(c.slug)}"></datalist></td>
  <td>${sel(`classes.${i}.hitDie`, [6, 8, 10, 12].map((x) => [String(x), `d${x}`]))}</td>
  <td>${sel(`classes.${i}.caster`, [['none', 'No spells'], ['full', 'Full caster'], ['half', 'Half caster'], ['third', 'Third caster'], ['pact', 'Pact Magic']])}</td>
  <td>${sel(`classes.${i}.castAbility`, [['', '—'], ...ABOPT])}</td>
  <td><button type="button" class="cmp-btn s5-x" data-del="classes" data-i="${i}" title="Remove this class and everything it gave${sh.classes.length === 1 ? ', then choose another' : ''}">${sh.classes.length === 1 ? 'Change' : 'Remove'}</button></td>
</tr>`,
      )
      .join('');
    return sec(
      '01',
      'Classes',
      `<table class="cs-t s5-classes"><thead><tr><th>Class</th><th>Levels</th><th>Subclass</th><th>Hit die</th><th>Spellcasting</th><th>Ability</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="s5-empty">No class yet. Your class decides your hit points, skills and features. <button type="button" class="cmp-btn cs-primary" data-pick="class">Choose a class</button></td></tr>'}</tbody></table>
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="class">${sh.classes.length ? '+ Multiclass' : '+ Class from the Codex'}</button><button type="button" class="cmp-btn" data-add="classes">+ Custom class</button><button type="button" class="cmp-btn" data-act="features">Add missing class &amp; race features</button></div>
<p class="cs-hint">+1 takes the next level: its features, hit points, subclass, Ability Score Improvement or feat, and (at 1st level) saves, proficiencies and skills. −1 takes the highest level back exactly. <b>Change</b> swaps the class for another. Multiclass spell slots follow the ${sh.ruleset} rules.</p>
<div data-dyn="res"></div>`,
    );
  };

  const drawAbilities = () => {
    const g = granted(sh);
    const fromAb = (a: Ab) => sh.grants.filter((x) => x.ab?.[a]).map((x) => `${x.label} ${signed(x.ab![a]!)}`).join(', ');
    const abil = ABILITIES.map(
      (a) => `<tr><th class="cs-lab" title="${AB_NAME[a]}">${a.toUpperCase()}</th>
  <td class="s5-base">${inp(`abilities.${a}.base`, 'num', `class="cs-num" min="1" max="30" aria-label="${AB_NAME[a]} base score" title="Your rolled or point-buy ${AB_NAME[a]} score, before race, background and level-up bonuses"`)}</td>
  <td class="s5-o s5-big s5-sc" data-focus="abilities.${a}.base" title="${AB_NAME[a]} score. Change it in the Base box">${out(`scores.${a}`)}${fxb(a, `${AB_NAME[a]} score`)}</td>
  <td class="s5-roll">${rollo(`mods.${a}`, `${AB_NAME[a]} check`)}${fxb(`check:${a}`, `${AB_NAME[a]} checks`)}</td>
  <td class="s5-c">${g.saves[a] ? `<input type="checkbox" checked disabled title="From ${esc(g.saves[a])}" aria-label="${AB_NAME[a]} save proficiency, from ${esc(g.saves[a])}" />` : chk(`saves.${a}`, `aria-label="${AB_NAME[a]} save proficiency"`)}</td>
  <td class="s5-roll">${rollo(`saves.${a}`, `${AB_NAME[a]} save`)}${fxb(`save:${a}`, `${AB_NAME[a]} saves`)}</td>
  <td class="s5-edit">${inp(`abilities.${a}.bonus`, 'num', `class="cs-num" aria-label="${AB_NAME[a]} other bonus"`)}</td>
  <td class="s5-o s5-edit" title="${esc(fromAb(a))}">${g.ab[a] ? signed(g.ab[a]) : '—'}</td><td class="s5-edit">${ovr(`saves.${a}`, `${AB_NAME[a]} save`)}</td></tr>`,
    ).join('');
    const skills = SKILLS.map(
      ([k, name, a]) => `<tr><td class="s5-roll">${rollo(`skills.${k}`, name)}</td><td class="s5-sk">${esc(name)} <small>${a.toUpperCase()}</small>${g.skills[k] ? ` <small class="s5-from" title="From ${esc(g.skills[k].from)}">${g.skills[k].expert ? 'expert' : 'prof'} · ${esc(g.skills[k].from)}</small>` : ''}</td>
  <td class="s5-c s5-edit">${sel(`skills.${k}`, [['0', g.skills[k] ? `${g.skills[k].expert ? 'Expert' : 'Prof'} (auto)` : '—'], ['1', 'Prof'], ['2', 'Expert']])}</td><td class="s5-edit">${inp(`skillMisc.${k}`, 'num', 'class="cs-num" aria-label="Misc"')}</td><td class="s5-edit">${ovr(`skills.${k}`, name)}</td><td>${fxb(`skill:${k}`, name)}</td></tr>`,
    ).join('');
    return sec(
      '02',
      'Abilities & skills',
      `<div class="s5-two">
<div><div class="s5-scroll"><table class="cs-t s5-abil"><thead><tr><th></th><th class="s5-base" title="Your rolled or point-buy score: type it here">Base</th><th title="Base + other + choices + effects">Score</th><th>Check</th><th title="Proficient in this saving throw">Prof</th><th>Save</th><th class="s5-edit" title="Any other permanent bonus">Other</th><th class="s5-edit" title="From race, background, Ability Score Improvements and feats">Choices</th><th class="s5-edit" title="Set the save by hand; empty = calculated">Save set</th></tr></thead><tbody>${abil}</tbody></table></div>
<div class="cs-row s5-mini s5-edit">${lab('Save misc', inp('saveMisc', 'num'))}<label class="cs-check">${chk('joat')}<span>Jack of All Trades (half proficiency on other checks)</span></label></div>
<p class="cs-hint" data-dyn="abhint"></p>
<dl class="s5-pass"><div><dt>Passive Perception</dt><dd>${out('passive.perception')}</dd></div><div><dt>Passive Investigation</dt><dd>${out('passive.investigation')}</dd></div><div><dt>Passive Insight</dt><dd>${out('passive.insight')}</dd></div></dl>
<div class="cs-row s5-mini s5-edit">${lab('Passive Perception set', ovr('passive.perception', 'Passive Perception'))}${lab('Passive Investigation set', ovr('passive.investigation', 'Passive Investigation'))}${lab('Passive Insight set', ovr('passive.insight', 'Passive Insight'))}</div></div>
<div><div class="s5-scroll"><table class="cs-t s5-skills"><thead><tr><th>Roll</th><th>Skill</th><th class="s5-edit">Prof</th><th class="s5-edit">Misc</th><th class="s5-edit" title="Set the bonus by hand; empty = calculated">Set</th><th></th></tr></thead><tbody>${skills}</tbody></table></div></div>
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
  ${lab('AC misc', inp(`${c}.acMisc`, 'num'), 's5-edit')}
  ${lab('Initiative', `<output class="s5-bigout" data-o="init" data-sg></output>`)}
  ${lab('Init misc', inp(`${c}.initMisc`, 'num'), 's5-edit')}
  ${lab('Speed (ft)', inp(`${c}.speed`, 'num'))}
</div>
<div class="cs-row s5-hp">
  ${lab('Current HP', inp(`${c}.hp`, 'num', 'class="cs-big"'))}
  ${lab('Max HP', `<output class="s5-bigout" data-o="hpMax"></output>`)}
  ${lab('Temp HP', inp(`${c}.tempHp`, 'num'))}
  ${lab('HP per level bonus', inp(`${c}.hpPerLevel`, 'num'), 's5-edit')}
  <span class="s5-hpq"><input data-hpq inputmode="numeric" placeholder="Amount" aria-label="Damage or healing" /><button type="button" class="cmp-btn" data-hpq-act="dmg">Damage</button><button type="button" class="cmp-btn" data-hpq-act="heal">Heal</button></span>
</div>
<div class="cs-row">
  <div class="s5-hd" data-dyn="hitdice"></div>
  <div class="s5-death" data-dyn="death"></div>
  ${lab('Exhaustion', sel(`${c}.exhaustion`, [0, 1, 2, 3, 4, 5, 6].map((x) => [String(x), String(x)])))}
  <label class="cs-check">${chk(`${c}.inspiration`)}<span>${sh.ruleset === '2024' ? 'Heroic Inspiration' : 'Inspiration'}</span></label>
  <button type="button" class="cmp-btn" data-act="short-rest">Short rest</button>
  <button type="button" class="cmp-btn" data-act="long-rest">Long rest</button>
</div>
<details class="s5-edit s5-adv"><summary>Set a number by hand (overrides the calculation)</summary><div class="cs-row">${lab('AC set by hand', inp(`${c}.acOverride`, 'onum', 'placeholder="auto"'))}${lab('Init set by hand', ovr('init', 'Initiative'))}${lab('Speed set by hand', ovr('speed', 'Speed'))}${lab('Max set by hand', inp(`${c}.hpMaxOverride`, 'onum', 'placeholder="auto"'))}</div><p class="cs-hint">Leave empty to let the sheet work it out. Point at a number in Play mode to see how it is calculated.</p></details>
<div class="s5-turn" role="group" aria-label="This turn"><span class="s5-hd-h">This turn</span>${['Action', 'Bonus action', 'Reaction', 'Movement'].map((x) => `<button type="button" class="s5-turnb${turnUsed.has(x) ? ' is-used' : ''}" data-turn="${x}" aria-pressed="${turnUsed.has(x)}" title="Tap when used; New turn clears">${x}</button>`).join('')}<button type="button" class="s5-linkbtn" data-turn-new>New turn</button></div>
<div data-dyn="res"></div><div data-dyn="slots"></div></div>`,
    );
  };

  const drawAttacks = () => {
    const rows = sh.attacks
      .map(
        (a, i) => `<tr>
  <td>${inp(`attacks.${i}.name`)}</td>
  <td class="s5-edit">${sel(`attacks.${i}.ability`, [['str', 'STR'], ['dex', 'DEX'], ['finesse', 'Finesse'], ['spell', 'Spell'], ['con', 'CON'], ['int', 'INT'], ['wis', 'WIS'], ['cha', 'CHA']])}</td>
  <td class="s5-c s5-edit">${chk(`attacks.${i}.prof`, 'aria-label="Proficient"')}</td>
  <td class="s5-edit">${inp(`attacks.${i}.magic`, 'num', 'class="cs-num" aria-label="Magic bonus"')}</td>
  <td class="s5-roll"><button type="button" class="s5-rollb" data-roll="attacks.${i}.toHit" data-roll-name="${esc(a.name || 'Attack')}" data-dmg="${i}" title="Attack roll: d20 + this; rolls the damage too">${out(`attacks.${i}.toHit`, true)}</button></td>
  <td class="s5-edit">${inp(`attacks.${i}.damage`, 'text', 'placeholder="1d8"')}</td>
  <td class="s5-edit">${inp(`attacks.${i}.type`, 'text', 'placeholder="slashing"')}</td>
  <td class="s5-c s5-edit">${chk(`attacks.${i}.addMod`, 'aria-label="Add ability modifier to damage"')}</td>
  <td class="s5-edit">${inp(`attacks.${i}.extra`, 'text', 'placeholder="2d6 fire" aria-label="Extra damage"')}</td>
  <td class="s5-o">${out(`attacks.${i}.dmg`)}</td>
  <td>${inp(`attacks.${i}.notes`)}</td>
  <td class="s5-tc s5-edit">${tools('attacks', i)}</td>
</tr>`,
      )
      .join('');
    return sec(
      '05',
      'Attacks',
      `<div class="s5-scroll"><table class="cs-t s5-attacks"><thead><tr><th>Name</th><th class="s5-edit">Ability</th><th class="s5-edit">Prof</th><th class="s5-edit">Magic</th><th>To hit</th><th class="s5-edit">Damage</th><th class="s5-edit">Type</th><th class="s5-edit">+Mod</th><th class="s5-edit">Extra</th><th>Damage roll</th><th>Notes</th><th class="s5-edit"></th></tr></thead><tbody>${rows || '<tr><td colspan="12" class="s5-empty">No attacks yet. Weapons added from the Codex add their attack here.</td></tr>'}</tbody></table></div>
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
  <td${sh.classes.length <= 1 ? ' class="s5-edit"' : ''}>${inp(`spells.${i}.cls`, 'text', 'placeholder="Class"')}</td><td${sh.spells[i].notes ? '' : ' class="s5-edit"'}>${inp(`spells.${i}.notes`, 'text', 'placeholder="Notes"')}</td><td class="s5-edit">${del('spells', i)}</td></tr>`,
          )
          .join('')}</tbody></table>`,
      )
      .join('');
    const tal = sh.talents
      .map(
        (f, i) => featRow('talents', i, 'Kind (mutagen, psionic…)', 'Talent'),
      )
      .join('');
    return sec(
      '06',
      'Spells/Talents',
      `<div data-dyn="casting"></div><div data-dyn="slots"></div><div data-dyn="limits"></div>
${lists || `<p class="s5-empty">${d?.casting?.length ?? derive(sh).casting.length ? 'No spells yet. Your class casts spells: pick them from its list with the button below.' : 'Your class doesn’t cast spells, so you can skip this. Special powers that aren’t spells go under Talents.'}</p>`}
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="spell">+ Spell from the Codex</button><button type="button" class="cmp-btn" data-add="spells">+ Custom spell</button></div>
<p class="cs-hint">The tick marks a prepared spell.</p>
<h3 class="s5-lv">Talents</h3>
${tal ? listTools('talents', 'Find a talent') + `<div class="s5-feats${openLists.has('talents') ? ' is-open' : ''}" data-flist="talents">${tal}</div>` : ''}${tal ? '' : '<p class="s5-empty">No talents yet. Talents are special abilities that are not spells: mutagens, blood curses, invocations, psionics and other odd powers.</p>'}
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="option">+ Talent from the Codex</button><button type="button" class="cmp-btn" data-add="talents">+ Custom talent</button><button type="button" class="cmp-btn s5-edit" data-add="talents" data-heading>+ Heading</button></div>`,
    );
  };

  /** One feature or talent: a dense line (name · source · uses) with its rules text under it; headings group rows (as on the 3.5 sheet). */
  const featRow = (list: 'features' | 'talents', i: number, srcPh: string, what: string, shown?: { source?: string; dupe?: boolean }) => {
    const f = sh[list][i] as Feature & { slug?: string };
    if (f.heading)
      return `<div class="s5-feat is-heading" data-frow><div class="s5-feat-h"><b class="s5-fname s5-playonly">${esc(f.name || 'Heading')}</b><span class="s5-edit s5-fname">${inp(`${list}.${i}.name`, 'text', 'placeholder="Heading" aria-label="Heading"')}</span>${tools(list, i)}</div></div>`;
    const name = f.slug ? link('option', f.slug, f.name) : esc(f.name || `Unnamed ${what.toLowerCase()}`);
    const uses = fml(f.uses);
    const src = shown?.source ?? f.source;
    return `<div class="s5-feat${openRows.has(`${list}.${i}`) ? ' is-open' : ''}${shown?.dupe ? ' s5-dupe' : ''}" data-frow="${list}.${i}">
  <div class="s5-feat-h s5-playonly"><b class="s5-fname">${name}</b>${src ? `<small class="s5-fsrc">${esc(src)}</small>` : ''}${uses ? `<span class="s5-fuses">${esc(uses)}</span>` : ''}</div>
  <div class="s5-feat-e s5-edit">${f.slug ? `<span class="s5-fname">${name}</span>` : inp(`${list}.${i}.name`, 'text', `class="s5-fname" aria-label="${what}" placeholder="${what}"`)}${inp(`${list}.${i}.source`, 'text', `placeholder="${esc(srcPh)}" aria-label="Source"`)}${inp(`${list}.${i}.uses`, 'text', 'placeholder="Uses, e.g. [[pb]]/long rest" aria-label="Uses"')}${tools(list, i)}</div>
  ${rtext(`${list}.${i}.text`)}
</div>`;
  };
  /** Find box and Expand all over a feature list. */
  const listTools = (list: string, ph: string) =>
    `<div class="s5-ltools"><label class="cs-filter s5-ffind"><input type="search" data-ffind="${list}" placeholder="${esc(ph)}" aria-label="${esc(ph)}" autocomplete="off" /></label><button type="button" class="s5-linkbtn s5-playonly" data-fexpand="${list}" aria-pressed="${openLists.has(list)}">${openLists.has(list) ? 'Collapse all' : 'Expand all'}</button></div>`;

  const drawFeatures = () => {
    // Grouped by where each feature came from (class, subclass, race, background, feats); a sheet with its own headings keeps its order.
    const groups = groupFeatures(sh);
    const rows = groups
      ? groups
          .map(
            (g) => `<div class="s5-feat is-heading s5-fgroup${g.sub ? ' is-sub' : ''}"><div class="s5-feat-h"><b class="s5-fname">${esc(g.title)}</b></div></div>${g.rows
              .map((r) => featRow('features', r.i, 'Source', 'Feature', { source: r.source }) + r.hidden.map((j) => featRow('features', j, 'Source', 'Feature', { dupe: true })).join(''))
              .join('')}`,
          )
          .join('')
      : sh.features.map((f, i) => featRow('features', i, 'Source', 'Feature')).join('');
    return sec(
      '07',
      'Features & traits',
      `${rows ? listTools('features', 'Find a feature or trait') + `<div class="s5-feats${openLists.has('features') ? ' is-open' : ''}" data-flist="features">${rows}</div>` : ''}${rows ? '' : `<p class="s5-empty">No features yet. Your race, background and classes give features; ${sh.classes.length || sh.species.name ? '<button type="button" class="cmp-btn cs-primary" data-act="features">Add my class &amp; race features</button>' : 'choose a race and class first.'}</p>`}
<div class="cs-adds"><button type="button" class="cmp-btn cs-primary" data-pick="feat">+ Feat from the Codex</button><button type="button" class="cmp-btn" data-add="features">+ Feature</button><button type="button" class="cmp-btn s5-edit" data-add="features" data-heading>+ Heading</button></div>
${drawChoices()}
${sh.masteries.length || (rulesCache && masteryMax(sh, rulesCache.classes)) ? `<p class="s5-mline"><b>Weapon Mastery:</b> ${sh.masteries.length ? esc(sh.masteries.map((m) => { const w = rulesCache?.equipment.find((e: any) => e.rs === '2024' && e.name === m); return w?.mastery ? `${m} (${w.mastery})` : m; }).join(', ')) : 'none chosen yet'} <button type="button" class="cmp-btn" data-act="mastery">Choose</button></p>` : ''}
<div class="s5-profs">${lab('Armor', area('profs.armor', 2))}${lab('Weapons', area('profs.weapons', 2))}${lab('Tools', area('profs.tools', 2))}${lab('Languages', area('profs.languages', 2))}<button type="button" class="cmp-btn s5-edit" data-act="langs">Choose languages</button></div>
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

  // What a list of modifiers does, in words ("AC +1, all saves +1, advantage on Stealth").
  const fxText = (mods: EffMod[]) =>
    mods
      .map((m) => {
        const t = (FX_TARGETS.find(([k]) => k === m.target)?.[1] ?? m.target).replace(/ score$/, '');
        return m.kind === 'bonus' ? `${t} ${signed(m.value)}` : m.kind === 'set' ? `${t} ${m.value}` : `${m.kind === 'adv' ? 'advantage' : 'disadvantage'} on ${t}`;
      })
      .join(', ');
  const GROUPS: [string, string, Item['kind'][]][] = [
    ['Weapons', 'Wielded', ['weapon']], ['Armor & shields', 'Worn', ['armor', 'shield']], ['Magic items', 'Worn', ['magic']], ['Gear, tools & supplies', 'Packed', ['gear']],
  ];
  const drawGear = () => {
    /** Edit mode: the weapon's attack numbers right on the item (its rows in Attacks, matched by name). */
    const atkEdit = (it: Item) => {
      const idx = sh.attacks.map((a, j) => (a.name && a.name === it.name ? j : -1)).filter((j) => j >= 0);
      if (!idx.length) return '';
      return idx
        .map((j) => `<div class="s5-edit s5-iatk"><span class="s5-iatk-h">Attack${idx.length > 1 ? ` ${idx.indexOf(j) + 1}` : ''}: <output data-o="attacks.${j}.toHit" data-sg></output> to hit · <output data-o="attacks.${j}.dmg"></output></span>
${lab('Damage dice', inp(`attacks.${j}.damage`, 'text', 'placeholder="1d8"'))}${lab('Damage type', inp(`attacks.${j}.type`, 'text', 'placeholder="slashing"'))}${lab('Magic +hit/+dmg', inp(`attacks.${j}.magic`, 'num', 'class="cs-num"'))}${lab('Other +hit', inp(`attacks.${j}.misc`, 'num', 'class="cs-num"'))}${lab('Extra damage', inp(`attacks.${j}.extra`, 'text', 'placeholder="2d6 fire"'))}${lab('Properties, range', inp(`attacks.${j}.notes`, 'text', 'placeholder="Finesse, light, 20/60 ft"'))}</div>`)
        .join('');
    };
    const row = (it: Item, i: number, use: string) => {
      const active = it.equipped && (!it.attune || it.attuned);
      const mods = it.mods
        .map((m, j) => `<div class="s5-fxmod">${sel(`inventory.${i}.mods.${j}.target`, FX_TARGETS)}${sel(`inventory.${i}.mods.${j}.kind`, FX_KINDS)}${m.kind === 'bonus' || m.kind === 'set' ? inp(`inventory.${i}.mods.${j}.value`, 'num', 'class="cs-num" aria-label="Value"') : ''}<button type="button" class="cmp-btn s5-x" data-delimod="${i}.${j}" aria-label="Remove effect">×</button></div>`)
        .join('');
      return `<tr class="${active && it.mods.length ? 'is-active' : ''}">
  <td class="s5-c"><label class="s5-use">${chk(`inventory.${i}.equipped`, `aria-label="${use}"`)}<span>${use}</span></label></td>
  <td class="s5-itemc"><span class="s5-iname s5-playonly">${it.slug ? link(it.kind === 'magic' ? 'magic' : 'equipment', it.slug, it.name) : esc(it.name || 'Unnamed item')}</span><span class="s5-edit">${inp(`inventory.${i}.name`, 'text', `placeholder="Item name" aria-label="Item name" data-oldname="${esc(it.name)}"`)}</span>
    ${it.mods.length ? `<span class="s5-ifx${active ? '' : ' is-off'}" title="${active ? 'Applies now' : it.attune && !it.attuned ? 'Applies once attuned and worn' : 'Applies while worn'}">${esc(fxText(it.mods))}</span>` : ''}
    ${it.kind === 'armor' || it.kind === 'shield' ? `<span class="s5-iac">AC ${esc(it.ac || (it.kind === 'shield' ? '+2' : '—'))}${it.acBonus ? ` ${signed(it.acBonus)}` : ''}</span>` : ''}
    <details class="s5-edit s5-idet" data-idet="${i}"${openItems.has(i) ? ' open' : ''}><summary>Details, effects${it.kind === 'weapon' || it.kind === 'magic' ? ', attack' : ''}${it.kind === 'armor' || it.kind === 'shield' ? ', AC' : ''}</summary>
    ${it.slug ? `<small class="s5-src">Your copy of ${link(it.kind === 'magic' ? 'magic' : 'equipment', it.slug, 'the Codex entry')}: edit anything; the Codex stays as it is.</small>` : ''}
    <div class="s5-imods">${mods}<div class="s5-fx-f">${it.kind === 'armor' || it.kind === 'shield' ? lab('Base AC', inp(`inventory.${i}.ac`, 'text', 'placeholder="14 + Dex (max 2)"')) + lab('Magic +AC', inp(`inventory.${i}.acBonus`, 'num', 'class="cs-num"')) : ''}<button type="button" class="cmp-btn" data-addimod="${i}">+ Effect</button>${it.kind === 'weapon' || it.kind === 'magic' ? `<button type="button" class="cmp-btn" data-mkatk="${i}">${sh.attacks.some((a) => a.name === it.name) ? '+ Another attack' : '+ Use as attack'}</button>` : ''}<label class="cs-check">${chk(`inventory.${i}.attune`)}<span>Needs attunement</span></label>${sel(`inventory.${i}.kind`, [['gear', 'Gear'], ['weapon', 'Weapon'], ['armor', 'Armor'], ['shield', 'Shield'], ['magic', 'Magic item']])}</div></div>
    ${atkEdit(it)}
    <div class="s5-idesc">${lab('Description, notes, enchantments', area(`inventory.${i}.notes`, 2))}${lab('Cost', inp(`inventory.${i}.cost`, 'text', 'placeholder="15 gp"'))}</div></details>
    ${it.notes ? `<div class="s5-inote s5-playonly">${highlightRules(fml(it.notes), { rs: sh.ruleset, seen: new Set() })}</div>` : ''}</td>
  <td class="s5-c">${it.attune ? `<label class="s5-use">${chk(`inventory.${i}.attuned`, 'aria-label="Attuned"')}<span>Attuned</span></label>` : ''}</td>
  <td>${inp(`inventory.${i}.qty`, 'num', 'class="cs-num" aria-label="Quantity"')}</td>
  <td>${inp(`inventory.${i}.weight`, 'num', 'class="cs-num" aria-label="Weight each (lb)"')}</td>
  <td class="s5-edit s5-tc">${tools('inventory', i)}</td>
</tr>`;
    };
    const groups = GROUPS.map(([title, use, kinds]) => {
      const rows = sh.inventory.map((it, i) => (kinds.includes(it.kind) ? row(it, i, use) : '')).join('');
      return rows ? `<h3 class="s5-lv">${esc(title)}</h3><div class="s5-scroll"><table class="cs-t s5-inv"><thead><tr><th>Use</th><th>Item</th><th>Attune</th><th>Qty</th><th>Lb</th><th class="s5-edit"></th></tr></thead><tbody>${rows}</tbody></table></div>` : '';
    }).join('');
    return sec(
      '08',
      'Equipment',
      `<div class="cs-adds s5-gear-adds"><button type="button" class="cmp-btn${sh.inventory.length ? '' : ' cs-primary'}" data-act="kit">Starting equipment</button><button type="button" class="cmp-btn${sh.inventory.length ? ' cs-primary' : ''}" data-act="add-items">+ Add items</button><button type="button" class="cmp-btn" data-add="inventory">+ Custom item</button></div>
${groups || '<p class="s5-empty">Nothing carried yet. <b>Starting equipment</b> gives the kit your class and background list (or the gold instead).</p>'}
<div class="cs-row s5-money">${(['cp', 'sp', 'ep', 'gp', 'pp'] as const).map((k) => lab(k.toUpperCase(), inp(`money.${k}`, 'num'), `cs-coin cs-coin-${k}`)).join('')}
  ${lab('Carried (lb)', `<output data-o="carry.weight"></output>`)}${lab('Capacity (lb)', `<output data-o="carry.capacity"></output>`)}${lab('Attuned', `<output data-o-att></output>`)}</div>
<p class="cs-hint">Tick Worn/Wielded for what the character has on: worn armour and shield set the armour class, and an item’s effects apply while it is worn (and attuned, if it needs attunement). Magic items from the Codex come with the effects the sheet can count.</p>`,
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
  <div class="s5-fx-h"><label class="cs-check">${chk(`effects.${i}.on`, 'aria-label="Active"')}<span>On</span></label>${inp(`effects.${i}.name`, 'text', 'class="s5-fname" placeholder="Effect name" aria-label="Effect"')}${sel(`effects.${i}.until`, [['', 'Until removed'], ['short', 'Until a rest'], ['long', 'Until a long rest']])}${del('effects', i)}</div>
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
      `${rows || '<p class="s5-empty">No effects. Add one for a spell, item, mutagen or condition, or press ± next to any number.</p>'}
${sh.inventory.some((i) => i.mods.length) ? `<h3 class="s5-lv">From items</h3><ul class="s5-itemfx">${sh.inventory.filter((i) => i.mods.length).map((i) => { const on = i.equipped && (!i.attune || i.attuned); return `<li class="${on ? '' : 'is-off'}"><b>${esc(i.name)}</b> ${esc(fxText(i.mods))} <small>${on ? 'applies now' : i.attune && !i.attuned ? 'needs attunement (Gear tab)' : 'not worn (Gear tab)'}</small></li>`; }).join('')}</ul>` : ''}
<div class="cs-adds s5-gear-adds"><button type="button" class="cmp-btn cs-primary" data-add="effects">+ Temporary effect</button>${mut}${sh.effects.length ? '<button type="button" class="cmp-btn" data-fx-endall>End all effects</button>' : ''}</div>
<p class="cs-hint">Effects are temporary changes (spells, potions, mutagens, conditions); they never change the base scores. A rest ends the effects set to end on it. Switched-on effects change the numbers they target. A changed number is outlined; ▲ marks advantage, ▼ disadvantage. Hover it for the effects behind it.</p>`,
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
    root.querySelectorAll<HTMLOutputElement>('[data-o]').forEach((o) => {
      const v = getAt(d, o.dataset.o!);
      o.textContent = v == null ? '' : o.hasAttribute('data-sg') && typeof v === 'number' ? signed(v) : String(v);
    });
    const q = (s: string) => root.querySelector<HTMLElement>(s);
    const setT = (s: string, t: string) => root.querySelectorAll<HTMLElement>(s).forEach((e) => (e.textContent = t));
    setT('[data-o-name]', sh.header.name || 'Unnamed character');
    setT('[data-o-line]', [
      sh.species.name, sh.classes.filter((c) => c.levels > 0).map((c) => `${c.name || 'Class'}${c.subclass ? ` (${c.subclass})` : ''} ${c.levels}`).join(' / '),
      sh.background.name,
    ].filter(Boolean).join(' · '));
    setT('[data-o-speed2]', `${d.speed} ft`);
    root.querySelectorAll<HTMLElement>('[data-o-speed2]').forEach((e) => markFx(e, 'speed'));
    root.querySelectorAll<HTMLElement>('[data-o]').forEach((o) => markFx(o, o.dataset.o!));
    root.querySelectorAll<HTMLElement>('[data-o]').forEach((o) => o.classList.toggle('is-typed', o.dataset.o! in d.typed));
    setT('[data-o-dc2]', d.casting.length ? [...new Set(d.casting.map((c) => c.dc))].join(' / ') : '—');
    hero();
    const att = q('[data-o-att]');
    if (att) att.textContent = `${sh.inventory.filter((i) => i.attuned).length}/3`;
    form.querySelector<HTMLInputElement>('[data-f="combat.hp"]')?.classList.toggle('is-bad', sh.combat.hp > d.hpMax + 0 && sh.combat.hpMaxOverride === null && d.hpMax > 0);

    dyn('notes', d.notes, () => d.notes.map((n) => `<li class="is-warn">${esc(n)}</li>`).join(''));
    dyn('hitdice', [d.hitDice, sh.combat.hitDiceSpent], () =>
      d.hitDice.map((h) => pips(`combat.hitDiceSpent.d${h.die}`, h.total, `Hit dice d${h.die}`, 'spend on a short rest')).join(''),
    );
    // What to do next: the first unfinished setup step, with the button that does it (hidden once done or dismissed).
    // What is left to build: every open choice and every rule broken, each with the button that fixes it.
    // Shown above the hero, counted on the tabs and on each section's heading; gone when the sheet is complete.
    const btn = (label: string, attrs: string, primary = true) => `<button type="button" class="cmp-btn${primary ? ' cs-primary' : ''}" ${attrs}>${esc(label)}</button>`;
    const go = (tab: string, focus = '') => `data-next-go="${tab}"${focus ? ` data-next-focus="${focus}"` : ''}`;
    type Left = { tab: string; sec: string; text: string; fix: string; warn?: boolean };
    const left: Left[] = [];
    if (!sh.header.name.trim()) left.push({ tab: 'build', sec: 'Identity', text: 'Name your character.', fix: btn('Type a name', go('build', 'header.name')) });
    if (ABILITIES.every((a) => sh.abilities[a].base === 10)) left.push({ tab: 'abilities', sec: 'Abilities & skills', text: 'Type your six ability scores: rolled, point buy, or the standard array 15, 14, 13, 12, 10, 8.', fix: btn('Enter scores', go('abilities', 'abilities.str.base')) });
    if (!sh.species.name) left.push({ tab: 'build', sec: 'Identity', text: 'Choose a race: it gives speed, senses, traits and often skills or languages.', fix: btn('Choose a race', 'data-pick="species"') });
    if (!sh.background.name) left.push({ tab: 'build', sec: 'Identity', text: `Choose a background: it gives two skills and a tool or language${sh.ruleset === '2024' ? ', plus ability increases and a feat' : ''}.`, fix: btn('Choose a background', 'data-pick="background"') });
    if (!sh.classes.length) left.push({ tab: 'build', sec: 'Classes', text: 'Choose a class: it sets your hit points, proficiencies and features.', fix: btn('Choose a class', 'data-pick="class"') });
    if (rulesCache) {
      const R = rulesCache;
      sh.classes.forEach((c, i) => {
        if (!c.slug || c.subclass.trim()) return;
        // The class's own subclass level; the earliest subclass feature only when the class doesn't say
        // (some subclasses list early bonus features, e.g. Oath of the Ebon Blade).
        const own = Number((R.classes.find((x) => x.slug === c.slug) as any)?.subclass_level);
        const at = own > 0 ? own : Math.min(...R.subclasses.filter((x) => x.cls === c.slug).map((x) => Math.min(...x.features.map((f: { l: number }) => f.l), 99)));
        if (Number.isFinite(at) && at < 99 && c.levels >= at) left.push({ tab: 'build', sec: 'Classes', text: `${c.name}: choose a subclass (from level ${at}).`, fix: btn('Choose subclass', go('build', `classes.${i}.subclass`)) });
      });
      for (const l of optionLimits(sh, R.options ?? [])) {
        if (l.have < l.max) left.push({ tab: 'spells', sec: 'Spells/Talents', text: `${l.cls}: ${l.max - l.have} ${l.max - l.have === 1 ? l.label.replace(/s$/, '') : l.label} left to pick.`, fix: btn('Pick them', 'data-pick="option"') });
        if (l.have > l.max) left.push({ tab: 'spells', sec: 'Spells/Talents', warn: true, text: `${l.cls}: ${l.have} ${l.label}, but you can know ${l.max}. Remove ${l.have - l.max}.`, fix: btn('Go to talents', go('spells'), false) });
      }
      for (const l of spellLimits(sh, R.classes)) {
        const what = l.mode === 'known' ? 'spells known' : 'prepared spells';
        if (l.cantrips != null && l.haveCantrips < l.cantrips) left.push({ tab: 'spells', sec: 'Spells/Talents', text: `${l.cls}: ${l.cantrips - l.haveCantrips} cantrip${l.cantrips - l.haveCantrips > 1 ? 's' : ''} left to pick.`, fix: btn('Pick cantrips', 'data-pick="spell"') });
        if (l.leveled != null && l.haveLeveled < l.leveled) left.push({ tab: 'spells', sec: 'Spells/Talents', text: `${l.cls}: ${l.leveled - l.haveLeveled} ${l.leveled - l.haveLeveled === 1 ? what.replace('spells', 'spell') : what} left to pick.`, fix: btn('Pick spells', 'data-pick="spell"') });
        if (l.cantrips != null && l.haveCantrips > l.cantrips) left.push({ tab: 'spells', sec: 'Spells/Talents', warn: true, text: `${l.cls}: ${l.haveCantrips} cantrips, but you can know ${l.cantrips}. Remove ${l.haveCantrips - l.cantrips}.`, fix: btn('Go to spells', go('spells'), false) });
        if (l.leveled != null && l.haveLeveled > l.leveled) left.push({ tab: 'spells', sec: 'Spells/Talents', warn: true, text: `${l.cls}: ${l.haveLeveled} ${what}, but you can have ${l.leveled}. ${l.mode === 'known' ? 'Remove' : 'Untick'} ${l.haveLeveled - l.leveled}.`, fix: btn('Go to spells', go('spells'), false) });
      }
    }
    if (sh.classes.length && !sh.inventory.length && !Object.values(sh.money).some(Boolean)) left.push({ tab: 'gear', sec: 'Equipment', text: 'Take your starting equipment: your class and background each give a kit, or gold to buy your own.', fix: btn('Starting equipment', 'data-act="kit"') });
    if (rulesCache && sh.classes.length) {
      const R = rulesCache;
      // 2024 Fighting Style (a feat) and Weapon Mastery: choices the level-up can't finish on its own.
      const fs = fightingStyles(sh, R.feats);
      if (fs.want > fs.have) left.push({ tab: 'features', sec: 'Features & traits', text: `Choose ${fs.want - fs.have === 1 ? 'a Fighting Style' : `${fs.want - fs.have} Fighting Styles`} (a feat: Defense or Great Weapon Fighting suit most).`, fix: btn('Choose a style', 'data-act="fstyle"') });
      const mm = masteryMax(sh, R.classes);
      if (mm && sh.masteries.length < mm) left.push({ tab: 'features', sec: 'Features & traits', text: `Weapon Mastery: choose ${mm - sh.masteries.length} kind${mm - sh.masteries.length === 1 ? '' : 's'} of weapon to master (usually the ones you carry).`, fix: btn('Choose weapons', 'data-act="mastery"') });
      if (mm && sh.masteries.length > mm) left.push({ tab: 'features', sec: 'Features & traits', warn: true, text: `Weapon Mastery: ${sh.masteries.length} weapons, but you can master ${mm}.`, fix: btn('Change', 'data-act="mastery"', false) });
    }
    if (rulesCache && (sh.species.name || sh.background.name)) {
      const R = rulesCache;
      const race = R.species.find((x) => x.slug === sh.species.slug);
      const bg = R.backgrounds.find((x) => x.slug === sh.background.slug);
      const want = languagesWanted(sh, raceLanguages(race, R), bg?.languages);
      const have = knownLanguages(sh).length;
      if (want != null && have < want) left.push({ tab: 'features', sec: 'Features & traits', text: `Languages: choose ${want - have} more${sh.ruleset === '2024' && !have ? (want > 3 ? ' (Common plus two, and what your class or background teaches)' : ' (everyone knows Common plus two)') : ''}.`, fix: btn('Choose languages', 'data-act="langs"') });
      else if (want == null && !have && sh.species.name) left.push({ tab: 'features', sec: 'Features & traits', text: 'Add the languages you know (your race’s page lists them).', fix: btn('Choose languages', 'data-act="langs"') });
    }
    const attN = sh.inventory.filter((i) => i.attuned).length;
    if (attN > 3) left.push({ tab: 'gear', sec: 'Equipment', warn: true, text: `${attN} items attuned, but the limit is 3. Untick Attuned on ${attN - 3}.`, fix: btn('Go to equipment', go('gear'), false) });
    for (const n of sh.classes.length ? armorProblems(sh, d.granted.profs.armor) : [])
      left.push({ tab: 'gear', sec: 'Equipment', warn: true, text: sh.ruleset === '2024' && sh.inventory.find((i) => i.name === n)?.kind === 'shield'
        ? `You aren’t trained with ${n}: you get no AC from it (the sheet still counts it). Untick Worn, or add the training on the Features tab.`
        : `You aren’t trained with ${n}: while you wear it you have Disadvantage on Strength and Dexterity rolls and can’t cast spells. Untick Worn, or add the training on the Features tab.`, fix: btn('Go to equipment', go('gear'), false) });
    if (d.hpMax > 0 && sh.combat.hp > d.hpMax && sh.combat.hpMaxOverride === null) left.push({ tab: 'combat', sec: 'Combat', warn: true, text: `Current HP ${sh.combat.hp} is above your maximum ${d.hpMax}.`, fix: btn(`Set to ${d.hpMax}`, 'data-fix-hp', false) });
    for (const c of sh.classes) {
      if (sh.classes.length < 2 || !rulesCache) break;
      const rc = rulesCache.classes.find((x) => x.slug === c.slug) as any;
      const mc = rc?.build?.mc;
      if (!mc?.req?.length) continue;
      const ok = mc.any ? mc.req.some(([a, m]: [Ab, number]) => d.scores[a] >= m) : mc.req.every(([a, m]: [Ab, number]) => d.scores[a] >= m);
      if (!ok) left.push({ tab: 'abilities', sec: 'Abilities & skills', warn: true, text: `Multiclassing ${c.name} needs ${mc.req.map(([a, m]: [Ab, number]) => `${AB_NAME[a]} ${m}`).join(mc.any ? ' or ' : ' and ')}. Your scores don’t meet it (ask your DM, or fix the scores).`, fix: btn('Check scores', go('abilities'), false) });
    }
    for (const n of d.notes) if (/more than your capacity/.test(n)) left.push({ tab: 'gear', sec: 'Equipment', warn: true, text: n, fix: btn('Go to equipment', go('gear'), false) });
    let hidden = false;
    try { hidden = localStorage.getItem(`cs5-next:${id}`) === '0'; } catch { /* private mode */ }
    const todoN = left.filter((x) => !x.warn).length, warnN = left.length - todoN;
    const nsig = JSON.stringify([left.map((x) => x.text), hidden, readonly]);
    if (nsig !== nextSig) {
      nextSig = nsig;
      nextEl.innerHTML = !left.length || readonly
        ? ''
        : hidden
        ? `<span class="s5-next-t">${todoN ? `<b>${todoN}</b> thing${todoN > 1 ? 's' : ''} left to build` : ''}${todoN && warnN ? ' · ' : ''}${warnN ? `<b>${warnN}</b> to check` : ''}</span><button type="button" class="s5-linkbtn" data-next-show>Show</button>`
        : `<div class="s5-next-h"><b>${todoN ? 'To finish this character' : 'Check these'}</b>${todoN && warnN ? ` <small>${todoN} to do · ${warnN} to check</small>` : ''}<button type="button" class="s5-linkbtn" data-next-hide>Hide</button></div><ol class="s5-left">${left
            .map((x) => `<li class="${x.warn ? 'is-warn' : ''}"><span>${x.warn ? '<b>Check:</b> ' : ''}${esc(x.text)}</span>${x.fix}</li>`)
            .join('')}</ol>${sh.classes.length ? '' : '<p class="cs-hint">Or let the <button type="button" class="s5-linkbtn" data-act="guide">step-by-step guide</button> walk you through it.</p>'}`;
      // Markers: how many open items each tab and each section has.
      const per = (k: keyof Left) => left.reduce((m, x) => m.set(x[k] as string, (m.get(x[k] as string) ?? 0) + 1), new Map<string, number>());
      const byTab = per('tab'), bySec = per('sec');
      root.querySelectorAll<HTMLElement>('[data-tab-link]').forEach((a) => {
        a.querySelector('.s5-tbadge')?.remove();
        const n = byTab.get(a.dataset.tabLink!);
        if (n) a.insertAdjacentHTML('beforeend', `<b class="s5-tbadge" title="${n} open on this tab">${n}</b>`);
      });
      form.querySelectorAll<HTMLElement>('section[data-sec]').forEach((sct) => {
        sct.querySelector('.s5-sbadge')?.remove();
        const n = bySec.get(sct.dataset.sec!);
        if (n) sct.querySelector('h2')?.insertAdjacentHTML('beforeend', `<span class="s5-sbadge">${n} left</span>`);
      });
    }
    dyn('death', [sh.combat.deathOk, sh.combat.deathFail], () => pips('combat.deathOk', 3, 'Death saves ✓', '', true) + pips('combat.deathFail', 3, 'Death saves ✗', '', true));
    dyn('casting', [d.casting, d.pact, d.casterLevel, d.multiclassSlots], () =>
      d.casting.length
        ? `<table class="cs-t s5-cast"><thead><tr><th>Class</th><th>Ability</th><th>Save DC</th><th>Attack</th></tr></thead><tbody>${d.casting
            .map((c) => `<tr><td>${esc(c.cls)}</td><td>${c.ability.toUpperCase()}</td><td class="s5-o s5-big">${c.dc}</td><td class="s5-o s5-big">${signed(c.attack)}</td></tr>`)
            .join('')}</tbody></table>${d.multiclassSlots ? `<p class="cs-hint">Multiclass spellcaster level ${d.casterLevel}.</p>` : ''}`
        : '<p class="s5-empty">No spellcasting class. Set a class’s Spellcasting column, or choose an Eldritch Knight or Arcane Trickster subclass.</p>',
    );
    dyn('slots', [d.slots, d.pact, sh.slotsUsed, sh.pactUsed], () => {
      const cells = d.slots
        .map((n, i) => (n ? pips(`slotsUsed.${i}`, n, `${ord(i + 1)} level`, 'long rest') : ''))
        .join('');
      const pact = d.pact ? pips('pactUsed', d.pact.slots, `Pact slots (${ord(d.pact.level)})`, 'short rest') : '';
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
      dyn('res', [res.map((r) => [r.key, r.value, r.max, r.names]), sh.resUsed], () =>
        res.length
          ? `<div class="s5-res"><span class="s5-hd-h">Class resources</span>${res
              .map((r) =>
                r.max && r.max <= 20
                  ? pips(`resUsed.${r.key}`, r.max, r.label, r.rest ? `${r.rest} rest` : '')
                  : r.max
                  ? `<label class="cs-hf s5-slot">${inp(`resUsed.${r.key}`, 'num', `placeholder="0" aria-label="${esc(r.label)} used"`)}<span>${esc(r.label)}: used of ${r.max}${r.rest ? ` · ${r.rest} rest` : ''}</span></label>`
                  : `<span class="cs-hf s5-resv"><b>${esc(r.value)}</b><span>${esc(r.label)}</span>${r.names ? `<small class="s5-resn">${r.names.length ? esc(r.names.join(', ')) : 'none picked yet'}</small>` : ''}</span>`,
              )
              .join('')}</div>`
          : '',
      );
    }
  }

  // A block redrawn only when what it shows changes (so typing into it keeps focus).
  /** The hero's parts that are not plain numbers: hit point bar, portrait, tags, save proficiency dots. */
  function hero() {
    const c = sh.combat;
    const max = Math.max(1, d.hpMax);
    const now = heroEl.querySelector('[data-hp-now]');
    if (!now) return;
    now.textContent = String(c.hp);
    heroEl.querySelector('[data-hp-max]')!.textContent = String(d.hpMax);
    const bar = heroEl.querySelector<HTMLElement>('[data-hp-bar]')!;
    const pct = Math.max(0, Math.min(100, (c.hp / max) * 100));
    bar.style.setProperty('--hp', `${pct}%`);
    bar.style.setProperty('--tmp', `${Math.min(100 - pct, (c.tempHp / max) * 100)}%`);
    bar.dataset.state = c.hp <= 0 ? 'down' : pct <= 25 ? 'low' : pct < 100 ? 'hurt' : 'ok';
    bar.setAttribute('aria-valuenow', String(c.hp));
    bar.setAttribute('aria-valuemax', String(d.hpMax));
    const sub = [c.tempHp ? `<span class="is-tmp">+${c.tempHp} temp</span>` : '', c.hp <= 0 && d.hpMax > 0 && d.level > 0 ? `<span class="is-down">Down · death saves ✓${c.deathOk} ✗${c.deathFail}</span>` : '', c.exhaustion ? `<span>Exhaustion ${c.exhaustion}</span>` : '',
      ...d.hitDice.map((h) => `<span>d${h.die} ${h.total - h.spent}/${h.total}</span>`)].filter(Boolean);
    const subEl = heroEl.querySelector<HTMLElement>('[data-hp-sub]')!;
    subEl.innerHTML = sub.join('');
    subEl.hidden = !sub.length;
    const p = heroEl.querySelector<HTMLElement>('[data-portrait]')!;
    p.style.backgroundImage = sh.header.portrait ? `url("${sh.header.portrait.replace(/["\\\n]/g, '')}")` : '';
    p.classList.toggle('has-img', !!sh.header.portrait);
    for (const a of ABILITIES) {
      heroEl.querySelector(`[data-save-prof="${a}"]`)?.classList.toggle('is-on', !!(sh.saves[a] || d.granted.saves[a]));
      const tile = heroEl.querySelector(`[data-ab="${a}"]`);
      const f = d.fx[a];
      tile?.classList.toggle('is-boosted', !!f && (f.bonus > 0 || f.set > 0));
      tile?.classList.toggle('is-drained', !!f && f.bonus < 0);
    }
    const fx = [
      ...sh.effects.map((e, i) => [e, i] as const).filter(([e]) => e.on && e.mods.length).map(([e, i]) => [e.name || 'Effect', e.until === 'long' ? 'Temp · long rest' : e.until === 'short' ? 'Temp · rest' : 'Temp', i] as const),
      ...sh.inventory.filter((i) => i.mods.length && i.equipped && (!i.attune || i.attuned)).map((i) => [i.name, 'Item', -1] as const),
    ];
    const tags = [
      `<li title="Proficiency bonus: added to everything you are proficient in"><small>Proficiency</small>${signed(d.pb)}</li>`,
      sh.combat.inspiration ? `<li class="is-gold"><small>Inspiration</small>★</li>` : '',
      ...fx.map(([n, k, i]) => `<li class="is-gold s5-fxtag"><small>${k}</small>${esc(n)}${i >= 0 && !readonly ? `<button type="button" class="s5-fxend" data-fx-end="${i}" title="End this effect" aria-label="End ${esc(n)}">×</button>` : ''}</li>`),
    ];
    heroEl.querySelector('[data-hero-tags]')!.innerHTML = tags.join('');
  }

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
    const els = form.querySelectorAll<HTMLElement>(`[data-dyn="${name}"]`);
    if (!els.length) return;
    const s = JSON.stringify(sig);
    if (dynSig.get(name) === s) return;
    dynSig.set(name, s);
    const h = html();
    els.forEach((el) => (el.innerHTML = h));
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
    return parts.length ? `Ability bonuses not applied yet (choose the race or background again to apply them, or enter them in Bonus). ${parts.join('. ')}.` : '';
  }

  // ------------------------------------------------------------------------------------------ saving
  // ------------------------------------------------------------------ undo / redo (this visit's edits)
  const undoStack: string[] = [];
  const redoStack: string[] = [];
  let snap = '';
  let snapAt = 0;
  const undoBtn = root.querySelector<HTMLButtonElement>('[data-act="undo"]');
  const redoBtn = root.querySelector<HTMLButtonElement>('[data-act="redo"]');
  const syncUndo = () => {
    if (undoBtn) undoBtn.disabled = !undoStack.length || readonly;
    if (redoBtn) redoBtn.disabled = !redoStack.length || readonly;
  };
  /** Records the state before a change; typing in one field within a second counts as one change. */
  const record = () => {
    const now = JSON.stringify(sh);
    if (now === snap) return;
    if (snap && Date.now() - snapAt > 1000) {
      undoStack.push(snap);
      if (undoStack.length > 60) undoStack.shift();
      redoStack.length = 0;
    }
    snap = now;
    snapAt = Date.now();
    syncUndo();
  };
  const resetUndo = () => {
    undoStack.length = redoStack.length = 0;
    snap = JSON.stringify(sh);
    snapAt = 0;
    syncUndo();
  };
  function stepUndo(back: boolean) {
    if (readonly) return;
    const from = back ? undoStack : redoStack;
    const to = back ? redoStack : undoStack;
    const prev = from.pop();
    if (!prev) return;
    to.push(JSON.stringify(sh));
    sh = normalize(JSON.parse(prev));
    snap = prev;
    snapAt = 0;
    dirty = true;
    root.classList.add('is-dirty');
    keepDraft();
    status(back ? 'Undone. Not saved yet' : 'Redone. Not saved yet');
    draw();
    clearTimeout(timer);
    timer = window.setTimeout(save, 1200);
    syncUndo();
  }
  document.addEventListener('keydown', (e) => {
    if (!document.body.contains(root) || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable], dialog[open]')) return; // the field's own undo
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) (e.preventDefault(), stepUndo(true));
    else if (k === 'y' || (k === 'z' && e.shiftKey)) (e.preventDefault(), stepUndo(false));
  });

  function changed(redraw = false) {
    if (readonly) return;
    record();
    dirty = true;
    root.classList.add('is-dirty');
    keepDraft();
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
      savedAt = stamp(r.updated);
      if (!dirty) {
        root.classList.remove('is-dirty');
        dropDraft();
        status(`Saved ${when(r.updated)}`);
      } else keepDraft();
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
        keepDraft();
        status(`Not saved: ${e.message}. Retrying…`, true);
        clearTimeout(timer);
        timer = window.setTimeout(save, 5000);
      }
    } finally {
      saving = false;
      syncSave();
    }
  }

  function applyLock() {
    readonly = locked && !getPin(id);
    form.disabled = readonly;
    root.classList.toggle('is-readonly', readonly);
    root.querySelector<HTMLElement>('[data-act="unlock"]')!.hidden = !readonly;
    root.querySelector<HTMLElement>('[data-act="pin"]')!.textContent = locked ? 'PIN ✓' : 'PIN';
    if (readonly) status('Read-only: PIN protected. Unlock to edit.');
  }

  function loaded(r: Loaded, first = false) {
    sh = normalize(r.data);
    rev = r.rev;
    savedAt = stamp(r.updated);
    locked = r.locked;
    applyLock();
    resetUndo();
    setMode((localStorage.getItem('cs5-mode') as 'play' | 'edit' | null) ?? (sh.classes.length ? 'play' : 'edit'));
    draw();
    heroEl.classList.add('is-in');
    // The entrance plays once: later redraws (mode switch, undo, level-up) show the tiles at once.
    window.setTimeout(() => heroEl.classList.remove('is-in'), 1200);
    if (!sh.classes.length && !/^#tab-/.test(location.hash)) setTab('build');
    if (readonly) status('Read-only: PIN protected. Unlock to edit.');
    else status(`Saved ${when(r.updated)}`);
    if (first) offerDraft(r);
    const addQ = new URLSearchParams(location.search).get('add');
    if (!rulesCache || addQ || new URLSearchParams(location.search).get('guide'))
      rules()
        .then((R) => {
          rulesCache = R;
          recalc();
          // Text saved cut short ("…") by an older data file: show the whole of it (saved with the next change).
          if (fillCutTexts(sh, R)) draw();
          if (addQ) addFromEntry(addQ, R);
          if (new URLSearchParams(location.search).get('guide')) {
            const u = new URL(location.href);
            u.searchParams.delete('guide');
            window.history.replaceState(null, '', u.toString());
            guide(true);
          }
        })
        .catch(() => {});
    document.title = `${sh.header.name || 'Character'} · Character sheet`;
  }

  // ------------------------------------------------------------------------------------------ input
  // ------------------------------------------------------------------------------------------ calculation card
  // As on the 3.5 sheet: point at a number (or tap one that is not a roll button) to see how it is made,
  // term by term, with the effects that count and whether it was typed over by hand.
  const cc = document.createElement('div');
  cc.className = 's5-cc';
  cc.id = 's5-cc';
  cc.setAttribute('role', 'tooltip');
  cc.hidden = true;
  document.body.append(cc);
  let ccAt: HTMLElement | null = null;
  let ccTimer = 0;
  const ccKey = (el: HTMLElement) => el.dataset.o ?? el.querySelector<HTMLElement>('output[data-o]')?.dataset.o ?? '';
  const ccHtml = (key: string) => {
    const ps = d?.parts[key];
    if (!ps?.length) return '';
    const v = getAt(d, key);
    const sg = /^(mods|saves|skills|init|attacks|casting\.\d+\.attack)/.test(key);
    const fmt = (x: number, first: boolean) => (first && !sg ? String(x) : signed(x));
    const typed = d.typed[key];
    const label = ps.length && root.querySelector<HTMLElement>(`[data-o="${key}"]`)?.closest('[data-roll-name]')?.getAttribute('data-roll-name');
    return `<p class="s5-cc-h"><span>${esc(label || key.replace(/^skills\./, '').replace(/[._]/g, ' '))}</span><b>${typeof v === 'number' ? (sg ? signed(v) : v) : esc(String(v))}</b></p>${
      typed != null ? `<p class="s5-cc-ov">Set by hand. The calculation gives <b>${sg ? signed(typed) : typed}</b>; clear the field in Edit mode to use it.</p>` : ''
    }<table>${ps.map((x, i) => `<tr><td>${fmt(x.value, i === 0)}</td><th>${esc(x.label)}</th></tr>`).join('')}</table>`;
  };
  const ccShow = (el: HTMLElement, above = false) => {
    const html = ccHtml(ccKey(el));
    if (!html) return ccHide();
    ccAt = el;
    cc.innerHTML = html;
    cc.hidden = false;
    el.setAttribute('aria-describedby', cc.id);
    const r = el.getBoundingClientRect();
    const w = cc.offsetWidth, h = cc.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    // After a tap-to-roll the result shows at the bottom of the screen, so the card goes above the number when it fits.
    const top = (above || r.bottom + 6 + h > window.innerHeight) && r.top - h - 6 > 0 ? r.top - h - 6 : r.bottom + 6;
    cc.style.left = `${left + window.scrollX}px`;
    cc.style.top = `${top + window.scrollY}px`;
  };
  const ccHide = () => {
    clearTimeout(ccTimer);
    ccAt?.removeAttribute('aria-describedby');
    ccAt = null;
    cc.hidden = true;
  };
  const ccTarget = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.<HTMLElement>('output[data-o], [data-roll]') ?? null;
  root.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const el = ccTarget(e.target);
    if (!el || el === ccAt) return;
    clearTimeout(ccTimer);
    ccTimer = window.setTimeout(() => ccShow(el), 350);
  });
  root.addEventListener('pointerout', (e) => {
    const el = ccTarget(e.target);
    if (el && !el.contains(e.relatedTarget as Node)) ccHide();
  });
  root.addEventListener('focusin', (e) => {
    const el = ccTarget(e.target);
    if (el?.matches('[data-roll]') && (e.target as HTMLElement).matches(':focus-visible')) ccShow(el);
  });
  root.addEventListener('focusout', () => ccHide());
  // Touch screens have no hover: in Play, a tap on a number you roll rolls it and also shows where it comes from.
  let touchTap = false;
  root.addEventListener('pointerdown', (e) => { touchTap = e.pointerType !== 'mouse'; }, { capture: true, passive: true });
  root.addEventListener('click', (e) => {
    const o = (e.target as HTMLElement).closest<HTMLElement>('output[data-o]');
    const r = touchTap && root.classList.contains('is-play') ? (e.target as HTMLElement).closest<HTMLElement>('[data-roll]') : null;
    if (o && !o.closest('button')) {
      if (ccAt === o) ccHide();
      else ccShow(o);
    } else if (r) {
      if (ccAt !== r) ccShow(r, true);
    } else if (ccAt && (touchTap || !ccAt.matches('[data-roll]'))) ccHide();
  });
  window.addEventListener('scroll', () => ccAt && ccHide(), { passive: true });

  // ------------------------------------------------------------------------------------------ entry tooltips
  // Hover (mouse) or the ⓘ button (touch) on a Codex entry, in a picker or on the sheet: a short card with
  // the facts that matter for choosing it. Spell and magic item text loads once, on the first tooltip.
  let tipData: { s: Record<string, any[]>; m: Record<string, string>; e: Record<string, string> } | null = null;
  let tipLoad: Promise<void> | null = null;
  const tipEl = document.createElement('div');
  tipEl.className = 's5-tip';
  tipEl.setAttribute('role', 'tooltip');
  tipEl.id = 's5-tip';
  tipEl.hidden = true;
  let tipAt: HTMLElement | null = null, tipTimer = 0;
  const cut = (t: string, n = 300) => (t.length > n ? `${t.slice(0, n).replace(/\s+\S*$/, '')}…` : t);
  const tipHtml = (key: string): string => {
    const [kind, slug] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    const R = rulesCache as any;
    const head = (name: string, sub: string) => `<p class="s5-tip-h"><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</p>`;
    const facts = (xs: [string, unknown][]) => {
      const f = xs.filter(([, v]) => v != null && v !== '' && v !== false);
      return f.length ? `<dl class="s5-tip-f">${f.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(String(v))}</dd></div>`).join('')}</dl>` : '';
    };
    const body = (t: string) => (t ? `<p class="s5-tip-t">${esc(cut(t))}</p>` : '');
    if (kind === 'spell') {
      const x = R?.spells?.find((y: any) => y.slug === slug);
      const d = tipData?.s[slug];
      if (!x && !d) return '';
      return head(x?.name ?? slug, d?.[0] || (x ? `${x.level ? `${ord(x.level)}-level` : 'Cantrip'} ${x.school}` : '')) +
        facts([['Casting', d?.[1]], ['Range', d?.[2]], ['Duration', d ? `${d[4] ? 'Concentration, ' : ''}${d[3]}` : ''], ['Components', d?.[5]], ['Classes', x?.classes?.map((c: string) => base(c).replace(/-/g, ' ')).join(', ')]]) +
        body(d?.[6] ?? '');
    }
    if (kind === 'option') {
      const x = R?.options?.find((y: any) => y.slug === slug);
      if (x) return head(x.name, [String(x.type).replace(/[-_]/g, ' '), x.cls].filter(Boolean).join(' · ')) + facts([['Needs', x.prerequisite && String(x.prerequisite).replace(/\*/g, '')], ['Source', x.source]]) + body(x.t ?? '');
      const f = R?.feats?.find((y: any) => y.slug === slug);
      if (f) return head(f.name, ['Feat', f.category].filter(Boolean).join(' · ')) + facts([['Needs', f.prerequisite], ['Source', f.source]]) + body(f.t ?? '');
      return '';
    }
    if (kind === 'equipment') {
      const x = R?.equipment?.find((y: any) => y.slug === slug);
      if (!x) return '';
      return head(x.name, [x.subcategory || x.category].filter(Boolean).join(' · ')) +
        facts([['Damage', x.damage], ['AC', x.armor_class], ['Properties', x.properties], ['Cost', x.cost], ['Weight', x.weight ? `${x.weight} lb` : '']]) + body(tipData?.e[slug] ?? '');
    }
    if (kind === 'magic') {
      const x = R?.magic?.find((y: any) => y.slug === slug);
      if (!x) return '';
      return head(x.name, [x.type, x.rarity].filter(Boolean).join(' · ')) + facts([['Attunement', x.attunement ? (x.attunement === 'requires attunement' ? 'Yes' : x.attunement) : '']]) + body(tipData?.m[slug] ?? '');
    }
    if (kind === 'class') {
      const x = R?.classes?.find((y: any) => y.slug === slug);
      if (!x) return '';
      return head(x.name, `${x.rs} class`) + facts([['Hit die', x.hit_die ? `d${x.hit_die}` : ''], ['Saves', (x.saves ?? []).join(', ').toUpperCase()], ['Spellcasting', x.spellcasting && x.spellcasting !== 'none' ? `${x.spellcasting}${x.casting_ability ? ` (${x.casting_ability})` : ''}` : 'None'], ['Subclass at', x.subclass_level ? `level ${x.subclass_level}` : '']]);
    }
    if (kind === 'species') {
      const x = R?.species?.find((y: any) => y.slug === slug);
      if (!x) return '';
      return head(x.name, x.source) + facts([['Speed', x.speed ? `${x.speed} ft` : ''], ['Size', x.size], ['Darkvision', x.darkvision ? `${x.darkvision} ft` : ''], ['Traits', (x.traits ?? []).map((t: any) => t.n).join(', ')]]);
    }
    if (kind === 'background') {
      const x = R?.backgrounds?.find((y: any) => y.slug === slug);
      if (!x) return '';
      return head(x.name, x.source) + facts([['Skills', x.skills], ['Tools', x.tools], ['Languages', x.languages], ['Feat', x.feat]]);
    }
    return '';
  };
  const tipPlace = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    tipEl.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
    tipEl.style.top = `${r.bottom + 6 + h > window.innerHeight && r.top - h - 6 > 0 ? r.top - h - 6 : r.bottom + 6}px`;
  };
  const tipShow = async (el: HTMLElement, key: string) => {
    tipAt = el;
    if (!tipData && /^(spell|magic|equipment):/.test(key)) {
      tipLoad ??= fetch('/data/sheet-tips.json').then((r) => r.json()).then((j) => { tipData = j; }).catch(() => { tipData = { s: {}, m: {}, e: {} }; });
      await tipLoad;
      if (tipAt !== el) return;
    }
    const html = tipHtml(key);
    if (!html) return tipHide();
    // Inside an open dialog the card must live in the dialog (the top layer), else on the page.
    (el.closest('dialog') ?? document.body).append(tipEl);
    tipEl.innerHTML = html;
    tipEl.hidden = false;
    el.setAttribute('aria-describedby', tipEl.id);
    tipPlace(el);
  };
  const tipHide = () => {
    clearTimeout(tipTimer);
    tipAt?.removeAttribute('aria-describedby');
    tipAt = null;
    tipEl.hidden = true;
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-tip]');
    if (!el || !root.contains(el) && !el.closest('dialog')) return;
    if (el === tipAt) return;
    clearTimeout(tipTimer);
    tipTimer = window.setTimeout(() => tipShow(el, el.dataset.tip!), 300);
  });
  document.addEventListener('pointerout', (e) => {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-tip]');
    if (!el) return;
    if (el.contains(e.relatedTarget as Node)) return;
    clearTimeout(tipTimer);
    if (tipAt === el) tipHide();
  });
  document.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest?.<HTMLElement>('[data-tipb]');
    if (b) {
      e.preventDefault();
      e.stopPropagation();
      if (tipAt === b && !tipEl.hidden) return tipHide();
      clearTimeout(tipTimer);
      return void tipShow(b, b.dataset.tipb!);
    }
    if (!tipEl.hidden && !tipEl.contains(e.target as Node)) tipHide();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !tipEl.hidden) tipHide(); });
  document.addEventListener('scroll', () => !tipEl.hidden && tipHide(), { passive: true, capture: true });

  // ------------------------------------------------------------------------------------------ drag to move
  // As on the 3.5 sheet: the ⠿ handle moves a row anywhere in its list; a heading takes the rows under it
  // along. A red line shows where it lands. Pointer events, so it works by touch too. One change = one Undo.
  form.addEventListener('pointerdown', (e) => {
    const h = (e.target as HTMLElement).closest<HTMLElement>('[data-drag]');
    if (!h || e.button > 0) return;
    e.preventDefault();
    const [list, si] = h.dataset.drag!.split('.');
    const from = Number(si);
    const rowOf = (el: Element) => el.closest<HTMLElement>('[data-frow], tr')!;
    const me = rowOf(h);
    const host = me.parentElement!;
    const rows = [...host.children].filter((r) => r.querySelector(`[data-drag^="${list}."]`)) as HTMLElement[];
    const idx = (r: HTMLElement) => Number(r.querySelector<HTMLElement>('[data-drag]')!.dataset.drag!.split('.')[1]);
    const arr = (sh as any)[list] as any[];
    // The block that moves: the row, or a heading and the rows under it up to the next heading.
    let count = 1;
    if (arr[from]?.heading) while (from + count < arr.length && !arr[from + count].heading) count++;
    const line = document.createElement('div');
    line.className = 's5-dropline';
    document.body.append(line);
    me.classList.add('is-dragging');
    h.setPointerCapture(e.pointerId);
    let to = from;
    const move = (ev: PointerEvent) => {
      let best = rows[rows.length - 1], after = true;
      for (const r of rows) {
        const b = r.getBoundingClientRect();
        if (ev.clientY < b.top + b.height / 2 && (ev.clientX >= b.left - 40 && ev.clientX <= b.right + 40 || host.tagName === 'TBODY')) { best = r; after = false; break; }
        if (ev.clientY < b.bottom) { best = r; after = true; }
      }
      to = idx(best) + (after ? 1 : 0);
      const b = best.getBoundingClientRect();
      line.style.cssText = `left:${b.left + window.scrollX}px;width:${b.width}px;top:${(after ? b.bottom : b.top) + window.scrollY - 1}px`;
      if (ev.clientY < 60) window.scrollBy(0, -12);
      else if (ev.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
    };
    const end = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', end);
      h.removeEventListener('pointercancel', end);
      line.remove();
      me.classList.remove('is-dragging');
      if (to >= from && to <= from + count) return;
      const block = arr.splice(from, count);
      arr.splice(to > from ? to - count : to, 0, ...block);
      if (list === 'inventory') openItems.clear();
      openRows.clear();
      changed(true);
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
  });

  form.addEventListener('toggle', (e) => {
    const det = e.target as HTMLDetailsElement;
    if (!det.matches?.('[data-idet]')) return;
    const i = Number(det.dataset.idet);
    if (det.open) openItems.add(i);
    else openItems.delete(i);
  }, true);
  form.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    // Find box over a feature list: hides rows that do not match (headings stay while a row under them matches).
    const ff = el.dataset.ffind;
    if (ff) {
      const q = el.value.trim().toLowerCase();
      const rows = [...form.querySelectorAll<HTMLElement>(`[data-flist="${ff}"] > .s5-feat`)];
      let head: HTMLElement | null = null, any = false;
      const close = () => { if (head) head.hidden = !!q && !any; };
      for (const r of rows) {
        if (r.classList.contains('is-heading')) { close(); head = r; any = false; continue; }
        const hit = !q || (r.textContent ?? '').toLowerCase().includes(q) || [...r.querySelectorAll('input, textarea')].some((x) => (x as HTMLInputElement).value.toLowerCase().includes(q));
        r.hidden = !hit;
        if (hit) any = true;
      }
      close();
      return;
    }
    // A number typed over by hand.
    const ov = el.dataset.ov;
    if (ov) {
      const v = el.value.trim();
      if (v === '' || !Number.isFinite(Number(v))) delete sh.overrides[ov];
      else sh.overrides[ov] = Number(v);
      el.classList.toggle('is-ov', ov in sh.overrides);
      return changed();
    }
    const path = el.dataset.f;
    if (!path || el.type === 'checkbox' || el.tagName === 'SELECT') return;
    setField(el, path);
    // Renaming an item renames its attack rows too, so they stay together.
    if (/^inventory\.\d+\.name$/.test(path) && el.dataset.oldname != null) {
      for (const a of sh.attacks) if (a.name && a.name === el.dataset.oldname) a.name = el.value;
      el.dataset.oldname = el.value;
    }
    changed();
  });
  form.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.matches('[data-mutagen]')) {
      const name = (el as unknown as HTMLSelectElement).value;
      const m = MUTAGENS[name]?.(bhLevel());
      if (!m) return;
      const eff: Effect = { name: `Mutagen: ${name}`, on: true, note: m.note ?? '', until: 'long', mods: m.mods.map(([target, kind, value]) => ({ target, kind, value: value ?? 0 })) };
      sh.effects.push(eff);
      return changed(true);
    }
    const path = el.dataset.f;
    if (!path || (el.type !== 'checkbox' && el.tagName !== 'SELECT')) return;
    setField(el, path);
    // The rules set and the classes table change what other sections show.
    const eq = /^inventory\.(\d+)\.equipped$/.exec(path);
    if (eq) {
      const it = sh.inventory[Number(eq[1])];
      if (it?.equipped && (it.kind === 'armor' || it.kind === 'shield')) for (const o of sh.inventory) if (o !== it && o.kind === it.kind) o.equipped = false;
    }
    changed(path === 'ruleset' || /^classes\./.test(path) || /^effects\.\d+\.(on|mods)/.test(path) || /^inventory\.\d+\.(equipped|attuned|attune|kind|mods)/.test(path) || /^attacks\./.test(path));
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
      const list = delBtn.dataset.del as 'classes' | 'attacks' | 'spells' | 'features' | 'inventory' | 'effects' | 'talents';
      const i = Number(delBtn.dataset.i);
      // A class from the Codex goes level by level, so everything it gave (features, saves, skills, hit points) goes too.
      if (list === 'classes' && sh.classes[i]) return removeClass(i);
      const gone = (sh[list] as unknown[]).splice(i, 1)[0] as Item | undefined;
      // A weapon's attack goes with the last one of it.
      if (list === 'inventory' && gone?.name && !sh.inventory.some((x) => x.name === gone.name)) sh.attacks = sh.attacks.filter((a) => a.name !== gone.name);
      return changed(true);
    }
    const add = t.closest<HTMLElement>('[data-add]')?.dataset.add;
    if (add) {
      const blank: Record<string, any> = {
        classes: { name: '', levels: 1 },
        attacks: { name: '' },
        spells: { name: '', level: 0 },
        features: { name: '' },
        talents: { name: '' },
        inventory: { name: '' },
        effects: { name: '', until: 'long', mods: [{ target: 'ac', kind: 'bonus', value: 1 }] },
      };
      if (t.closest('[data-heading]')) blank[add] = { name: '', heading: true };
      const n = normalize({ [add]: [blank[add]] }) as any;
      const wasFull = add === 'classes' && sh.combat.hp === d.hpMax && sh.combat.hpMaxOverride === null;
      (sh as any)[add].push(n[add][0]);
      if (wasFull) sh.combat.hp = derive(sh).hpMax;
      return changed(true);
    }
    const hb = t.closest<HTMLElement>('[data-help], [data-help-close]');
    if (hb) {
      const title = hb.dataset.help ?? hb.dataset.helpClose!;
      const box = form.querySelector<HTMLElement>(`[data-helpbox="${CSS.escape(title)}"]`);
      const btn = form.querySelector<HTMLElement>(`[data-help="${CSS.escape(title)}"]`);
      if (!box) return;
      box.hidden = hb.dataset.helpClose != null ? true : !box.hidden;
      btn?.setAttribute('aria-expanded', String(!box.hidden));
      try { localStorage.setItem(`cs5-help:${title}`, box.hidden ? '0' : '1'); } catch { /* private mode */ }
      return;
    }
    const tb = t.closest<HTMLElement>('[data-turn]');
    if (tb) {
      const k = tb.dataset.turn!;
      if (turnUsed.has(k)) turnUsed.delete(k);
      else turnUsed.add(k);
      tb.classList.toggle('is-used', turnUsed.has(k));
      tb.setAttribute('aria-pressed', String(turnUsed.has(k)));
      return;
    }
    if (t.closest('[data-turn-new]')) {
      turnUsed.clear();
      form.querySelectorAll('[data-turn]').forEach((b) => { b.classList.remove('is-used'); b.setAttribute('aria-pressed', 'false'); });
      return;
    }
    const ng = t.closest<HTMLElement>('[data-next-go]');
    if (ng) {
      setMode('edit', true);
      setTab(ng.dataset.nextGo!, true);
      const f = form.querySelector<HTMLElement>(`[data-f="${ng.dataset.nextFocus}"]`);
      f?.scrollIntoView({ block: 'center' });
      f?.focus();
      return;
    }
    if (t.closest('[data-next-show]')) {
      try { localStorage.removeItem(`cs5-next:${id}`); } catch { /* private mode */ }
      return recalc();
    }
    if (t.closest('[data-fix-hp]')) {
      sh.combat.hp = d.hpMax;
      return changed(true);
    }
    if (t.closest('[data-next-hide]')) {
      try { localStorage.setItem(`cs5-next:${id}`, '0'); } catch { /* private mode */ }
      return recalc();
    }
    const pip = t.closest<HTMLElement>('[data-pip]');
    if (pip) {
      const path = pip.dataset.pip!, k = Number(pip.dataset.n);
      const used = Number(getAt(sh, path)) || 0;
      setAt(sh, path, k < used ? k : k + 1);
      return changed();
    }
    // ↑ ↓ on a row: move it in its list (features, talents, attacks, items). Open item details move with it.
    const mv = t.closest<HTMLElement>('[data-mv]')?.dataset.mv;
    if (mv) {
      const [list, si, sdir] = mv.split('.');
      const arr = (sh as any)[list] as unknown[];
      const i = Number(si), j = i + Number(sdir);
      if (!Array.isArray(arr) || j < 0 || j >= arr.length) return;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      if (list === 'inventory') {
        const a = openItems.has(i), b = openItems.has(j);
        openItems.delete(i); openItems.delete(j);
        if (a) openItems.add(j);
        if (b) openItems.add(i);
      }
      changed(true);
      form.querySelector<HTMLElement>(`[data-mv="${list}.${j}.${sdir}"]`)?.focus();
      return;
    }
    const fx2 = t.closest<HTMLElement>('[data-fexpand]')?.dataset.fexpand;
    if (fx2) {
      if (openLists.has(fx2)) openLists.delete(fx2);
      else openLists.add(fx2);
      for (const k of [...openRows]) if (k.startsWith(`${fx2}.`)) openRows.delete(k);
      const box = form.querySelector(`[data-flist="${fx2}"]`);
      box?.classList.toggle('is-open', openLists.has(fx2));
      box?.querySelectorAll('.s5-feat.is-open').forEach((x) => x.classList.remove('is-open'));
      t.closest('[data-fexpand]')!.textContent = openLists.has(fx2) ? 'Collapse all' : 'Expand all';
      t.closest('[data-fexpand]')!.setAttribute('aria-pressed', String(openLists.has(fx2)));
      return;
    }
    // Play: a click on a feature's name or text unfolds it (or folds it again); links and glossary terms work as before.
    // (Not `[tabindex]`: the page's <main> has tabindex="-1", which swallowed every click.)
    const frt = t.closest<HTMLElement>('.s5-feat[data-frow] .s5-rt, .s5-feat[data-frow] > .s5-feat-h.s5-playonly');
    if (frt && root.classList.contains('is-play') && !t.closest('a, button, input, textarea, select, [data-g], [data-tip], [data-tipb], [data-roll]')) {
      const row = frt.closest<HTMLElement>('[data-frow]')!;
      const k = row.dataset.frow!;
      row.classList.toggle('is-open');
      if (row.classList.contains('is-open')) openRows.add(k);
      else openRows.delete(k);
      return;
    }
    const fe = t.closest<HTMLElement>('[data-fx-end]')?.dataset.fxEnd;
    if (fe != null) {
      const [gone] = sh.effects.splice(Number(fe), 1);
      changed(true);
      return status(`Ended ${gone?.name || 'the effect'}`);
    }
    if (t.closest('[data-fx-endall]')) {
      sh.effects = [];
      changed(true);
      return status('All temporary effects ended');
    }
    if (qeEl && !qeEl.contains(t)) qeClose();
    // Tapping a score in the abilities table jumps to the Base box that makes it.
    const fo = !t.closest('button, input, select') && t.closest<HTMLElement>('[data-focus]')?.dataset.focus;
    if (fo) {
      const box = form.querySelector<HTMLInputElement>(`[data-f="${fo}"]`);
      if (box && !readonly) {
        box.focus();
        box.select();
        return;
      }
    }
    if (t.closest('[data-qe-close]')) {
      qeClose();
      if (!t.closest('[data-tab-link]')) return;
    }
    const roll = t.closest<HTMLElement>('[data-roll]');
    if (root.classList.contains('is-edit') && !readonly && heroEl.contains(t) && !t.closest('[data-fx-add], [data-hq], [data-hq-amt], [data-act], .s5-fxend')) {
      const q = t.closest<HTMLElement>('[data-qe]');
      const key = roll?.dataset.roll ?? q?.dataset.qe;
      if (key === 'level' || key === 'build') return setTab('build', true);
      if (key && qeOpen(key, (roll ?? q)!)) return;
    }
    if (roll) return rollFor(roll);
    const fa = t.closest<HTMLElement>('[data-fx-add]')?.dataset.fxAdd;
    if (fa) return quickEffect(fa);
    const hq = t.closest<HTMLElement>('[data-hq]')?.dataset.hq;
    if (hq) return hpChange(hq, heroEl.querySelector<HTMLInputElement>('[data-hq-amt]')!);
    const mode = t.closest<HTMLElement>('[data-mode]')?.dataset.mode;
    if (mode) return setMode(mode as 'play' | 'edit', true);
    const tab = t.closest<HTMLElement>('[data-tab-link]')?.dataset.tabLink;
    if (tab) {
      e.preventDefault();
      return setTab(tab, true);
    }
    const aim = t.closest<HTMLElement>('[data-addimod]')?.dataset.addimod;
    if (aim != null) {
      sh.inventory[Number(aim)]?.mods.push({ target: 'ac', kind: 'bonus', value: 1 });
      return changed(true);
    }
    const dim = t.closest<HTMLElement>('[data-delimod]')?.dataset.delimod;
    if (dim != null) {
      const [i, j] = dim.split('.').map(Number);
      sh.inventory[i]?.mods.splice(j, 1);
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
    const mk = t.closest<HTMLElement>('[data-mkatk]')?.dataset.mkatk;
    if (mk != null) return makeAttack(Number(mk));
    const pick = t.closest<HTMLElement>('[data-pick]')?.dataset.pick;
    if (pick === 'spell') return pickSpells();
    if (pick === 'option') return pickSpells('other');
    if (pick) return pickFromCodex(pick);
    const q = t.closest<HTMLElement>('[data-hpq-act]')?.dataset.hpqAct;
    if (q) return hpChange(q, form.querySelector<HTMLInputElement>('[data-hpq]')!);
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'undo') return stepUndo(true);
    if (act === 'redo') return stepUndo(false);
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
      sh.effects = sh.effects.filter((e) => !e.until);
      if (rulesCache) restResources(sh, resources(sh, rulesCache.classes), 'long');
      else sh.resUsed = {};
      changed(true);
      return toast('Long rest: hit points, spell slots and resources are back; half your hit dice return; temporary effects end.');
    }
    if (act === 'short-rest') {
      sh.pactUsed = 0;
      sh.effects = sh.effects.filter((e) => e.until !== 'short');
      if (rulesCache) restResources(sh, resources(sh, rulesCache.classes), 'short');
      changed(true);
      return toast('Short rest: Pact Magic slots and short-rest resources are back; short effects end. Spend hit dice above.');
    }
    if (act === 'features') return addFeatures();
    if (act === 'add-items') return addItems();
    if (act === 'kit') return startingEquipment();
    if (act === 'langs') return chooseLanguages();
    if (act === 'mastery') return chooseMastery();
    if (act === 'fstyle') return chooseFightingStyle();
    if (act === 'guide') return guide();
    if (act === 'portrait') return portraitDialog();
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
      dropDraft();
      loaded(await api.get(id));
    }
    if (act === 'draft-use' && pendingDraft) {
      sh = normalize(pendingDraft.data);
      pendingDraft = null;
      banner.hidden = true;
      changed(true);
      clearTimeout(timer);
      return save();
    }
    if (act === 'draft-drop') {
      pendingDraft = null;
      banner.hidden = true;
      return dropDraft();
    }
  });

  function hpChange(q: string, box: HTMLInputElement) {
    const amt = Math.max(0, Math.trunc(Number(box.value) || 0));
    if (!amt || readonly) return;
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
    const card = heroEl.querySelector('[data-hpc]');
    card?.classList.remove('is-damage', 'is-heal');
    void (card as HTMLElement | null)?.offsetWidth;
    card?.classList.add(q === 'dmg' ? 'is-damage' : 'is-heal');
    changed();
  }

  // ------------------------------------------------------------------------------------------ rolls
  let toastTimer = 0;
  function toast(html: string, ms = 8000) {
    toastEl.innerHTML = `<p>${html}</p><button type="button" class="cs-toast-x" data-toast-x aria-label="Dismiss">×</button>`;
    toastEl.hidden = false;
    toastEl.classList.remove('is-in');
    void toastEl.offsetWidth;
    toastEl.classList.add('is-in');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toastEl.hidden = true), ms);
  }
  toastEl.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-toast-x]')) toastEl.hidden = true;
  });
  const d20 = () => 1 + Math.floor(Math.random() * 20);
  /** Roll dice like "2d6 + 3 slashing" (the number parts); null when there is nothing to roll. */
  /** Rolls a damage line: every dice group and flat number in it ("1d8 + 3 slashing + 2d6 fire"). */
  const rollDice = (text: string) => {
    const t = text.replace(/−/g, '-');
    const dice: number[] = [];
    let plus = 0;
    let any = false;
    for (const m of t.matchAll(/([+-]?)\s*(\d*)d(\d+)|([+-])\s*(\d+)(?!\s*d)/g)) {
      if (m[3]) {
        any = true;
        const n = Math.min(Number(m[2] || 1), 40), sides = Number(m[3]);
        for (let k = 0; k < n; k++) dice.push(1 + Math.floor(Math.random() * sides));
      } else plus += (m[4] === '-' ? -1 : 1) * Number(m[5]);
    }
    if (!any) return null;
    return { dice, plus, total: dice.reduce((x, y) => x + y, 0) + plus };
  };
  function rollFor(b: HTMLElement) {
    const path = b.dataset.roll!;
    const bonus = Number(getAt(d, path) ?? 0);
    const name = b.dataset.rollName || 'Roll';
    const f = fxFor(d.fx, fxKeys(path));
    const mode = f.adv && !f.dis ? 'adv' : f.dis && !f.adv ? 'dis' : '';
    const a = d20(), c = d20();
    const die = mode === 'adv' ? Math.max(a, c) : mode === 'dis' ? Math.min(a, c) : a;
    const dieHtml = (x: number, kept = true) => `<span class="cs-die${x === 20 ? ' is-20' : x === 1 ? ' is-1' : ''}${kept ? '' : ' is-drop'}">${x}</span>`;
    const dice = mode ? `${dieHtml(a, a === die)}${dieHtml(c, c === die && a !== die)}` : dieHtml(a);
    let html = `<span class="cs-tumble is-rolling">${gi('d20')}</span><b>${esc(name)}</b> ${dice} ${esc(signed(bonus))} = <b>${die + bonus}</b>`;
    if (mode) html += ` <i>${mode === 'adv' ? 'advantage' : 'disadvantage'}</i>`;
    if (die === 20 || die === 1) html += ` <i>natural ${die}</i>`;
    const di = b.dataset.dmg;
    if (di != null) {
      const dmg = String(getAt(d, `attacks.${di}.dmg`) ?? '');
      // A natural 20 is a critical hit: every damage die is rolled twice (5e), the flat bonus once.
      const crit = die === 20;
      const r = rollDice(crit ? dmg.replace(/(\d*)d(\d+)/g, (_, n: string, sides: string) => `${(Number(n) || 1) * 2}d${sides}`) : dmg);
      if (r) html += ` <span class="cs-sep">·</span> ${crit ? '<b>critical</b> damage (dice doubled)' : 'damage'} ${r.dice.map((x) => `<span class="cs-die">${x}</span>`).join('')}${r.plus ? ` ${signed(r.plus)}` : ''} = <b>${r.total}</b>`;
    }
    toast(html);
  }

  // ------------------------------------------------------------------------------------------ effects in one step
  async function quickEffect(target: string) {
    if (readonly) return status('Unlock the sheet to add effects', true);
    const what = FX_TARGETS.find(([k]) => k === target)?.[1] ?? target;
    const isAb = (ABILITIES as readonly string[]).includes(target);
    const wrap = document.createElement('div');
    wrap.className = 's5-qfx';
    wrap.innerHTML = `<p class="cs-hint">For temporary changes: a spell, potion, mutagen or condition. The base score is never changed (an Ability Score Improvement comes with the level-up, or in Edit mode). The effect shows as a tag in the header, where × ends it, and on the Effects tab.</p>
<label class="cs-hf"><input name="name" placeholder="e.g. Bull’s Strength, Bless, Ring of Protection" /><span>What is it?</span></label>
<div class="cs-row"><label class="cs-hf"><select name="target">${FX_TARGETS.map(([k, l]) => `<option value="${k}"${k === target ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select><span>Changes</span></label>
<label class="cs-hf"><select name="kind"><option value="bonus">Bonus (+ or −)</option><option value="adv">Advantage</option><option value="dis">Disadvantage</option>${isAb ? '<option value="set">Sets the score to</option>' : ''}</select><span>How</span></label>
<label class="cs-hf"><input name="value" inputmode="numeric" value="${isAb ? 2 : 1}" /><span>By (bonus) or to (score)</span></label></div>`;
    wrap.insertAdjacentHTML('beforeend', `<label class="cs-hf"><select name="until"><option value="">Until I remove it</option><option value="short">Until a short or long rest</option><option value="long" selected>Until a long rest</option></select><span>Lasts</span></label>`);
    const v = await ask(root, `Temporary effect on ${what}`, wrap, 'Add effect');
    if (!v) return;
    const kind = (['bonus', 'adv', 'dis', 'set'].includes(v.kind) ? v.kind : 'bonus') as EffMod['kind'];
    const value = Math.trunc(Number(v.value.replace('−', '-')) || 0);
    if ((kind === 'bonus' || kind === 'set') && !value) return status('No effect added: give a number', true);
    const label = v.name.trim() || `${what} ${kind === 'bonus' ? signed(value) : kind === 'set' ? value : kind === 'adv' ? 'advantage' : 'disadvantage'}`;
    const until = v.until === 'short' || v.until === 'long' ? v.until : '';
    sh.effects.push({ name: label, on: true, note: '', until, mods: [{ target: v.target || target, kind, value }] });
    changed(true);
    status(`Effect added: ${label}. Switch it off on the Effects tab.`);
  }

  // ------------------------------------------------------------------------------------------ portrait
  async function setPortrait(image: Blob, linkUrl = '') {
    try {
      const bmp = await createImageBitmap(image);
      const k = Math.min(1, 480 / Math.min(bmp.width, bmp.height), 1000 / Math.max(bmp.width, bmp.height));
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
      const g = c.getContext('2d')!;
      g.fillStyle = '#151515';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
      sh.header.portrait = c.toDataURL('image/jpeg', 0.82);
      sh.header.portraitUrl = linkUrl;
      changed(true);
      return true;
    } catch {
      status('That image could not be read', true);
      return false;
    }
  }
  async function portraitDialog() {
    if (readonly) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `<label class="cs-hf"><input name="url" type="url" inputmode="url" placeholder="https://i.imgur.com/…" value="${esc(sh.header.portraitUrl)}" /><span>Image link</span></label>
<p class="cs-row"><label class="cmp-btn cs-upload">Upload an image<input type="file" accept="image/*" data-pfile hidden /></label>${sh.header.portrait ? '<button type="button" class="cmp-btn" data-pclear>Remove portrait</button>' : ''}</p>
<p class="cs-hint">The image is scaled down and kept in the sheet.</p>`;
    const dlg = root.querySelector<HTMLDialogElement>('[data-dlg]')!;
    wrap.querySelector<HTMLInputElement>('[data-pfile]')!.addEventListener('change', async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f && (await setPortrait(f))) dlg.close('cancel');
    });
    wrap.querySelector('[data-pclear]')?.addEventListener('click', () => {
      sh.header.portrait = sh.header.portraitUrl = '';
      changed(true);
      dlg.close('cancel');
    });
    const v = await ask(root, 'Portrait', wrap, 'Load link');
    const url = v?.url?.trim();
    if (!url) return;
    status('Loading the portrait…');
    try {
      const r = await fetch(`/api/portrait?url=${encodeURIComponent(url)}`);
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `The link could not be loaded (${r.status}).`);
      if (await setPortrait(await r.blob(), url)) status('Portrait loaded');
    } catch (e: any) {
      status(`No portrait: ${e.message}`, true);
    }
  }

  // ------------------------------------------------------------------------------------------ quick edit (Edit mode)
  /** Edit mode: clicking a number in the hero opens its fields right there instead of rolling. */
  const qeBody = (key: string): [string, string, string] | null => {
    const c = 'combat';
    let m: RegExpExecArray | null;
    if ((m = /^(?:mods|scores)\.(str|dex|con|int|wis|cha)$/.exec(key))) {
      const a = m[1] as Ab;
      return [AB_NAME[a], `${lab('Base score', inp(`abilities.${a}.base`, 'num', 'class="cs-num"'))}${lab('Other bonus', inp(`abilities.${a}.bonus`, 'num', 'class="cs-num"'))}<label class="cs-check">${chk(`saves.${a}`)}<span>Proficient in ${AB_NAME[a]} saves</span></label>`, 'abilities'];
    }
    if ((m = /^saves\.(str|dex|con|int|wis|cha)$/.exec(key))) {
      const a = m[1] as Ab;
      return [`${AB_NAME[a]} save`, `<label class="cs-check">${chk(`saves.${a}`)}<span>Proficient</span></label>${lab('Set by hand', ovr(`saves.${a}`, `${AB_NAME[a]} save`))}`, 'abilities'];
    }
    if ((m = /^attacks\.(\d+)\./.exec(key))) {
      const i = Number(m[1]);
      if (!sh.attacks[i]) return null;
      return [sh.attacks[i].name || 'Attack', `${lab('Name', inp(`attacks.${i}.name`))}${lab('Damage dice', inp(`attacks.${i}.damage`))}${lab('Damage type', inp(`attacks.${i}.type`))}${lab('Ability', sel(`attacks.${i}.ability`, [['str', 'STR'], ['dex', 'DEX'], ['finesse', 'Finesse'], ['spell', 'Spell'], ['con', 'CON'], ['int', 'INT'], ['wis', 'WIS'], ['cha', 'CHA']]))}${lab('Magic +hit/+dmg', inp(`attacks.${i}.magic`, 'num', 'class="cs-num"'))}<label class="cs-check">${chk(`attacks.${i}.prof`)}<span>Proficient</span></label>`, 'combat'];
    }
    if (key === 'init') return ['Initiative', `${lab('Init misc', inp(`${c}.initMisc`, 'num', 'class="cs-num"'))}${lab('Set by hand', ovr('init', 'Initiative'))}`, 'combat'];
    if (key === 'speed') return ['Speed', `${lab('Speed (ft)', inp(`${c}.speed`, 'num', 'class="cs-num"'))}${lab('Set by hand', ovr('speed', 'Speed'))}`, 'combat'];
    if (key === 'ac') return ['Armor Class', `${lab('AC misc', inp(`${c}.acMisc`, 'num', 'class="cs-num"'))}${lab('AC set by hand', inp(`${c}.acOverride`, 'onum', 'class="cs-num" placeholder="auto"'))}<p class="cs-hint">Armor and shields come from Gear (tick Equipped).</p>`, 'combat'];
    if (key === 'hp') return ['Hit points', `${lab('Current HP', inp(`${c}.hp`, 'num', 'class="cs-num"'))}${lab('Temp HP', inp(`${c}.tempHp`, 'num', 'class="cs-num"'))}${lab('HP per level bonus', inp(`${c}.hpPerLevel`, 'num', 'class="cs-num"'))}${lab('Max set by hand', inp(`${c}.hpMaxOverride`, 'onum', 'class="cs-num" placeholder="auto"'))}`, 'combat'];
    if (key === 'passive') return ['Passive Perception', lab('Set by hand', ovr('passive.perception', 'Passive Perception')), 'abilities'];
    if (key === 'name') return ['Name', lab('Character name', inp('header.name')), 'build'];
    return null;
  };
  let qeEl: HTMLElement | null = null;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && qeEl) qeClose(); });
  // The More menu closes on a choice, a tap elsewhere or Escape (a <details> would stay open over the page).
  const closeMore = (e?: Event) => document.querySelectorAll<HTMLDetailsElement>('details.cs-more[open]').forEach((m) => {
    if (!e || !m.querySelector('summary')!.contains(e.target as Node)) m.open = false;
  });
  document.addEventListener('click', closeMore);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMore(); });
  const qeClose = () => { qeEl?.remove(); qeEl = null; };
  const qeOpen = (key: string, at: HTMLElement) => {
    const b = qeBody(key);
    if (!b) return false;
    qeClose();
    const [title, body, tab] = b;
    qeEl = document.createElement('div');
    qeEl.className = 's5-qe';
    qeEl.setAttribute('role', 'dialog');
    qeEl.setAttribute('aria-label', `Edit ${title}`);
    qeEl.innerHTML = `<div class="s5-qe-h"><b>${esc(title)}</b><button type="button" data-qe-close aria-label="Close">×</button></div><div class="cs-row">${body}</div><p class="s5-qe-f"><button type="button" class="cmp-btn" data-qe-close>Done</button> <a href="#" data-tab-link="${tab}" data-qe-close>All of it on the ${tab === 'abilities' ? 'Abilities' : tab === 'build' ? 'Build' : 'Combat'} tab</a></p>`;
    form.append(qeEl);
    const r = at.getBoundingClientRect(), fr = form.getBoundingClientRect();
    const w = Math.min(340, window.innerWidth - 16);
    qeEl.style.width = `${w}px`;
    qeEl.style.left = `${Math.max(8 - fr.left, Math.min(r.left - fr.left, window.innerWidth - 8 - w - fr.left))}px`;
    qeEl.style.top = `${r.bottom - fr.top + 6}px`;
    qeEl.querySelector<HTMLElement>('input:not([type=checkbox]), select')?.focus();
    return true;
  };

  // ------------------------------------------------------------------------------------------ mode, tabs
  function setMode(m: 'play' | 'edit', user = false) {
    qeClose();
    root.classList.toggle('is-play', m === 'play');
    root.classList.toggle('is-edit', m === 'edit');
    root.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    if (user) localStorage.setItem('cs5-mode', m);
    // Play shows text as it now reads (highlighted descriptions, renamed items and attacks).
    if (user && sh) draw();
  }
  function setTab(t: string, user = false) {
    const ok = root.querySelector(`[data-tab-link="${t}"]`) ? t : 'combat';
    form.dataset.view = ok;
    root.querySelectorAll<HTMLElement>('[data-tab-link]').forEach((a) => (a.dataset.tabLink === ok ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    if (user) {
      window.history.replaceState(null, '', `${location.pathname}${location.search}#tab-${ok}`);
      form.classList.remove('is-wipe');
      void form.offsetWidth;
      form.classList.add('is-wipe');
    }
  }
  setTab(/^#tab-(\w+)/.exec(location.hash)?.[1] ?? 'combat');

  // ------------------------------------------------------------------------------------------ new character, step by step
  // Rules and name -> ability scores -> species -> background -> class and level -> gear -> spells. Cancel skips a step.
  /**
   * Wizard: choose the class (or classes, when multiclassing) and the levels in each, before any level's choices.
   * Shows the total level and the multiclass ability requirements against the current scores.
   */
  async function planClasses(R: Rules, title: string): Promise<{ slug: string; levels: number }[]> {
    const list = R.classes.filter((c) => c.rs === sh.ruleset).sort((a, b) => a.name.localeCompare(b.name));
    const rows: { slug: string; levels: number }[] = [{ slug: '', levels: 1 }];
    const wrap = document.createElement('div');
    wrap.className = 's5-plan';
    const need = (slug: string) => {
      const b = R.classes.find((c) => c.slug === slug)?.build?.mc;
      if (!b?.req?.length) return { text: '', ok: true };
      const ok = (b.any ? b.req.some(([a, m]: [Ab, number]) => d.scores[a] >= m) : b.req.every(([a, m]: [Ab, number]) => d.scores[a] >= m));
      return { text: b.req.map(([a, m]: [Ab, number]) => `${a.toUpperCase()} ${m}`).join(b.any ? ' or ' : ' and '), ok };
    };
    const paint = () => {
      const total = rows.reduce((t, r) => t + r.levels, 0);
      const multi = rows.length > 1;
      wrap.innerHTML = `<p class="cs-hint">Pick your class and its level (new characters usually start at level 1; ask your DM). Multiclassing means levels in more than one class: add another class below.</p>
<div class="s5-plan-rows">${rows
        .map((r, i) => {
          const n = need(r.slug);
          return `<div class="s5-plan-row"><span class="s5-plan-n">${i ? `Class ${i + 1} (multiclass)` : 'Class'}</span>
<select data-pc="${i}" aria-label="Class ${i + 1}"><option value="">Choose a class…</option>${list.map((c) => `<option value="${esc(c.slug)}"${c.slug === r.slug ? ' selected' : ''}${rows.some((o, j) => j !== i && o.slug === c.slug) ? ' disabled' : ''}>${esc(c.name)}${c.source && !/SRD|Player/.test(c.source) ? ` (${esc(c.source)})` : ''}</option>`).join('')}</select>
<label class="s5-plan-lv"><span>Levels</span><input data-pl="${i}" type="number" min="1" max="20" inputmode="numeric" value="${r.levels}" /></label>
${i ? `<button type="button" class="s5-ib" data-prm="${i}" aria-label="Remove this class">×</button>` : ''}
${multi && r.slug && n.text ? `<small class="s5-plan-req${n.ok ? '' : ' is-bad'}">Multiclass needs ${n.text}: ${n.ok ? 'met ✓' : 'not met with your scores'}</small>` : ''}</div>`;
        })
        .join('')}</div>
${total < 20 ? '<button type="button" class="cmp-btn" data-padd>+ Add another class (multiclass)</button>' : ''}
<p class="s5-plan-tot">Character level: <b>${total}</b>${total > 20 ? ' <span class="cs-dlg-err">(the most is 20)</span>' : ''}${multi ? ` · ${esc(rows.filter((r) => r.slug).map((r) => `${list.find((c) => c.slug === r.slug)?.name ?? ''} ${r.levels}`).join(' / '))}` : ''}</p>
<p class="cs-hint">Next, the wizard takes you through each level's choices (hit points, subclass, skills, ability increases), class by class.</p>`;
    };
    wrap.addEventListener('change', (e) => {
      const t = e.target as HTMLElement;
      if (t.matches('[data-pc]')) rows[Number((t as HTMLSelectElement).dataset.pc)].slug = (t as HTMLSelectElement).value;
      if (t.matches('[data-pl]')) rows[Number((t as HTMLInputElement).dataset.pl)].levels = Math.max(1, Math.min(20, Math.trunc(Number((t as HTMLInputElement).value) || 1)));
      paint();
    });
    wrap.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-padd]')) {
        rows.push({ slug: '', levels: 1 });
        return paint();
      }
      const rm = t.closest<HTMLElement>('[data-prm]')?.dataset.prm;
      if (rm) {
        rows.splice(Number(rm), 1);
        paint();
      }
    });
    paint();
    const ok = await ask(root, title, wrap, 'Next: level choices', async () => {
      wrap.querySelectorAll<HTMLInputElement>('[data-pl]').forEach((x) => (rows[Number(x.dataset.pl)].levels = Math.max(1, Math.min(20, Math.trunc(Number(x.value) || 1)))));
      if (!rows[0].slug) return 'Choose a class.';
      if (rows.some((r) => !r.slug)) return 'Choose a class in every row, or remove the empty one.';
      if (rows.reduce((t, r) => t + r.levels, 0) > 20) return 'The total level can be at most 20.';
      return null;
    });
    return ok ? rows.filter((r) => r.slug) : [];
  }

  /** The setup wizard. `fromNew`: started right after the New character dialog, which already asked name and rules. */
  async function guide(fromNew = false) {
    if (readonly) return status('Unlock the sheet to edit it', true);
    if (guiding) return;
    guiding = true;
    try {
      await guideSteps(fromNew);
    } finally {
      guiding = false;
    }
  }
  let guiding = false;
  async function guideSteps(fromNew: boolean) {
    const R = await getRules();
    if (!R) return;
    const skip = fromNew ? 1 : 0;
    const step = (n: number, t: string) => `Step ${n - skip} of ${7 - skip} · ${t}`;
    const intro = (t: string) => `<p class="cs-hint">${t} Skip step leaves it for later.</p>`;
    const dlgEl = root.querySelector<HTMLDialogElement>('[data-dlg]')!;
    /** The next dialog shows Back (every step but the first). */
    const withBack = (on: boolean) => (on ? (dlgEl.dataset.back = '1') : delete dlgEl.dataset.back);
    const cancelBtn = root.querySelector<HTMLButtonElement>('[data-dlg] button[value=cancel]');
    const cancelText = cancelBtn?.textContent ?? 'Cancel';
    const arr = [15, 14, 13, 12, 10, 8];
    const steps: (() => Promise<unknown>)[] = [];
    // 1. name and rules
    if (!fromNew)
      steps.push(async () => {
        const v = await ask(root, step(1, 'Name and rules'), `${intro('Who is it, and which rules does your table use? Ask your DM if unsure.')}
<label class="cs-hf"><input name="name" value="${esc(sh.header.name)}" placeholder="Character name" /><span>Character name</span></label>
<label class="cs-hf"><input name="player" value="${esc(sh.header.player)}" /><span>Player</span></label>
<label class="cs-hf"><select name="rs"><option value="2024"${sh.ruleset === '2024' ? ' selected' : ''}>2024 rules (newer)</option><option value="2014"${sh.ruleset === '2014' ? ' selected' : ''}>2014 rules</option></select><span>Rules</span></label>`, 'Next');
        if (v) {
          sh.header.name = v.name.trim();
          sh.header.player = v.player.trim();
          sh.ruleset = v.rs === '2014' ? '2014' : '2024';
          changed(true);
        }
      });
    // 2. ability scores
    steps.push(async () => {
      const v = await ask(root, step(2, 'Ability scores'), `${intro('Type the six scores you rolled or bought. No rolls? Use the standard array: 15, 14, 13, 12, 10 and 8, the highest in what your class uses most. Race and background bonuses come in the next steps.')}
<div class="s5-gab">${ABILITIES.map((a, i) => `<label class="cs-hf"><input name="${a}" inputmode="numeric" value="${sh.abilities[a].base !== 10 || sh.classes.length ? sh.abilities[a].base : arr[i]}" /><span>${AB_NAME[a]}</span></label>`).join('')}</div>`, 'Next');
      if (v) {
        for (const a of ABILITIES) sh.abilities[a].base = Math.max(1, Math.min(30, Math.trunc(Number(v[a]) || 10)));
        changed(true);
      }
    });
    // 3. race, 4. background: the picker opens at once; Skip step moves on
    steps.push(() => pickFromCodex('species', { title: step(3, 'Choose a race'), hint: 'Elf, dwarf, human… Its page in the Codex says what it gives.' }));
    steps.push(() => pickFromCodex('background', { title: step(4, 'Choose a background'), hint: 'What the character did before adventuring. It gives skills and (in 2024) ability bonuses.' }));
    // 5. classes and levels, all planned at once (multiclass = more than one row); then each level's choices in turn
    steps.push(async () => {
      const plan = await planClasses(R, step(5, 'Class and level'));
      if (closedWith() === 'back') return;
      for (const row of plan) {
        if (!R.classes.some((x) => x.slug === row.slug)) continue;
        for (let i = 0; i < row.levels; i++) {
          const before = sh.classes.find((c) => c.slug === row.slug)?.levels ?? 0;
          await levelUp(row.slug);
          const after = sh.classes.find((c) => c.slug === row.slug)?.levels ?? 0;
          if (after === before) break;
        }
      }
      clearClosed();
    });
    // 6. gear
    steps.push(async () => {
      await startingEquipment(step(6, 'Starting equipment'));
      setTab('gear');
    });
    // 7. spells (casters)
    steps.push(async () => {
      if (sh.classes.some((c) => c.caster !== 'none')) await pickSpells('spells', step(7, 'Spells'));
    });
    // Back on a step puts the sheet as it was before the step before, and asks that step again.
    const before: string[] = [];
    let i = 0;
    try {
      while (i < steps.length) {
        before[i] = JSON.stringify(sh);
        if (cancelBtn) cancelBtn.textContent = 'Skip step';
        clearClosed();
        withBack(i > 0);
        await steps[i]();
        withBack(false);
        if (closedWith() === 'back' && i > 0) {
          i--;
          sh = normalize(JSON.parse(before[i]));
          changed(true);
          continue;
        }
        i++;
      }
    } finally {
      withBack(false);
      if (cancelBtn) cancelBtn.textContent = cancelText;
    }
    const caster = sh.classes.some((c) => c.caster !== 'none');
    draw();
    setTab(caster ? 'spells' : 'combat');
    status('Done. Anything still open is listed in “To finish” at the top; then switch to Play and tap a number to roll.');
  }

  // ------------------------------------------------------------------------------------------ adding items
  const ITEM_CATS: [string, string, (x: any) => boolean][] = [
    ['weapon', 'Weapons', (x) => x.category === 'weapon'],
    ['armor', 'Armor', (x) => x.category === 'armor'],
    ['shield', 'Shields', (x) => x.category === 'shield'],
    ['gear', 'Gear', (x) => x.category === 'gear'],
    ['tool', 'Tools', (x) => x.category === 'tool'],
    ['magic', 'Magic items', (x) => x.rarity !== undefined],
  ];
  /** Adds an attack for a carried item: the base weapon's stats when the Codex knows them, else a blank row to fill in. */
  async function makeAttack(i: number) {
    const it = sh.inventory[i];
    if (!it) return;
    const R = rulesCache ?? (await rules().catch(() => null));
    const eq = R?.equipment ?? [];
    const plain = eq.find((e: any) => e.slug === it.slug && e.category === 'weapon');
    const mg = R?.magic?.find((m: any) => m.slug === it.slug);
    let atk = plain ? itemFromCodex(plain).attack : mg ? magicItemFromCodex(mg, eq).attack : null;
    atk ??= { name: it.name, ability: 'str', prof: true, magic: Number(/\+(\d)/.exec(it.name)?.[1] ?? 0), misc: 0, damage: '', type: '', addMod: true, notes: 'Set the damage dice, damage type and ability.', extra: '' };
    sh.attacks.push({ ...atk, name: it.name });
    if (it.kind === 'magic') it.kind = 'weapon';
    changed(true);
    toast(`Added an attack for ${esc(it.name)}${atk.damage ? '' : ': set its damage under Attacks'}.`);
  }

  /**
   * Puts a Codex item on the sheet. A second one of the same plain item (gear or a weapon: 8 javelins) adds to the
   * quantity of the first, and a weapon gets one attack however many there are. New armour or a shield is worn
   * (and takes off the one worn before).
   */
  function addItem(x: any, qty = 1, R: Rules | null = rulesCache) {
    if (x.rarity !== undefined) {
      for (let i = 0; i < qty; i++) {
        const { item, attack } = magicItemFromCodex(x, R?.equipment ?? []);
        sh.inventory.push(item);
        if (attack && !sh.attacks.some((a) => a.name === item.name)) sh.attacks.push(attack);
      }
      return;
    }
    const same = sh.inventory.find((it) => it.slug === x.slug && (it.kind === 'gear' || it.kind === 'weapon'));
    if (same) return void (same.qty += qty);
    const { item, attack } = itemFromCodex(x);
    item.qty = qty;
    if (item.kind === 'armor' || item.kind === 'shield') for (const o of sh.inventory) if (o.kind === item.kind && o.equipped) o.equipped = false;
    sh.inventory.push(item);
    if (attack && !sh.attacks.some((a) => a.name === attack.name)) sh.attacks.push(attack);
  }
  /** A thing a kit names that the Codex doesn't have: a plain item with that name. */
  function addCustomItem(name: string, qty = 1) {
    const same = sh.inventory.find((it) => !it.slug && it.name.toLowerCase() === name.toLowerCase());
    if (same) return void (same.qty += qty);
    sh.inventory.push(normalize({ inventory: [{ name, qty, kind: 'gear' }] }).inventory[0]);
  }

  /**
   * Starting equipment: the class's kit (its first class) and the background's, each as written in the rules: pick
   * option A or B (or the gold instead), and the item a kit leaves open ("a martial weapon", "a musical instrument").
   */
  async function startingEquipment(title = 'Starting equipment') {
    const R = await getRules();
    if (!R) return false;
    const first = sh.classes.find((c) => c.levels > 0);
    const rc = first ? R.classes.find((c) => c.slug === first.slug) : null;
    const rb = R.backgrounds.find((b) => b.slug === sh.background.slug);
    const kits: { who: string; kit: Kit }[] = [];
    if (rc?.kit) kits.push({ who: `Class: ${rc.name}`, kit: rc.kit });
    const bk: Kit | null = rb?.kit && (rb.kit.groups.length || rb.kit.fixed.length) ? rb.kit : kitFromText(rb?.equipment);
    if (bk) kits.push({ who: `Background: ${rb.name}`, kit: bk });
    if (!kits.length) {
      const ok = await ask(root, title, `<p>${first ? `The Codex has no starting kit for ${esc(first.name)}${rb ? ` or ${esc(rb.name)}` : ''}.` : 'Choose a class first: it decides most of your starting equipment.'} Its page in the Codex lists it; add the items from the catalogue.</p>`, first ? 'Open the catalogue' : 'OK');
      if (ok && first) await addItems();
      return !!ok;
    }
    const rs = sh.ruleset;
    const eq: any[] = R.equipment ?? [];
    const letter = (i: number) => String.fromCharCode(65 + i);
    const pickText = (p: any): string =>
      'gp' in p || 'sp' in p || 'cp' in p
        ? `${(p as any).gp ?? (p as any).sp ?? (p as any).cp} ${'gp' in p ? 'GP' : 'sp' in p ? 'SP' : 'CP'}`
        : 'any' in p
        ? `${p.n > 1 ? `${p.n} × ` : ''}${p.desc || `any ${p.any.join(' or ').toLowerCase()}`}`
        : 'oneOf' in p
        ? (p.desc || p.oneOf.map((o: any) => o.name).join(' or '))
        : `${p.n > 1 ? `${p.n} ` : ''}${p.name}`;
    // Tools the sheet already lists (e.g. the background's gaming set) are preselected.
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z]/g, '');
    const known = new Set([...sh.profs.tools.split(/[,;\n]/), ...sh.grants.flatMap((g) => g.tools ?? [])].map(norm).filter(Boolean));
    // An open choice inside an option: one select per item ("two martial weapons" = two selects).
    const sel = (key: string, p: any) => {
      const list = 'any' in p ? p.any.flatMap((c: string) => categoryItems(c, eq, rs)) : 'oneOf' in p ? p.oneOf.map((o: any) => findItem(o.name, o.idx, eq, rs) ?? { slug: '', name: o.name }) : [];
      return Array.from({ length: (p as any).n ?? 1 }, (_, j) => `<select data-kitsel="${key}.${j}" aria-label="${esc(pickText(p))}"><option value="">${esc(`Choose ${pickText({ ...p, n: 1 }).replace(/^any /, 'a ').replace(/\b(set|instrument|weapon|symbol)s\b/gi, '$1')}…`)}</option>${list.map((x: any) => `<option value="${esc(x.slug || `name:${x.name}`)}"${j === 0 && known.has(norm(x.name)) ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`).join(' ');
    };
    const html: string[] = [];
    kits.forEach(({ who, kit }, ki) => {
      html.push(`<fieldset class="s5-fs s5-kit"><legend>${esc(who)}</legend>`);
      if (kit.fixed.length) html.push(`<p><b>You get:</b> ${esc(kit.fixed.map(pickText).join(', '))}</p>`);
      kit.groups.forEach((g, gi) => {
        const one = g.options.length === 1;
        html.push(`<div class="s5-kitg">${g.desc && !one ? `<p class="cs-hint">${esc(g.desc)}</p>` : ''}`);
        g.options.forEach((o, oi) => {
          const key = `${ki}.${gi}.${oi}`;
          const opens = o.picks.map((p, pi) => ('any' in p || 'oneOf' in p ? sel(`${key}.${pi}`, p) : '')).filter(Boolean).join(' ');
          const words = o.picks.filter((p) => !('any' in p || 'oneOf' in p)).map(pickText).join(', ');
          html.push(`<label class="cs-check s5-kito"><input type="radio" name="kit${ki}.${gi}" value="${oi}"${oi === 0 ? ' checked' : ''}${one ? ' hidden' : ''} /><span>${one ? '' : `<b>${letter(oi)}:</b> `}${esc(words)}</span></label>${opens ? `<div class="s5-kitsel">${opens}</div>` : ''}`);
        });
        html.push('</div>');
      });
      html.push('</fieldset>');
    });
    html.push(`<p class="cs-hint">Gold instead lets you buy your own gear: add it after with + Add items. <button type="button" class="s5-linkbtn" data-kit-catalogue>Skip the kit and pick items myself</button></p>`);
    const wrap = document.createElement('div');
    wrap.className = 's5-lvl';
    wrap.innerHTML = html.join('');
    // Picking an item inside an option chooses that option.
    wrap.addEventListener('change', (e) => {
      const k = (e.target as HTMLElement).closest<HTMLElement>('[data-kitsel]')?.dataset.kitsel;
      if (!k) return;
      const [ki, gi, oi] = k.split('.');
      const r = wrap.querySelector<HTMLInputElement>(`input[name="kit${ki}.${gi}"][value="${oi}"]`);
      if (r) r.checked = true;
    });
    let toCatalogue = false;
    wrap.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('[data-kit-catalogue]')) return;
      toCatalogue = true;
      root.querySelector<HTMLDialogElement>('[data-dlg]')?.close('cancel');
    });
    const chosen = (): { p: any; key: string }[] =>
      kits.flatMap(({ kit }, ki) => [
        ...kit.fixed.map((p) => ({ p, key: '' })),
        ...kit.groups.flatMap((g, gi) => {
          const oi = Number(wrap.querySelector<HTMLInputElement>(`input[name="kit${ki}.${gi}"]:checked`)?.value ?? 0);
          return (g.options[oi]?.picks ?? []).map((p, pi) => ({ p, key: `${ki}.${gi}.${oi}.${pi}` }));
        }),
      ]);
    const ok = await ask(root, title, wrap, 'Add to the sheet', async () => {
      for (const { p, key } of chosen())
        if (('any' in p || 'oneOf' in p) && [...wrap.querySelectorAll<HTMLSelectElement>(`[data-kitsel^="${key}."]`)].some((x) => !x.value && x.options.length > 1))
          return `Choose ${pickText(p)}.`;
      return null;
    });
    if (!ok) {
      if (toCatalogue) await addItems();
      return false;
    }
    let n = 0;
    for (const { p, key } of chosen()) {
      if ('gp' in p || 'sp' in p || 'cp' in p) {
        for (const c of ['gp', 'sp', 'cp'] as const) if ((p as any)[c]) sh.money[c] += (p as any)[c];
        continue;
      }
      if ('any' in p || 'oneOf' in p) {
        for (const x of wrap.querySelectorAll<HTMLSelectElement>(`[data-kitsel^="${key}."]`)) {
          if (!x.value) continue;
          const it = x.value.startsWith('name:') ? null : eq.find((e2) => e2.slug === x.value);
          if (it) addItem(it, 1, R);
          else addCustomItem(x.value.replace(/^name:/, ''));
          n++;
        }
        continue;
      }
      const it = findItem(p.name, (p as any).idx, eq, rs);
      if (it) addItem(it, p.n, R);
      else addCustomItem(p.name, p.n);
      n++;
    }
    changed(true);
    setTab('gear');
    status(`Starting equipment: ${n} item${n === 1 ? '' : 's'} added`);
    return true;
  }

  /** Languages: the ones the race and background give are ticked; tick the rest you know. */
  async function chooseLanguages() {
    const R = await getRules();
    if (!R) return;
    const race = R.species.find((x) => x.slug === sh.species.slug);
    const bg = R.backgrounds.find((x) => x.slug === sh.background.slug);
    const want = languagesWanted(sh, raceLanguages(race, R), bg?.languages);
    const fromChoices = granted(sh).profs.languages.map((l) => l.toLowerCase());
    const typed = sh.profs.languages.split(/\s*(?:,|;|\n)\s*/).map((x) => x.trim()).filter(Boolean);
    const known = new Set([...fromChoices, ...typed.map((x) => x.toLowerCase())]);
    if (!known.size) known.add('common'); // everyone speaks Common
    // Languages a class feature teaches outright.
    for (const l of ["Thieves' Cant", 'Druidic']) if (sh.features.some((f) => f.name.trim().toLowerCase() === l.toLowerCase())) known.add(l.toLowerCase());
    const box = (l: string) => {
      const given = fromChoices.includes(l.toLowerCase());
      return `<label class="cs-check"><input type="checkbox" data-lang value="${esc(l)}"${known.has(l.toLowerCase()) ? ' checked' : ''}${given ? ' disabled' : ''} /><span>${esc(l)}${given ? ' (given)' : ''}</span></label>`;
    };
    const others = typed.filter((t) => ![...STANDARD_LANGUAGES, ...RARE_LANGUAGES].some((l) => l.toLowerCase() === t.toLowerCase()));
    const ok = await ask(root, 'Languages', `<p>${want != null ? `You know <b>${want}</b> language${want === 1 ? '' : 's'}${sh.ruleset === '2024' ? ': Common plus two of your choice (most pick from the standard ones)' : ''}.` : 'Tick the languages your race and background give you.'}</p>
<fieldset class="s5-fs"><legend>Standard</legend><div class="s5-skillpick">${STANDARD_LANGUAGES.map(box).join('')}</div></fieldset>
<fieldset class="s5-fs"><legend>Rare (ask your DM)</legend><div class="s5-skillpick">${RARE_LANGUAGES.map(box).join('')}</div></fieldset>
<label class="cs-hf"><input name="other" value="${esc(others.join(', '))}" placeholder="e.g. Aquan" /><span>Others</span></label>`, 'Save');
    if (!ok) return;
    const ticked = [...root.querySelectorAll<HTMLInputElement>('[data-dlg] [data-lang]:checked:not([disabled])')].map((x) => x.value);
    const extra = ok.other.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
    sh.profs.languages = [...ticked, ...extra].join(', ');
    changed(true);
  }

  /** 2024 Weapon Mastery: the kinds of weapon whose mastery property the character uses (carried weapons first). */
  async function chooseMastery() {
    const R = await getRules();
    if (!R) return;
    const max = masteryMax(sh, R.classes);
    const weapons = (R.equipment ?? []).filter((e: any) => e.rs === '2024' && (e.category === 'weapon' || /^quarterstaff$/i.test(e.name)) && e.mastery);
    const carried = new Set(sh.inventory.filter((i) => i.kind === 'weapon').map((i) => i.name.toLowerCase()));
    weapons.sort((a: any, b: any) => Number(carried.has(b.name.toLowerCase())) - Number(carried.has(a.name.toLowerCase())) || a.name.localeCompare(b.name));
    const have = new Set(sh.masteries.map((m) => m.toLowerCase()));
    const ok = await ask(root, 'Weapon Mastery', `<p>Choose <b>${max}</b> kinds of weapon. With those you use the weapon’s mastery property (shown after its name). You can swap one after each long rest.</p>
<div class="s5-skillpick s5-mastery">${weapons.map((w: any) => `<label class="cs-check"><input type="checkbox" data-mw value="${esc(w.name)}"${have.has(w.name.toLowerCase()) ? ' checked' : ''} /><span>${esc(w.name)} <small>${esc(w.mastery)}${carried.has(w.name.toLowerCase()) ? ' · carried' : ''}</small></span></label>`).join('')}</div>`, 'Save', async () => {
      const n = root.querySelectorAll('[data-dlg] [data-mw]:checked').length;
      return n > max ? `Choose at most ${max}.` : null;
    });
    if (!ok) return;
    sh.masteries = [...root.querySelectorAll<HTMLInputElement>('[data-dlg] [data-mw]:checked')].map((x) => x.value);
    changed(true);
  }

  /** 2024 Fighting Style: a fighting-style feat, kept with the class level that asked for it. */
  async function chooseFightingStyle() {
    const R = await getRules();
    if (!R) return;
    const fs = fightingStyles(sh, R.feats);
    const ok = await ask(root, 'Fighting Style', `<label class="cs-hf s5-dlgf"><select name="fs"><option value="">Choose…</option>${featOptions(sh.ruleset, (f) => /fighting/.test(f.category ?? '') && !sh.features.some((x) => x.name === f.name))}</select><span>Fighting Style (Defense or Great Weapon Fighting suit most)</span></label>`, 'Add', async (v) => (v.fs ? null : 'Choose a Fighting Style.'));
    if (!ok) return;
    const f = R.feats.find((x) => x.slug === ok.fs);
    if (!f) return;
    addFeature(f.name, `Feat, ${fs.source || 'Fighting Style'}`, f.t ?? '');
    changed(true);
    status(`Added ${f.name}`);
  }

  async function addItems(title = 'Add items') {
    const R = await getRules();
    if (!R) return;
    const all = [...R.equipment, ...R.magic.map((m: any) => ({ ...m, rarity: m.rarity ?? '' }))];
    const keyOf = (x: any) => `${x.rarity !== undefined ? 'm' : 'e'}:${x.slug}`;
    const wrap = document.createElement('div');
    wrap.className = 's5-ipick';
    wrap.innerHTML = `<div class="s5-cats" role="group" aria-label="Category">${[['all', 'All'], ...ITEM_CATS.map(([k, l]) => [k, l])].map(([k, l], i) => `<button type="button" class="s5-cat${i ? '' : ' is-on'}" data-cat="${k}" aria-pressed="${i ? 'false' : 'true'}">${l}</button>`).join('')}</div>
<div class="cs-cx"><input type="search" placeholder="Search items" aria-label="Search items" data-q /><label class="cs-check s5-both"><input type="checkbox" data-both /><span>Both rule sets</span></label></div>
<div class="s5-added" data-added hidden></div><ul class="s5-ilist" data-res></ul>`;
    const q = wrap.querySelector<HTMLInputElement>('[data-q]')!;
    const both = wrap.querySelector<HTMLInputElement>('[data-both]')!;
    const res = wrap.querySelector<HTMLElement>('[data-res]')!;
    const addedEl = wrap.querySelector<HTMLElement>('[data-added]')!;
    let cat = 'all';
    /** What is selected to add, newest last. Nothing reaches the sheet until the add button is pressed. */
    const log: { key: string; name: string; x: any }[] = [];
    const count = (key: string) => log.filter((l) => l.key === key).length;
    const detail = (x: any) =>
      x.rarity !== undefined
        ? [x.type, x.rarity, x.attunement && 'attunement'].filter(Boolean).join(' · ')
        : [x.subcategory || x.category, x.armor_class && `AC ${x.armor_class}`, x.damage, x.properties, x.cost, x.weight ? `${x.weight} lb` : ''].filter(Boolean).join(' · ');
    const row = (x: any) => {
      const k = keyOf(x);
      const n = count(k);
      const tk = `${x.rarity !== undefined ? 'magic' : 'equipment'}:${x.slug}`;
      return `<li class="s5-irow${n ? ' is-added' : ''}" data-key="${esc(k)}" data-tip="${esc(tk)}"><span class="s5-iname">${esc(x.name)}${x.rs !== sh.ruleset ? ` <small>(${esc(x.rs)})</small>` : ''}</span><small class="s5-idet">${esc(detail(x))}</small>
<span class="s5-iacts">${tipb(tk, x.name)}${n ? `<button type="button" class="s5-ib" data-rm="${esc(k)}" aria-label="Remove one ${esc(x.name)}">−</button><b class="s5-in" aria-label="${n} added">${n}</b>` : ''}<button type="button" class="s5-ib is-add" data-add-item="${esc(k)}" aria-label="Select ${esc(x.name)}">+ Select</button></span></li>`;
    };
    const showAdded = () => {
      const groups = new Map<string, { name: string; n: number }>();
      for (const l of log) groups.set(l.key, { name: l.name, n: (groups.get(l.key)?.n ?? 0) + 1 });
      addedEl.hidden = !groups.size;
      addedEl.innerHTML = groups.size
        ? `<span class="s5-added-l">Selected:</span>${[...groups].map(([k, g]) => `<button type="button" class="s5-chip" data-rm="${esc(k)}" title="Remove one">${esc(g.name)}${g.n > 1 ? ` ×${g.n}` : ''} <span aria-hidden="true">×</span><span class="sr-only">remove one</span></button>`).join('')}`
        : '';
    };
    const show = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const test = ITEM_CATS.find(([k]) => k === cat)?.[2] ?? (() => true);
      const ql = q.value.trim().toLowerCase();
      const rank = (x: any) => { const nm = x.name.toLowerCase(); return nm === ql ? 0 : nm.startsWith(ql) ? 1 : words.every((w) => nm.split(/[\s,()]+/).some((t: string) => t.startsWith(w))) ? 2 : 3; };
      const hits = all
        .filter((x) => (both.checked || x.rs === sh.ruleset) && test(x) && words.every((w) => x.name.toLowerCase().includes(w)))
        .sort((a, b) => rank(a) - rank(b) || (a.rs === sh.ruleset ? 0 : 1) - (b.rs === sh.ruleset ? 0 : 1) || a.name.localeCompare(b.name))
        .slice(0, 200);
      res.innerHTML = hits.length ? hits.map(row).join('') : '<li class="s5-empty">Nothing found.</li>';
    };
    const redrawRow = (k: string) => {
      const li = res.querySelector<HTMLElement>(`[data-key="${CSS.escape(k)}"]`);
      const x = all.find((y) => keyOf(y) === k);
      if (li && x) li.outerHTML = row(x);
      showAdded();
    };
    const addOne = (x: any) => log.push({ key: keyOf(x), name: x.name, x });
    const removeOne = (k: string) => {
      const i = log.map((l) => l.key).lastIndexOf(k);
      if (i >= 0) log.splice(i, 1);
    };
    const okBtn = root.querySelector<HTMLButtonElement>('[data-dlg] [data-dlg-ok]')!;
    const syncOk = () => {
      okBtn.textContent = log.length ? `Add ${log.length} item${log.length > 1 ? 's' : ''} to the sheet` : 'Add to the sheet';
      okBtn.disabled = !log.length;
    };
    const apply = (x: any) => addItem(x, 1, R);
    wrap.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const c = t.closest<HTMLElement>('[data-cat]');
      if (c) {
        cat = c.dataset.cat!;
        wrap.querySelectorAll<HTMLElement>('[data-cat]').forEach((b) => {
          b.classList.toggle('is-on', b === c);
          b.setAttribute('aria-pressed', String(b === c));
        });
        return show();
      }
      const rm = t.closest<HTMLElement>('[data-rm]')?.dataset.rm;
      if (rm) {
        removeOne(rm);
        syncOk();
        return redrawRow(rm);
      }
      const k = t.closest<HTMLElement>('[data-add-item]')?.dataset.addItem ?? (t.closest('.s5-iacts') ? null : t.closest<HTMLElement>('.s5-irow')?.dataset.key);
      if (!k) return;
      const x = all.find((y) => keyOf(y) === k);
      if (!x) return;
      addOne(x);
      syncOk();
      redrawRow(k);
    });
    q.addEventListener('input', show);
    both.addEventListener('change', show);
    show();
    // Bought with starting gold: tick to take the prices out of the character's coins.
    const purse = Object.values(sh.money).some(Boolean);
    const payEl = document.createElement('p');
    payEl.className = 's5-pay';
    if (purse) wrap.append(payEl);
    const paySync = () => {
      const due = log.reduce((t, l) => t + costCp(l.x.cost), 0);
      const on = payEl.querySelector<HTMLInputElement>('[data-pay]')?.checked ?? false;
      payEl.innerHTML = `<label class="cs-check"><input type="checkbox" data-pay${on ? ' checked' : ''} /><span>Pay for these from my coins</span></label> <small>Cost ${(due / 100).toLocaleString()} gp · you have ${esc(Object.entries(sh.money).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', '))}</small>`;
    };
    if (purse) { paySync(); wrap.addEventListener('click', () => setTimeout(paySync)); }
    const pending = ask(root, title, wrap, 'Add to the sheet', async () => {
      if (!payEl.querySelector<HTMLInputElement>('[data-pay]')?.checked) return null;
      return payCp(sh.money, log.reduce((t, l) => t + costCp(l.x.cost), 0)) ? null : 'Not enough coins for all of these. Untick “Pay” or remove some.';
    });
    syncOk();
    const ok = await pending;
    okBtn.disabled = false;
    if (ok && log.length) {
      if (payEl.querySelector<HTMLInputElement>('[data-pay]')?.checked) sh.money = payCp(sh.money, log.reduce((t, l) => t + costCp(l.x.cost), 0)) ?? sh.money;
      for (const l of log) apply(l.x);
      changed();
      status(`Added ${log.length} item${log.length > 1 ? 's' : ''}`);
    }
    draw();
  }

  /**
   * The sheet's spell picker: starts on your classes' lists and the levels you can cast, sorted by spell level;
   * level buttons, a class choice, a school choice and search narrow it; several spells are selected at once.
   */
  async function pickSpells(start: 'spells' | 'other' = 'spells', title = '') {
    const R = await getRules();
    if (!R) return;
    const casters = sh.classes.filter((c) => c.levels > 0 && c.slug && casterOf(c) !== 'none');
    const top = Math.max(d.pact?.level ?? 0, ...d.slots.map((n, i) => (n ? i + 1 : 0)));
    const have = new Set(sh.spells.map((x) => x.slug || x.name.toLowerCase()));
    const lims = spellLimits(sh, R.classes);
    const limLine = lims
      .map((l) => {
        const parts = [l.cantrips ? `${Math.max(0, l.cantrips - l.haveCantrips)} cantrip${l.cantrips - l.haveCantrips === 1 ? '' : 's'}` : '', l.leveled != null ? `${Math.max(0, l.leveled - l.haveLeveled)} ${l.mode === 'known' ? 'spells known' : 'prepared spells'}` : ''].filter(Boolean);
        return `<b>${esc(l.cls)}</b>: ${parts.join(', ')} left`;
      })
      .join(' · ');
    const lvls = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const canCast = (l: number) => l === 0 || l <= top;
    const defaultOn = lvls.filter((l) => !casters.length || canCast(l));
    let on = new Set(defaultOn);
    const paintLvls = () =>
      wrap.querySelectorAll<HTMLElement>('[data-lv]').forEach((b) => {
        const isOn = b.dataset.lv === 'all' ? on.size === defaultOn.length && defaultOn.every((l) => on.has(l)) : on.has(Number(b.dataset.lv));
        b.classList.toggle('is-on', isOn);
        b.setAttribute('aria-pressed', String(isOn));
      });
    let cls = casters.length ? 'mine' : 'any';
    let mode = start;
    // "Other": class options you pick and keep (invocations, maneuvers, infusions, disciplines, blood curses, mutagens…).
    // An option both rule sets have (Metamagic) shows in the sheet's own version only.
    const opts: any[] = (R.options ?? []).filter((x: any, _i: number, all: any[]) => x.rs === sh.ruleset || !all.some((y) => y.rs === sh.ruleset && y.type === x.type && y.name === x.name));
    const olims = optionLimits(sh, opts);
    const oLine = olims.map((l) => `<b>${esc(l.cls)}</b>: ${Math.max(0, l.max - l.have)} ${esc(l.max - l.have === 1 ? l.label.replace(/s$/, '') : l.label)} left`).join(' · ');
    const lvlOf = (name: string) => sh.classes.filter((c) => c.name.toLowerCase() === name.toLowerCase() || base(c.slug) === name.toLowerCase().replace(/\s+/g, '-')).reduce((t, c) => t + c.levels, 0);
    const subOk = (x: any) => {
      const c = sh.classes.find((cc) => cc.name.toLowerCase() === String(x.cls).toLowerCase() || base(cc.slug) === String(x.cls).toLowerCase().replace(/\s+/g, '-'));
      if (!c) return false;
      if (x.type === 'Battle Master Maneuver') return /battle ?master/i.test(c.subclass);
      if (x.type === 'Elemental Discipline') return /four elements/i.test(c.subclass);
      if (x.type === 'mutagen') return /mutant/i.test(c.subclass);
      if (x.type === 'Rune') return /rune ?knight/i.test(c.subclass);
      return true;
    };
    // Level the option's class needs: the prerequisite, else when the feature arrives.
    const FIRST: Record<string, number> = { 'Fighting Style': 1, Metamagic: 3, Rune: 3 };
    const lvlNeed = (x: any) => Math.max(Number(/(\d+)(?:st|nd|rd|th)[ -]level/i.exec(String(x.prerequisite ?? ''))?.[1] ?? 0),
      x.type === 'Fighting Style' && /paladin|ranger/i.test(x.cls) ? 2 : x.type === 'Metamagic' && x.rs === '2024' ? 2 : FIRST[x.type] ?? 0);
    const kindName = (t: string) => String(t ?? '').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());
    const wrap = document.createElement('div');
    wrap.className = 's5-ipick';
    wrap.innerHTML = `<div class="s5-ptabs" role="tablist"><button type="button" role="tab" data-mode-tab="spells" aria-selected="${mode === 'spells'}">Spells</button><button type="button" role="tab" data-mode-tab="other" aria-selected="${mode === 'other'}" title="Class options that aren’t spells: fighting styles, metamagic, invocations, maneuvers, runes, infusions, disciplines, blood curses, mutagens…">Other</button></div>
<p class="cs-hint" data-for="other">Class options you pick and keep: fighting styles, metamagic, eldritch invocations, Battle Master maneuvers, Rune Knight runes, artificer infusions, elemental disciplines, blood curses, crimson rites and mutagens. They go under Talents.${oLine ? ` Still to pick: ${oLine}.` : ''}</p>
<label class="cs-check" data-for="other"><input type="checkbox" data-qual checked /><span>Only what my classes, subclasses and levels allow</span></label>
<div data-for="spells">${limLine ? `<p class="cs-hint" data-left>Still to pick: ${limLine}.</p>` : ''}</div>
<div class="s5-cats" role="group" aria-label="Spell level" data-lvls data-for="spells"><button type="button" class="s5-cat" data-lv="all" aria-pressed="false" title="Every level you can cast">All</button>${lvls.map((l) => `<button type="button" class="s5-cat${on.has(l) ? ' is-on' : ''}" data-lv="${l}" aria-pressed="${on.has(l)}"${casters.length && !canCast(l) ? ' title="Above your spell slots"' : ''}>${l ? ord(l) : 'Cantrips'}</button>`).join('')}</div>
<div class="cs-cx s5-spf"><input type="search" placeholder="Search spells" aria-label="Search spells" data-q />
<select data-cls aria-label="Class list"><option value="mine"${cls === 'mine' ? ' selected' : ''}>My classes’ lists</option>${casters.map((c) => `<option value="${esc(base(c.slug))}">${esc(c.name)} list</option>`).join('')}<option value="any"${cls === 'any' ? ' selected' : ''}>Every class</option></select>
<select data-school data-for="spells" aria-label="School"><option value="">Any school</option>${[...new Set(R.spells.map((x: any) => x.school).filter(Boolean))].sort().map((x) => `<option>${esc(String(x))}</option>`).join('')}</select>
<label class="cs-check s5-both" data-for="spells"><input type="checkbox" data-both /><span>Both rule sets</span></label></div>
<div class="s5-added" data-added hidden></div><ul class="s5-ilist" data-res></ul>`;
    const q = wrap.querySelector<HTMLInputElement>('[data-q]')!;
    const both = wrap.querySelector<HTMLInputElement>('[data-both]')!;
    const qual = wrap.querySelector<HTMLInputElement>('[data-qual]')!;
    const selCls = wrap.querySelector<HTMLSelectElement>('[data-cls]')!;
    const selSchool = wrap.querySelector<HTMLSelectElement>('[data-school]')!;
    const res = wrap.querySelector<HTMLElement>('[data-res]')!;
    const addedEl = wrap.querySelector<HTMLElement>('[data-added]')!;
    const picked = new Map<string, any>();
    const mine = new Set(casters.map((c) => base(c.slug)));
    const row = (x: any) => {
      const onSheet = have.has(x.slug) || have.has(x.name.toLowerCase());
      const sel = picked.has(x.slug);
      return `<li class="s5-irow${sel ? ' is-added' : ''}${onSheet ? ' is-have' : ''}" data-key="${esc(x.slug)}" data-tip="spell:${esc(x.slug)}"><span class="s5-iname">${esc(x.name)}${x.rs !== sh.ruleset ? ` <small>(${esc(x.rs)})</small>` : ''}</span><small class="s5-idet">${esc([x.level ? `${ord(x.level)} level` : 'Cantrip', x.school, (x.classes ?? []).map((c: string) => base(c).replace(/-/g, ' ').replace(/\b\w/g, (m: string) => m.toUpperCase())).join(', '), casters.length && x.level > top ? 'above your spell slots' : ''].filter(Boolean).join(' · '))}</small>
<span class="s5-iacts">${tipb(`${x.type !== undefined ? 'option' : 'spell'}:${x.slug}`, x.name)}${onSheet ? '<small class="s5-have">On the sheet</small>' : `<button type="button" class="s5-ib is-add" data-tog="${esc(x.slug)}" aria-pressed="${sel}">${sel ? '✓ Selected' : '+ Select'}</button>`}</span></li>`;
    };
    const optRow = (x: any) => {
      const onSheet = sh.talents.some((t) => t.slug === x.slug);
      const sel = picked.has(x.slug);
      return `<li class="s5-irow${sel ? ' is-added' : ''}${onSheet ? ' is-have' : ''}" data-key="${esc(x.slug)}" data-tip="option:${esc(x.slug)}"><span class="s5-iname">${esc(x.name)}</span><small class="s5-idet">${esc([x.cls, x.prerequisite && `needs ${String(x.prerequisite).replace(/\*/g, '')}`].filter(Boolean).join(' · '))}</small>
<span class="s5-iacts">${tipb(`${x.type !== undefined ? 'option' : 'spell'}:${x.slug}`, x.name)}${onSheet ? '<small class="s5-have">On the sheet</small>' : `<button type="button" class="s5-ib is-add" data-tog="${esc(x.slug)}" aria-pressed="${sel}">${sel ? '✓ Selected' : '+ Select'}</button>`}</span></li>`;
    };
    const showOther = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const list = opts
        .filter((x) => !qual.checked || (subOk(x) && lvlNeed(x) <= lvlOf(x.cls)))
        .filter((x) => words.every((w) => x.name.toLowerCase().includes(w)))
        .sort((a, b) => String(a.type).localeCompare(String(b.type)) || String(a.cls).localeCompare(String(b.cls)) || a.name.localeCompare(b.name));
      let ty = '';
      res.innerHTML = list.length
        ? list.map((x) => {
            const g = `${x.type}|${x.cls}`;
            const h = g !== ty ? `<li class="s5-lvh">${esc(kindName(x.type))} · ${esc(x.cls)}</li>` : '';
            ty = g;
            return h + optRow(x);
          }).join('')
        : `<li class="s5-empty">${qual.checked ? 'Your classes have no options like these at this level. Untick “Only what my classes… allow” to see them all.' : 'Nothing found.'}</li>`;
    };
    const paintMode = () => {
      wrap.querySelectorAll<HTMLElement>('[data-for]').forEach((el) => (el.hidden = el.dataset.for !== mode));
      selCls.hidden = mode === 'other';
      wrap.querySelectorAll<HTMLElement>('[data-mode-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.modeTab === mode)));
      q.placeholder = mode === 'other' ? 'Search options' : 'Search spells';
    };
    const show = () => {
      if (mode === 'other') return showOther();
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const list = R.spells
        .filter((x: any) => (both.checked || x.rs === sh.ruleset) && on.has(x.level ?? 0))
        .filter((x: any) => cls === 'any' || (x.classes ?? []).some((c: string) => (cls === 'mine' ? mine.has(base(c)) : base(c) === cls)))
        .filter((x: any) => !selSchool.value || x.school === selSchool.value)
        .filter((x: any) => words.every((w) => x.name.toLowerCase().includes(w)))
        .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0) || a.name.localeCompare(b.name));
      let lv = -1;
      res.innerHTML = list.length
        ? list.slice(0, 400).map((x: any) => {
            const h = x.level !== lv ? `<li class="s5-lvh">${x.level ? `${ord(x.level)} level` : 'Cantrips'}</li>` : '';
            lv = x.level;
            return h + row(x);
          }).join('')
        : '<li class="s5-empty">No spells match. Turn on more levels above, or choose “Every class”.</li>';
    };
    const okBtn = root.querySelector<HTMLButtonElement>('[data-dlg] [data-dlg-ok]')!;
    // "Still to pick" counts down as spells are selected, and says when a selection goes over.
    const leftEl = wrap.querySelector<HTMLElement>('[data-left]');
    const paintLeft = () => {
      if (!leftEl) return;
      const sel = [...picked.values()].filter((x) => x.level !== undefined);
      const forCls = (name: string) => {
        const c = casters.find((cc) => cc.name === name);
        return sel.filter((x) => casters.length < 2 || (x.classes ?? []).some((s2: string) => base(s2) === base(c?.slug ?? '')));
      };
      const word = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      const part = (max: number | null, have: number, add: number, one: string, many: string, book = false) => {
        if (max == null || (!max && !add)) return '';
        const left = max - have - add;
        if (left < 0 && book) return `${word(max - have, 'spell', 'spells')} to prepare (${left === -1 ? 'the other one goes' : `the other ${-left} go`} in your spellbook, unprepared)`;
        return left > 0 ? `${word(left, one, many)} left` : left === 0 ? `${many} done ✓` : `<span class="s5-over">${word(-left, one, many)} too many</span>`;
      };
      leftEl.innerHTML = `Still to pick: ${lims
        .map((l) => {
          const mine2 = forCls(l.cls);
          const c0 = mine2.filter((x) => !x.level).length;
          const c1 = mine2.filter((x) => x.level).length;
          const parts = [part(l.cantrips, l.haveCantrips, c0, 'cantrip', 'cantrips'), part(l.leveled, l.haveLeveled, c1, l.mode === 'known' ? 'spell known' : 'prepared spell', l.mode === 'known' ? 'spells known' : 'prepared spells', l.mode === 'spellbook')].filter(Boolean);
          return `<b>${esc(l.cls)}</b>: ${parts.join(', ')}`;
        })
        .join(' · ')}.`;
    };
    const sync = () => {
      paintLeft();
      okBtn.textContent = picked.size ? `Add ${picked.size} to the sheet` : 'Add to the sheet';
      okBtn.disabled = !picked.size;
      addedEl.hidden = !picked.size;
      addedEl.innerHTML = picked.size ? `<span class="s5-added-l">Selected:</span>${[...picked.values()].map((x) => `<button type="button" class="s5-chip" data-tog="${esc(x.slug)}">${esc(x.name)} <span aria-hidden="true">×</span></button>`).join('')}` : '';
    };
    wrap.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const mt = t.closest<HTMLElement>('[data-mode-tab]');
      if (mt) {
        mode = mt.dataset.modeTab as 'spells' | 'other';
        paintMode();
        return show();
      }
      // A level button shows that level alone (tap it again, or All, for every level you can cast);
      // Ctrl/Cmd/Shift-click adds or removes one level from what is shown.
      const lb = t.closest<HTMLElement>('[data-lv]');
      if (lb) {
        const v = lb.dataset.lv!;
        const l = Number(v);
        const solo = on.size === 1 && on.has(l);
        if (v === 'all' || solo) on = new Set(defaultOn);
        else if ((e as MouseEvent).ctrlKey || (e as MouseEvent).metaKey || (e as MouseEvent).shiftKey) {
          if (on.has(l) && on.size > 1) on.delete(l);
          else on.add(l);
        } else on = new Set([l]);
        paintLvls();
        return show();
      }
      const k = t.closest<HTMLElement>('[data-tog]')?.dataset.tog ?? (t.closest('.s5-iacts, .s5-added') ? null : t.closest<HTMLElement>('.s5-irow:not(.is-have)')?.dataset.key);
      if (!k) return;
      const x = R.spells.find((y: any) => y.slug === k) ?? opts.find((y) => y.slug === k);
      if (!x) return;
      if (picked.has(k)) picked.delete(k);
      else picked.set(k, x);
      sync();
      show();
    });
    q.addEventListener('input', show);
    both.addEventListener('change', show);
    qual.addEventListener('change', show);
    selSchool.addEventListener('change', show);
    paintMode();
    paintLvls();
    selCls.addEventListener('change', () => ((cls = selCls.value), show()));
    show();
    const pending = ask(root, title || 'Add spells and class options', wrap, 'Add to the sheet');
    sync();
    const ok = await pending;
    okBtn.disabled = false;
    if (ok && picked.size) {
      for (const x of picked.values()) {
        if (x.type !== undefined && x.level === undefined) {
          sh.talents.push({ name: x.name, slug: x.slug, source: [kindName(x.type), x.cls].filter(Boolean).join(' · '), text: x.t ?? '', uses: '' });
          continue;
        }
        const c = sh.classes.find((cc) => x.classes?.some((s2: string) => base(s2) === base(cc.slug || cc.name.toLowerCase())));
        sh.spells.push({ name: x.name, slug: x.slug, level: x.level ?? 0, cls: c?.name ?? '', prepared: roomToPrepare(sh, R.classes, c?.name ?? '', x.level ?? 0), notes: '' });
      }
      changed(true);
      status(`Added ${picked.size}`);
    }
  }

  // ------------------------------------------------------------------------------------------ the Codex
  /** `o.title`/`o.hint`: wizard step text; `o.level`: ask the starting level too (wizard class step). */
  async function pickFromCodex(kind: string, o: { title?: string; hint?: string; level?: boolean } = {}) {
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
    // 2024 lineages (Elven Lineage: Drow…) are asked for when their race is chosen, so the list shows the races only.
    if (kind === 'species') (items = R.species.filter((x) => !(x.parent && x.rs === '2024'))), (title = 'Choose a race'), (sub = (x) => [x.source, x.parent ? 'subrace' : ''].filter(Boolean).join(' · '));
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
    if (kind === 'option') (items = R.options ?? []), (title = 'Add a talent'), (sub = (x) => [x.type, x.cls, x.prerequisite, x.source].filter(Boolean).join(' · '));
    if (kind === 'magic') (items = R.magic), (title = 'Add a magic item'), (sub = (x) => [x.type, x.rarity, x.attunement && 'attunement'].filter(Boolean).join(' · '));

    const tipKind = kind === 'weapon' ? 'equipment' : kind === 'feat' ? 'option' : kind;
    const wrap = document.createElement('div');
    wrap.innerHTML = `${o.hint ? `<p class="cs-hint">${o.hint}</p>` : ''}${o.level ? '<label class="cs-hf s5-dlgf"><input name="lv" inputmode="numeric" value="1" /><span>Starting level in this class</span></label>' : ''}<div class="cs-cx"><input type="search" placeholder="Search" aria-label="Search" data-q /><label class="cs-check s5-both"><input type="checkbox" data-both /><span>Both rule sets</span></label></div><ul class="cs-cx-list" data-res></ul>`;
    const q = wrap.querySelector<HTMLInputElement>('[data-q]')!;
    const both = wrap.querySelector<HTMLInputElement>('[data-both]')!;
    const res = wrap.querySelector<HTMLElement>('[data-res]')!;
    let chosen: any = null;
    const show = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const ql = q.value.trim().toLowerCase();
      // Exact and prefix matches first; subraces and variants after the main races.
      const rank = (x: any) => { const nm = x.name.toLowerCase(); return (nm === ql ? 0 : nm.startsWith(ql) ? 1 : 2) + (x.parent ? 3 : 0); };
      const hits = items
        .filter((x) => (both.checked || sameRules(x)) && words.every((w) => x.name.toLowerCase().includes(w)))
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, 150);
      res.innerHTML = hits.length
        ? hits.map((x) => `<li class="s5-prow" data-tip="${tipKind}:${esc(x.slug)}">${tipb(`${tipKind}:${x.slug}`, x.name)}<button type="button" data-slug="${esc(x.slug)}"><span>${esc(x.name)}${x.rs !== sh.ruleset ? ` <small>(${esc(x.rs)})</small>` : ''}</span><small>${esc(sub(x))}</small></button></li>`).join('')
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
    const v = await ask(root, o.title ?? title, wrap, '');
    if (!v || !chosen) return false;
    pickedLevel = Math.max(1, Math.min(20, Math.trunc(Number(v.lv) || 1)));
    await applyPick(kind, chosen, R);
    return true;
  }
  let pickedLevel = 1;

  /** ?add=kind:slug from an entry page's "+ Character": apply it as the matching Codex pick, once. */
  function addFromEntry(q: string, R: Rules) {
    const u = new URL(location.href);
    u.searchParams.delete('add');
    window.history.replaceState(null, '', u.toString());
    const [kind, slug] = [q.slice(0, q.indexOf(':')), q.slice(q.indexOf(':') + 1)];
    const list: Record<string, any[]> = { class: R.classes, species: R.species, background: R.backgrounds, feat: R.feats, spell: R.spells, equipment: R.equipment, magic: R.magic, option: R.options ?? [] };
    const x = list[kind]?.find((y) => y.slug === slug);
    if (!x) return status(`Could not find ${slug} to add`, true);
    if (readonly) return status(`Unlock the sheet (PIN) to add ${x.name}`, true);
    if (x.rs && x.rs !== sh.ruleset) status(`Note: ${x.name} is from the ${x.rs} rules; this sheet uses ${sh.ruleset}.`);
    setTab(kind === 'spell' || kind === 'option' ? 'spells' : kind === 'equipment' || kind === 'magic' ? 'gear' : kind === 'feat' ? 'features' : 'build');
    applyPick(kind, x, R);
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
    if (kind === 'option') {
      const kindName = String(x.type ?? '').replace(/[-_]/g, ' ').replace(/^./, (c: string) => c.toUpperCase());
      sh.talents.push({ name: x.name, slug: x.slug, source: [kindName, x.cls].filter(Boolean).join(' · '), text: x.t ?? '', uses: '' });
      changed(true);
      return status(`Added ${x.name}`);
    }
    if (kind === 'spell') {
      const cls = sh.classes.find((c) => x.classes.some((s: string) => base(s) === base(c.slug || c.name.toLowerCase())));
      sh.spells.push({ name: x.name, slug: x.slug, level: x.level ?? 0, cls: cls?.name ?? '', prepared: roomToPrepare(sh, R.classes, cls?.name ?? '', x.level ?? 0), notes: '' });
    }
    if (kind === 'weapon' || kind === 'equipment') {
      const { item, attack } = itemFromCodex(x);
      sh.inventory.push(item);
      if (attack) sh.attacks.push(attack);
    }
    if (kind === 'magic') {
      const { item, attack } = magicItemFromCodex(x, rulesCache?.equipment ?? []);
      sh.inventory.push(item);
      if (attack) sh.attacks.push(attack);
    }
    changed(true);
    status(`Added ${x.name}`);
  }

  // ------------------------------------------------------------------------------------------ building
  /** The languages a race gives (fixed ones and how many to choose), or null when the Codex doesn't say (2024 races: a rule, not the race). */
  const raceLanguages = (x: any, R: Rules): { fixed: string[]; choose: number } | null => {
    if (!x || x.rs === '2024') return null;
    const parent = x.parent ? R.species.find((p) => p.slug === x.parent) : null;
    const traits = speciesTraits(x, parent, R.species);
    const extra = traits.filter((t) => /^extra language$/i.test(t.n)).length;
    const k = x.languages ?? parent?.languages;
    if (k) return { fixed: k.fixed ?? [], choose: (k.choose ?? 0) + extra };
    const lt = traits.find((t) => /^languages?$/i.test(t.n));
    if (!lt) return null;
    const r = languagesFromText(lt.t);
    return { fixed: r.fixed, choose: r.choose + extra };
  };
  const getRules = async (): Promise<Rules | null> => {
    try {
      return (rulesCache ??= await rules());
    } catch (e: any) {
      status(e.message, true);
      return null;
    }
  };
  const abSel = (name: string, from: readonly Ab[], blank = '—', pre = '') =>
    `<select data-${name}><option value="">${blank}</option>${from.map((a) => `<option value="${a}"${a === pre ? ' selected' : ''}>${AB_NAME[a]}</option>`).join('')}</select>`;
  const pickAb = (wrap: HTMLElement, name: string) => (wrap.querySelector<HTMLSelectElement>(`[data-${name}]`)?.value ?? '') as Ab | '';
  const scoreNow = (a: Ab) => d.scores[a];
  /**
   * A live table under an ability-score choice: each score now, the bonus being picked, the result and its modifier.
   * `replace` names the grant this choice replaces (the old species or background), whose bonus is taken out first.
   */
  const abPreview = (wrap: HTMLElement, calc: () => [Ab | '', number][], replace?: string) => {
    const old = (replace && sh.grants.find((g) => g.src === replace)?.ab) || {};
    const box = document.createElement('div');
    box.className = 's5-abprev';
    wrap.append(box);
    const paint = () => {
      const add: Partial<Record<Ab, number>> = {};
      for (const [a, v] of calc()) if (a) add[a] = (add[a] ?? 0) + v;
      box.innerHTML = `<table class="cs-t"><caption>Your ability scores with this choice</caption><thead><tr><th>Ability</th><th>Base</th><th>Bonus</th><th>Total</th><th>Mod</th></tr></thead><tbody>${ABILITIES.map((a) => {
        const base = d.scores[a] - (old[a] ?? 0);
        const plus = add[a] ?? 0;
        const tot = base + plus;
        return `<tr${plus ? ' class="is-up"' : ''}><th scope="row">${AB_NAME[a]}</th><td>${base}</td><td>${plus ? `+${plus}` : ''}</td><td><b>${tot}</b></td><td><b>${signed(Math.floor((tot - 10) / 2))}</b></td></tr>`;
      }).join('')}</tbody></table>`;
    };
    wrap.addEventListener('change', paint);
    paint();
  };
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
      html.push(`<fieldset class="s5-fs"><legend>Expertise: choose ${p.expertise} proficient skill${p.expertise > 1 ? 's' : ''}</legend><div class="s5-skillpick">${SKILLS.filter(([, n]) => !p.expertiseFrom.length || p.expertiseFrom.includes(n)).map(([k, n]) => {
        const has = sh.skills[k] === 2 || d.granted.skills[k]?.expert;
        return `<label class="cs-check"><input type="checkbox" data-exp value="${esc(n)}"${has ? ' disabled' : ''} /><span>${esc(n)}${has ? ' (expert)' : ''}</span></label>`;
      }).join('')}</div><p class="cs-hint">Only skills you are proficient in can be picked; tick skills above first. Thieves’ Tools expertise: note it on the Tools line.</p></fieldset>`);
    if (p.asi)
      html.push(`<fieldset class="s5-fs"><legend>Ability Score Improvement</legend>
<label class="cs-check"><input type="radio" name="asim" value="asi" checked /><span>Increase scores:</span></label> ${abSel('asi1', ABILITIES)} +1 and ${abSel('asi2', ABILITIES)} +1 <small>(the same twice is +2; maximum 20)</small><br />
<label class="cs-check"><input type="radio" name="asim" value="feat" /><span>Or a feat:</span></label> <select data-feat><option value="">Choose…</option>${featOptions(cls.rs, (f) => !/epic|origin|fighting/.test(f.category ?? ''))}</select>
<div data-featbox></div></fieldset>`);
    if (p.boon)
      html.push(`<fieldset class="s5-fs"><legend>Epic Boon</legend><select data-feat><option value="">Choose…</option>${featOptions(cls.rs, (f) => /epic/.test(f.category ?? ''))}</select><div data-featbox></div></fieldset>`);
    // 2024: a Fighting Style is a feat of the fighting-style kind, picked with the level (and taken back with it).
    const fsAsk = cls.rs === '2024' && p.features.some((f) => /^(fighting style|additional fighting style)$/i.test(f.n));
    if (fsAsk)
      html.push(`<label class="cs-hf s5-dlgf"><select data-fstyle><option value="">Choose…</option>${featOptions(cls.rs, (f) => /fighting/.test(f.category ?? '') && !sh.features.some((x) => x.name === f.name))}</select><span>Fighting Style (a feat; Defense or Great Weapon Fighting suit most)</span></label>`);
    // Metamagic: the options this level gives (two at once), from the class options of the class's rule set.
    const mmList = p.metamagic ? (R.options ?? []).filter((x: any) => x.type === 'Metamagic' && x.rs === cls.rs).sort((a: any, b: any) => a.name.localeCompare(b.name)) : [];
    const mmHave = (x: any) => sh.talents.some((t) => t.slug === x.slug || t.name.toLowerCase() === x.name.toLowerCase()) || sh.features.some((f) => f.name.toLowerCase() === `metamagic: ${x.name.toLowerCase()}`);
    const mmOpen = mmList.filter((x: any) => !mmHave(x)).length;
    if (mmList.length)
      html.push(`<fieldset class="s5-fs"><legend>Metamagic: choose ${p.metamagic}</legend><div class="s5-skillpick">${mmList
        .map((x: any) => `<label class="cs-check"><input type="checkbox" data-mm value="${esc(x.slug)}"${mmHave(x) ? ' disabled' : ''} /><span>${esc(x.name)}${mmHave(x) ? ' (have)' : ''}</span></label>`)
        .join('')}</div></fieldset>`);
    for (const o of p.options)
      html.push(`<label class="cs-hf s5-dlgf"><select data-opt=""${esc(o.parent)}"><option value="">Choose…</option>${o.list.map((f) => `<option value="${esc(f.n)}">${esc(f.n.slice(o.parent.length + 2))}</option>`).join('')}</select><span>${esc(o.parent)}</span></label>`);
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
    if (p.asi || p.boon)
      abPreview(wrap, () => {
        const featMode = p.boon || wrap.querySelector<HTMLInputElement>('input[name="asim"]:checked')?.value === 'feat';
        if (!featMode) return [[pickAb(wrap, 'asi1'), 1], [pickAb(wrap, 'asi2'), 1]];
        if (!fa) return [];
        return fa.asi ? [[pickAb(wrap, 'fa1'), 1], [pickAb(wrap, 'fa2'), 1]] : [[pickAb(wrap, 'fa1'), fa.n]];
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
    // Expertise: only skills the character is proficient in (already, or ticked above in this dialog) can be picked.
    const syncExp = () => {
      const ticked = new Set([...wrap.querySelectorAll<HTMLInputElement>('[data-skill]:checked')].map((x) => x.value.toLowerCase()));
      wrap.querySelectorAll<HTMLInputElement>('[data-exp]').forEach((x) => {
        const k = SKILL_BY_NAME[x.value.toLowerCase()];
        const expert = sh.skills[k] === 2 || d.granted.skills[k]?.expert;
        const prof = sh.skills[k] > 0 || !!d.granted.skills[k] || ticked.has(x.value.toLowerCase());
        x.disabled = !!expert || !prof;
        if (x.disabled && !expert) x.checked = false;
        x.closest('label')?.classList.toggle('is-off', x.disabled);
      });
    };
    wrap.addEventListener('change', (e) => {
      if ((e.target as HTMLElement).matches('[data-skill]')) syncExp();
    });
    syncExp();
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
      if (fsAsk && !wrap.querySelector<HTMLSelectElement>('[data-fstyle]')!.value) return 'Choose a Fighting Style.';
      if (mmList.length) {
        const mm = [...wrap.querySelectorAll<HTMLInputElement>('[data-mm]:checked')].map((x) => mmList.find((y: any) => y.slug === x.value)).filter(Boolean);
        const need = Math.min(p.metamagic, mmOpen);
        if (mm.length > p.metamagic) return `Choose at most ${p.metamagic} Metamagic options.`;
        if (mm.length < need) return `Choose ${need} Metamagic option${need === 1 ? '' : 's'}.`;
        ch.metamagic = mm.map((x: any) => ({ name: x.name, slug: x.slug, t: x.t ?? '' }));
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
    const before = new Set(sh.grants.map((g) => g.src));
    applyLevel(sh, p, choices);
    const fs = fsAsk ? R.feats.find((f) => f.slug === wrap.querySelector<HTMLSelectElement>('[data-fstyle]')!.value) : null;
    if (fs) addFeature(fs.name, `Feat, ${cls.name} ${p.level}`, fs.t ?? '');
    changed(true);
    status(`${cls.name} ${p.level} added`);
    const fsrc = sh.grants.find((g) => !before.has(g.src) && g.src.endsWith(':feat'))?.src;
    const ft = choices?.feat ? R.feats.find((x) => x.slug === choices!.feat!.slug) : null;
    if (fsrc && ft) await featFollowUp(ft, fsrc);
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

  /** Removes a class with everything its levels gave; asks first. Changing class = remove it, then choose another. */
  async function removeClass(i: number) {
    const c = sh.classes[i];
    if (!c) return;
    const only = sh.classes.length === 1;
    const ok = await ask(root, `Remove ${c.name || 'this class'}${c.levels ? ` (level ${c.levels})` : ''}?`, `<p>Takes back every ${esc(c.name || 'class')} level: its hit points, features, saving throws, skills and choices. Race, background, scores and gear stay.${only ? ' Then choose the new class.' : ''}</p>`, only ? 'Remove and choose another' : 'Remove the class');
    if (!ok) return;
    if (c.slug) {
      const key = c.slug;
      for (let n = c.levels; n > 0; n--) {
        const j = sh.classes.findIndex((x) => x.slug === key);
        if (j < 0) break;
        removeLevel(sh, j);
      }
    }
    const j = sh.classes.indexOf(c);
    if (j >= 0) sh.classes.splice(j, 1);
    if (!sh.classes.length) sh.masteries = [];
    changed(true);
    status(`${c.name || 'Class'} removed`);
    if (only) {
      const R = await getRules();
      if (R) await pickFromCodex('class', { title: 'Choose your new class' });
    }
  }

  function ungrant(src: string) {
    const g = sh.grants.find((x) => x.src === src);
    sh.grants = sh.grants.filter((x) => x.src !== src);
    if (g && src.startsWith('feat:')) sh.features = sh.features.filter((f) => !(f.name === g.label && f.source.startsWith('Feat')));
    changed(true);
  }

  async function chooseSpecies(x0: any, R: Rules) {
    const parentOf = (sp: any) => (sp?.parent ? R.species.find((p) => p.slug === sp.parent) ?? null : null);
    const parent0 = parentOf(x0);
    // A 2024 race with lineages (Elf, Gnome, Tiefling, Goliath, Dragonborn) asks which one; its shared traits decide the rest.
    // 2014: a race with subraces (Elf: High, Wood, Drow…) asks which one; Dwarf, Elf, Gnome and Halfling need one.
    const subs14 = x0.rs === '2014' && !x0.parent ? R.species.filter((k) => k.parent === x0.slug && k.rs === '2014') : [];
    const subNeeded = /^(dwarf|elf|gnome|halfling)$/.test(x0.slug);
    const kids = subs14.length ? subs14 : lineagesOf(x0, R.species);
    const traits0 = speciesTraits(x0, parent0, R.species);
    const b = speciesBonuses([...(parent0?.bonuses ?? []), ...(x0.bonuses ?? [])]);
    const sk = speciesSkills(traits0);
    const origin = sh.ruleset === '2024' && speciesOriginFeat(traits0);
    const fromOthers = granted({ ...sh, grants: sh.grants.filter((g) => g.src !== 'species') }).skills;
    const hasSkill = (n: string) => { const k = SKILL_BY_NAME[n.toLowerCase()]; return !!k && (sh.skills[k] > 0 || !!fromOthers[k]); };
    let ab: Partial<Record<Ab, number>> = { ...b.fixed };
    let x = x0;
    let skillsPicked: string[] = [];
    let feat: any = null;
    if (kids.length || b.any.length || sk.choose.length || origin) {
      const wrap = document.createElement('div');
      wrap.className = 's5-lvl';
      const linLabel = subs14.length ? 'Subrace' : /:/.test(kids[0]?.name ?? '') ? kids[0].name.split(':')[0] : 'Lineage';
      const html: string[] = [];
      if (kids.length)
        html.push(`<label class="cs-hf s5-dlgf"><select data-lineage><option value="">${subs14.length && !subNeeded ? 'None (the base race)' : 'Choose…'}</option>${kids.map((k: any) => `<option value="${esc(k.slug)}">${esc(k.name.replace(/^[^:]*:\s*/, ''))}</option>`).join('')}</select><span>${esc(linLabel)}</span></label>`);
      // 2014 subraces: show the ability increases, updated when the subrace changes.
      const abLine = (bon: Partial<Record<Ab, number>>) => Object.keys(bon).length ? `<b>Ability scores:</b> ${esc(Object.entries(bon).map(([a, v]) => `${AB_NAME[a as Ab]} +${v}`).join(', '))}` : '';
      if (subs14.length && !b.any.length) html.push(`<p data-subab>${abLine(b.fixed)}</p>`);
      if (b.any.length)
        html.push(`${Object.keys(b.fixed).length ? `<p>Fixed: ${esc(Object.entries(b.fixed).map(([a, v]) => `${a.toUpperCase()} +${v}`).join(', '))}</p>` : ''}${b.any
          .map((v, i) => `<p>${abSel(`sp${i}`, ABILITIES, 'Choose…')} +${v}</p>`)
          .join('')}<p class="cs-hint">Each increase goes to a different score.</p>`);
      if (sk.fixed.length) html.push(`<p><b>Skills:</b> ${esc(sk.fixed.join(', '))}</p>`);
      sk.choose.forEach((c, gi) =>
        html.push(`<fieldset class="s5-fs"><legend>${esc(c.trait)}: choose ${c.n} skill${c.n > 1 ? 's' : ''}</legend><div class="s5-skillpick">${c.from
          .map((n) => `<label class="cs-check"><input type="checkbox" data-ssk="${gi}" value="${esc(n)}"${hasSkill(n) ? ' disabled' : ''} /><span>${esc(n)}${hasSkill(n) ? ' (have)' : ''}</span></label>`)
          .join('')}</div></fieldset>`),
      );
      if (origin)
        html.push(`<label class="cs-hf s5-dlgf"><select data-ofeat><option value="">Choose…</option>${featOptions(sh.ruleset, (f) => /origin/i.test(f.category ?? ''))}</select><span>Versatile: an Origin feat (Skilled is recommended)</span></label>`);
      wrap.innerHTML = html.join('');
      if (subs14.length && !b.any.length)
        wrap.querySelector('[data-lineage]')?.addEventListener('change', (e) => {
          const k = kids.find((y: any) => y.slug === (e.target as HTMLSelectElement).value);
          wrap.querySelector('[data-subab]')!.innerHTML = abLine(k ? speciesBonuses([...(x0.bonuses ?? []), ...(k.bonuses ?? [])]).fixed : b.fixed);
        });
      if (b.any.length) abPreview(wrap, () => [...(Object.entries(b.fixed) as [Ab, number][]), ...b.any.map((v, i) => [pickAb(wrap, `sp${i}`), v] as [Ab | '', number])], 'species');
      const ok = await ask(root, `Race: ${x0.name}`, wrap, 'Apply', async () => {
        if (kids.length && (!subs14.length || subNeeded) && !wrap.querySelector<HTMLSelectElement>('[data-lineage]')!.value) return `Choose your ${linLabel.toLowerCase()}.`;
        const picks = b.any.map((_, i) => pickAb(wrap, `sp${i}`));
        if (picks.some((a) => !a)) return 'Choose a score for each increase.';
        if (new Set(picks).size < picks.length) return 'Choose different scores.';
        skillsPicked = [];
        for (const [gi, c] of sk.choose.entries()) {
          const got = [...wrap.querySelectorAll<HTMLInputElement>(`[data-ssk="${gi}"]:checked`)].map((i) => i.value);
          if (got.length !== c.n) return `${c.trait}: choose ${c.n} skill${c.n > 1 ? 's' : ''}.`;
          skillsPicked.push(...got);
        }
        if (origin && !wrap.querySelector<HTMLSelectElement>('[data-ofeat]')!.value) return 'Choose an Origin feat.';
        return null;
      });
      if (!ok) return;
      b.any.forEach((v, i) => {
        const a = pickAb(wrap, `sp${i}`) as Ab;
        ab[a] = (ab[a] ?? 0) + v;
      });
      const lin = wrap.querySelector<HTMLSelectElement>('[data-lineage]')?.value;
      if (lin) x = kids.find((k: any) => k.slug === lin) ?? x0;
      if (lin && subs14.length) ab = { ...speciesBonuses([...(x0.bonuses ?? []), ...(x.bonuses ?? [])]).fixed, ...Object.fromEntries(Object.entries(ab).filter(([a]) => !(a in b.fixed))) };
      const fs = wrap.querySelector<HTMLSelectElement>('[data-ofeat]')?.value;
      if (fs) feat = R.feats.find((f) => f.slug === fs) ?? null;
    }
    const parent = parentOf(x);
    const traits = speciesTraits(x, parent, R.species);
    const name = x !== x0 ? `${x0.name} (${x.name.replace(/^[^:]*:\s*/, '')})` : x.name;
    const old = sh.species.name;
    if (old) {
      sh.features = sh.features.filter((f) => f.source !== old);
      sh.spells = sh.spells.filter((sp) => sp.cls !== old); // the old race's cantrip
    }
    // The old race's feat (the 2024 Human's Versatile) goes with it.
    const oldFeat = sh.grants.find((g) => g.src === 'spfeat');
    if (oldFeat) {
      sh.grants = sh.grants.filter((g) => g.src !== 'spfeat');
      sh.features = sh.features.filter((f) => !/\(race feat\)$/.test(f.source));
      sh.spells = sh.spells.filter((sp) => sp.notes !== 'race feat' && !sp.notes.startsWith('race feat,'));
    }
    sh.species = { slug: x.slug, name };
    const speed = Math.max(Number(x.speed ?? parent?.speed ?? 0), speciesSpeed(traits) ?? 0);
    if (speed) sh.combat.speed = speed;
    const size = x.size ?? parent?.size;
    if (size && /^(tiny|small|medium|large)/i.test(size)) sh.header.size = size.split(/\s/)[0].replace(/^\w/, (m: string) => m.toUpperCase());
    for (const t of traits) if (!SPECIES_SKIP.test(t.n)) addFeature(t.n, name, t.t);
    sh.grants = sh.grants.filter((g) => g.src !== 'species');
    const skills = [...sk.fixed, ...skillsPicked].map((n) => SKILL_BY_NAME[n.toLowerCase()]).filter(Boolean);
    // Languages the race names (2014 SRD races from the SRD, others from their Languages trait); a choice comes later.
    const langs = raceLanguages(x, R)?.fixed ?? [];
    const hp = traits.reduce((t, tr) => t + hpPerLevelOf(tr.t), 0);
    // 2014 race choices written in the trait text: a tool ("artisan's tools of your choice: smith's tools, …")
    // and a cantrip ("one cantrip of your choice from the wizard spell list").
    const toolTr = traits.find((t) => /tool/i.test(t.n) && /of your choice:/i.test(t.t));
    const toolOpts = toolTr ? toolTr.t.split(/of your choice:\s*/i)[1].replace(/\.\s*$/, '').split(/,\s*(?:or\s+)?|\s+or\s+/).map((x: string) => x.trim()).filter(Boolean) : [];
    const canTr = traits.find((t) => /one cantrip of your choice f[ro]+m the (\w+) spell list/i.test(t.t));
    const canList = canTr ? /f[ro]+m the (\w+) spell list/i.exec(canTr.t)![1].toLowerCase() : '';
    const canAb = canTr ? ABILITIES.find((a) => new RegExp(`${AB_NAME[a]} is your spellcasting ability`, 'i').test(canTr.t)) : undefined;
    const cantrips = canList ? (R.spells ?? []).filter((x: any) => x.level === 0 && x.rs === sh.ruleset && (x.classes ?? []).includes(canList)).sort((a: any, b: any) => a.name.localeCompare(b.name)) : [];
    let tool = '';
    if (toolOpts.length || cantrips.length) {
      const v = await ask(root, `Race: ${name}`, `${toolOpts.length ? `<label class="cs-hf s5-dlgf"><select name="tool"><option value="">Choose…</option>${toolOpts.map((t: string) => `<option>${esc(t.replace(/^\w/, (m) => m.toUpperCase()))}</option>`).join('')}</select><span>${esc(toolTr!.n)}: choose one</span></label>` : ''}${cantrips.length ? `<label class="cs-hf s5-dlgf"><select name="cantrip"><option value="">Choose…</option>${cantrips.map((x: any) => `<option value="${esc(x.slug)}">${esc(x.name)}</option>`).join('')}</select><span>${esc(canTr!.n)}: one ${esc(canList)} cantrip${canAb ? ` (${AB_NAME[canAb]})` : ''}</span></label>` : ''}`, 'Apply', async (v) =>
        (toolOpts.length && !v.tool) || (cantrips.length && !v.cantrip) ? 'Make each choice.' : null);
      if (v) {
        tool = v.tool ?? '';
        const c = cantrips.find((x: any) => x.slug === v.cantrip);
        if (c && !sh.spells.some((y) => y.slug === c.slug)) sh.spells.push({ name: c.name, slug: c.slug, level: 0, cls: name, prepared: true, notes: `${name}${canAb ? `, ${AB_NAME[canAb]}` : ''}` });
      }
    }
    if (Object.keys(ab).length || skills.length || langs.length || hp || tool)
      setGrant(sh, { src: 'species', label: name, ...(Object.keys(ab).length ? { ab } : {}), ...(skills.length ? { skills } : {}), ...(langs.length ? { languages: langs } : {}), ...(hp ? { hp } : {}), ...(tool ? { tools: [tool] } : {}) });
    changed(true);
    status(`Race: ${name}`);
    if (feat) await chooseFeat(feat, { src: 'spfeat', source: `${feat.name} (race feat)`, note: 'race feat' });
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
<label class="cs-check"><input type="radio" name="bgm" value="21" checked /><span>+2 and +1:</span></label> ${abSel('bg2', opts, '—', [...opts].sort((p, q) => scoreNow(q) - scoreNow(p))[0])} +2, ${abSel('bg1', opts, '—', [...opts].sort((p, q) => scoreNow(q) - scoreNow(p))[1])} +1<br />
<label class="cs-check"><input type="radio" name="bgm" value="111" /><span>+1 to all three</span></label></fieldset>`);
    if (bs.fixed.length) html.push(`<p><b>Skills:</b> ${esc(bs.fixed.join(', '))}</p>`);
    if (bs.choose)
      html.push(`<fieldset class="s5-fs"><legend>Skills: choose ${bs.choose}</legend><div class="s5-skillpick">${bs.from
        .map((n) => `<label class="cs-check"><input type="checkbox" data-bsk value="${esc(n)}" /><span>${esc(n)}</span></label>`)
        .join('')}</div><p class="cs-hint">${esc(x.skills)}</p></fieldset>`);
    const txt = (key: string, label: string, v: string | null | undefined) =>
      none(v) ? '' : choice(v) ? `<label class="cs-hf s5-dlgf"><input data-${key} placeholder="${esc(v)}" /><span>${label}: ${esc(v)}</span></label>` : `<p><b>${label}:</b> ${esc(v)}</p>`;
    // "Choose one kind of Gaming Set" / "Artisan's Tools" / "Musical Instrument": a dropdown instead of a blank box.
    const toolParts = String(x.tools ?? '').split(/,\s*(?:and\s+)?|\s+and\s+/).map((t) => t.trim()).filter(Boolean);
    const catsOf = (t: string) => [/gaming/i.test(t) && 'Gaming Sets', /artisan/i.test(t) && "Artisan's Tools", /musical/i.test(t) && 'Musical Instruments'].filter(Boolean) as string[];
    const isToolChoice = (t: string) => catsOf(t).length > 0 && /\b(one|choose|any)\b/i.test(t);
    const choiceParts = toolParts.filter(isToolChoice);
    const toolOpts = choiceParts.length === 1 ? catsOf(choiceParts[0]).flatMap((c) => categoryItems(c, R.equipment ?? [], sh.ruleset)) : [];
    const fixedTool = toolParts.filter((t) => !isToolChoice(t)).join(', ');
    html.push(
      toolOpts.length
        ? `<label class="cs-hf s5-dlgf"><select data-btools-sel><option value="">Choose…</option>${toolOpts.map((t: any) => `<option>${esc(t.name)}</option>`).join('')}</select><span>Tools: ${esc(x.tools)}</span></label>`
        : txt('btools', 'Tools', x.tools),
      txt('blang', 'Languages', x.languages),
    );
    if (x.feat) html.push(`<p><b>Feat:</b> ${esc(x.feat)}</p>`);
    wrap.innerHTML = html.join('');
    if (opts.length === 3)
      abPreview(wrap, () => wrap.querySelector<HTMLInputElement>('input[name="bgm"]:checked')?.value === '111' ? opts.map((a) => [a, 1] as [Ab, number]) : [[pickAb(wrap, 'bg2'), 2], [pickAb(wrap, 'bg1'), 1]], 'background');
    let ab: Partial<Record<Ab, number>> = {};
    let picked: string[] = [];
    const ok = await ask(root, `Background: ${x.name}`, wrap, 'Apply', async () => {
      const ts = wrap.querySelector<HTMLSelectElement>('[data-btools-sel]');
      if (ts && !ts.value) return 'Choose your tool.';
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
    const toolSel = wrap.querySelector<HTMLSelectElement>('[data-btools-sel]');
    const tools = toolSel ? [...(fixedTool ? [fixedTool] : []), ...(toolSel.value ? [toolSel.value] : [])] : val('btools', x.tools);
    const langs = val('blang', x.languages);
    if (tools.length) g.tools = tools;
    if (langs.length) g.languages = langs;
    setGrant(sh, g);
    // The background's feat: its own choices (Magic Initiate spells, Skilled skills) come in the feat dialog next.
    sh.grants = sh.grants.filter((g2) => g2.src !== 'bgfeat');
    if (old) sh.spells = sh.spells.filter((sp) => sp.notes !== `${old} feat` && !sp.notes.startsWith(`${old} feat,`));
    let bgFeat: any = null;
    if (x.feat) {
      const fname = String(x.feat).replace(/\s*\(.*\)\s*$/, '').toLowerCase();
      const f = R.feats.find((f) => f.name.toLowerCase() === fname && f.rs === x.rs) ?? R.feats.find((f) => f.name.toLowerCase() === fname);
      const fc = f ? featChoices(f.t ?? '', String(x.feat)) : null;
      if (f && fc && (fc.skills || fc.expertise || fc.save || fc.spells)) bgFeat = f;
      else addFeature(f?.name ?? x.feat, `${x.name} (background feat)`, f?.t ?? '');
    }
    changed(true);
    status(`Background: ${x.name}`);
    if (bgFeat) await chooseFeat(bgFeat, { src: 'bgfeat', source: `${x.name} (background feat)`, preset: String(x.feat), note: `${x.name} feat` });
  }

  /**
   * The choices inside a feat (src/lib/sheet5e.ts featChoices): skills (Skilled), Expertise (Skill Expert), the saving
   * throw of the raised ability (Resilient) and spells (Magic Initiate, Fey Touched…). Drawn into `wrap`; `check` says
   * what is missing, `apply` adds them to the feat's grant and the spell list. Null when the feat asks for nothing.
   */
  function featExtras(wrap: HTMLElement, f: any, preset = '') {
    const c = featChoices(String(f?.t ?? ''), preset);
    if (!c.skills && !c.expertise && !c.save && !c.spells) return null;
    const R = rulesCache;
    const box = document.createElement('div');
    box.className = 's5-lvl';
    const hasSk = (k: string) => sh.skills[k] > 0 || !!d.granted.skills[k];
    const html: string[] = [];
    if (c.skills)
      html.push(`<fieldset class="s5-fs"><legend>Skills: choose ${c.skills}</legend><div class="s5-skillpick">${SKILLS.map(([k, n]) => `<label class="cs-check"><input type="checkbox" data-fsk value="${k}"${hasSk(k) ? ' disabled' : ''} /><span>${esc(n)}${hasSk(k) ? ' (have)' : ''}</span></label>`).join('')}</div>${/tools?/i.test(f.t ?? '') && c.skills > 1 ? '<p class="cs-hint">A tool instead of a skill: write it on the Tools line (Features tab).</p>' : ''}</fieldset>`);
    if (c.expertise)
      html.push(`<fieldset class="s5-fs"><legend>Expertise: choose ${c.expertise} proficient skill</legend><div class="s5-skillpick">${SKILLS.map(([k, n]) => `<label class="cs-check"><input type="checkbox" data-fex value="${k}" /><span>${esc(n)}</span></label>`).join('')}</div></fieldset>`);
    const sp = c.spells;
    const lists = sp?.lists.length ? sp.lists : [];
    if (sp) {
      if (lists.length > 1) html.push(`<label class="cs-hf s5-dlgf"><select data-flist>${lists.map((l) => `<option value="${l}">${esc(l[0].toUpperCase() + l.slice(1))}</option>`).join('')}</select><span>Spell list</span></label>`);
      if (sp.ability) html.push(`<label class="cs-hf s5-dlgf">${abSel('fsab', ['int', 'wis', 'cha'], 'Choose…')}<span>Spellcasting ability for these spells</span></label>`);
      for (let i = 0; i < sp.cantrips; i++) html.push(`<label class="cs-hf s5-dlgf"><select data-fsp="0"></select><span>Cantrip ${sp.cantrips > 1 ? i + 1 : ''}</span></label>`);
      for (let i = 0; i < sp.level1; i++) html.push(`<label class="cs-hf s5-dlgf"><select data-fsp="1"></select><span>1st-level spell${sp.schools.length ? ` (${esc(sp.schools.join(' or '))})` : ''}</span></label>`);
      if (sp.fixed.length) html.push(`<p><b>You also learn:</b> ${esc(sp.fixed.join(', '))}</p>`);
    }
    box.innerHTML = html.join('');
    wrap.append(box);
    const spellsFor = (level: number) => {
      const list = box.querySelector<HTMLSelectElement>('[data-flist]')?.value ?? lists[0] ?? '';
      const pool = (R?.spells ?? []).filter((x: any) => (x.level ?? 0) === level && (!list || (x.classes ?? []).some((cl: string) => base(cl) === list)) && (!sp?.schools.length || sp.schools.some((sc) => sc.toLowerCase() === String(x.school ?? '').toLowerCase())));
      const mine = pool.filter((x: any) => x.rs === sh.ruleset);
      return (mine.length ? mine : pool).sort((a: any, b: any) => a.name.localeCompare(b.name));
    };
    const fill = () =>
      box.querySelectorAll<HTMLSelectElement>('[data-fsp]').forEach((sel) => {
        const keep = sel.value;
        sel.innerHTML = `<option value="">Choose…</option>${spellsFor(Number(sel.dataset.fsp)).map((x: any) => `<option value="${esc(x.slug)}"${x.slug === keep ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}`;
      });
    fill();
    box.querySelector('[data-flist]')?.addEventListener('change', fill);
    // Expertise: only skills proficient now, or ticked above.
    const syncEx = () =>
      box.querySelectorAll<HTMLInputElement>('[data-fex]').forEach((x) => {
        const ok = hasSk(x.value) || !!box.querySelector<HTMLInputElement>(`[data-fsk][value="${x.value}"]:checked`);
        const expert = sh.skills[x.value] === 2 || d.granted.skills[x.value]?.expert;
        x.disabled = !ok || !!expert;
        if (x.disabled) x.checked = false;
        x.closest('label')?.classList.toggle('is-off', x.disabled);
      });
    box.addEventListener('change', syncEx);
    syncEx();
    const vals = (sel: string) => [...box.querySelectorAll<HTMLInputElement>(sel)].map((x) => x.value);
    return {
      check(): string | null {
        if (c.skills && vals('[data-fsk]:checked').length !== c.skills) return `Choose ${c.skills} skill${c.skills > 1 ? 's' : ''}.`;
        if (c.expertise && vals('[data-fex]:checked').length !== c.expertise) return 'Choose a skill for Expertise.';
        if (sp?.ability && !pickAb(box, 'fsab')) return 'Choose the spellcasting ability for these spells.';
        const picks = [...box.querySelectorAll<HTMLSelectElement>('[data-fsp]')].map((x) => x.value);
        if (picks.some((v) => !v)) return 'Choose each spell.';
        if (new Set(picks).size < picks.length) return 'Choose different spells.';
        return null;
      },
      apply(g: Grant, source: string, raised?: Ab | '') {
        const sk = vals('[data-fsk]:checked');
        if (sk.length) g.skills = [...(g.skills ?? []), ...sk];
        const ex = vals('[data-fex]:checked');
        if (ex.length) g.expertise = [...(g.expertise ?? []), ...ex];
        if (c.save && raised) g.saves = [...(g.saves ?? []), raised];
        if (!sp) return;
        const abl = pickAb(box, 'fsab');
        const note = `${source}${abl ? `, ${AB_NAME[abl]}` : ''}`;
        const add = (x: any) => {
          if (x && !sh.spells.some((y) => y.slug === x.slug)) sh.spells.push({ name: x.name, slug: x.slug, level: x.level ?? 0, cls: f.name, prepared: true, notes: note });
        };
        box.querySelectorAll<HTMLSelectElement>('[data-fsp]').forEach((sel) => add((R?.spells ?? []).find((x: any) => x.slug === sel.value)));
        for (const n of sp.fixed) {
          const all = (R?.spells ?? []).filter((x: any) => x.name.toLowerCase() === n.toLowerCase());
          add(all.find((x: any) => x.rs === sh.ruleset) ?? all[0]);
        }
      },
    };
  }

  /** `o.src`: the grant's id (default feat:<slug>); `o.source`: where the feature says it came from; `o.preset`: "Magic Initiate (Cleric)". */
  async function chooseFeat(f: any, o: { src?: string; source?: string; preset?: string; note?: string } = {}) {
    await getRules();
    const wrap = document.createElement('div');
    const fa = featAbBox(wrap, f);
    if (fa) abPreview(wrap, () => (fa.asi ? [[pickAb(wrap, 'fa1'), 1], [pickAb(wrap, 'fa2'), 1]] : [[pickAb(wrap, 'fa1'), fa.n]]));
    const ex = featExtras(wrap, f, o.preset);
    const have = sh.grants.filter((g) => g.src === `feat:${f.slug}` || g.src.startsWith(`feat:${f.slug}:`)).length;
    if (have && !f.repeatable && !o.src) wrap.insertAdjacentHTML('afterbegin', '<p class="cs-dlg-err">Already on the sheet, and this feat cannot be taken twice.</p>');
    let ab: Partial<Record<Ab, number>> = {};
    const ok = await ask(root, `Feat: ${f.name}`, wrap, 'Add the feat', async () => {
      const [r, err] = featAbOf(wrap, fa);
      ab = r;
      return err ?? ex?.check() ?? null;
    });
    if (!ok) return;
    const source = o.source ?? `Feat${f.source ? `, ${f.source}` : ''}`;
    const g: Grant = { src: o.src ?? (have ? `feat:${f.slug}:${have + 1}` : `feat:${f.slug}`), label: f.name, ...(Object.keys(ab).length ? { ab } : {}), ...(hpPerLevelOf(f.t) ? { hp: hpPerLevelOf(f.t) } : {}) };
    ex?.apply(g, o.note ?? f.name, fa && !fa.asi ? pickAb(wrap, 'fa1') : '');
    setGrant(sh, g);
    if (!sh.features.some((x) => x.name === f.name && x.source === source)) sh.features.push({ name: f.name, source, text: f.t ?? '', uses: '' });
    changed(true);
    status(`Added ${f.name}`);
  }

  /** After a level-up that took a feat: its own choices (skills, spells…), added to that level's feat grant. */
  async function featFollowUp(f: any, src: string) {
    const wrap = document.createElement('div');
    const ex = featExtras(wrap, f);
    if (!ex) return;
    const ok = await ask(root, `Feat: ${f.name}: its choices`, wrap, 'Apply', async () => ex.check());
    if (!ok) return;
    const g = sh.grants.find((x) => x.src === src);
    if (!g) return;
    ex.apply(g, f.name, (Object.keys(g.ab ?? {})[0] ?? '') as Ab | '');
    changed(true);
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
    for (const t of sp ? speciesTraits(sp, parent, R.species) : []) if (!SPECIES_SKIP.test(t.n) && addFeature(t.n, sh.species.name, t.t)) n++;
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
      dropDraft();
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
  // Phones often close or freeze a tab without pagehide: save when the page is hidden too.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && document.body.contains(root)) flush();
  });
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
      loaded(r, true);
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
