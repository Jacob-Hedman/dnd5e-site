// Links to other entries inside rules text, adapted from the 3.5 Codex (dnd35-site src/lib/links.ts):
// "you can cast the *fireball* spell", "you gain the Alert feat". Matching is by exact name, word-bounded:
//
//   - names of two or more words match in any case (magic missile, Bag of Holding);
//   - one-word names match when capitalised mid-sentence (gains Alert), or in italics (*haste*, how
//     5e prints spell names), and never everyday rules words (Shield, Light, Resistance) outside italics;
//   - each target is linked once per text block, never to the entry itself;
//   - a name links to the entry of the page's own rules set (2014 or 2024) when there is one.
//
// linkify() runs on the plain stretches between the rules highlights (rules.ts), so the two never nest.
import { loadFull } from './data';
import { hrefFor } from './sections';

interface Target {
  name: string; // lower case
  href: string;
  multi: boolean;
  spell: boolean;
}

// Earlier kinds win a shared name.
const KINDS = ['spell', 'feat', 'magic_item', 'class', 'species', 'background'] as const;
const SINGLE_KINDS = new Set(['spell', 'feat', 'class']);
// Names that are also everyday rules words: linked only in italics (spells).
const STOP = new Set(
  [
    'strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma', 'light', 'darkness', 'shield', 'resistance',
    'guidance', 'command', 'alarm', 'friends', 'message', 'sleep', 'fly', 'haste', 'slow', 'jump', 'knock', 'mending', 'fear',
    'confusion', 'silence', 'web', 'wish', 'gate', 'sanctuary', 'bless', 'bane', 'heroism', 'aid', 'hex', 'blur', 'blink',
    'teleport', 'polymorph', 'regenerate', 'feather fall', 'grease', 'entangle', 'thaumaturgy', 'identify', 'augury', 'contingency',
    'action', 'attack', 'dash', 'dodge', 'help', 'hide', 'search', 'ready', 'disengage', 'magic', 'spell', 'feat', 'level', 'class',
  ].map((s) => s.toLowerCase()),
);

const indexes = new Map<string, Map<string, Target[]>>(); // rules set -> first word -> targets, longest first

function build(rs: string): Map<string, Target[]> {
  const byName = new Map<string, Target>();
  // The page's own rules set first, then the other one for names it lacks.
  for (const pass of [rs, rs === '2024' ? '2014' : '2024']) {
    for (const kind of KINDS) {
      for (const r of loadFull(kind)) {
        if (r.rs !== pass) continue;
        const name = String(r.name ?? '').trim();
        if (!name || /[,()[\]:;]/.test(name) || name.length < 3) continue;
        const lower = name.toLowerCase();
        if (byName.has(lower)) continue;
        const multi = /\s/.test(name);
        if (!multi && !SINGLE_KINDS.has(kind)) continue;
        byName.set(lower, { name: lower, href: hrefFor(kind, r.slug), multi, spell: kind === 'spell' });
      }
    }
  }
  const idx = new Map<string, Target[]>();
  for (const t of byName.values()) {
    const first = t.name.split(/[\s-]/)[0];
    (idx.get(first) ?? idx.set(first, []).get(first)!).push(t);
  }
  for (const list of idx.values()) list.sort((a, b) => b.name.length - a.name.length);
  return idx;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);
const isLetter = (c: string | undefined) => !!c && /[A-Za-z0-9'’-]/.test(c);

export interface LinkContext {
  /** The page's own address, never linked. */
  self?: string;
  /** Targets already linked on this page. */
  seen: Set<string>;
  /** The page's rules set ('2014' / '2024'). */
  rs?: string;
  /** Set by highlightHtml while inside <em>: a spell name in italics. */
  em?: boolean;
}

/** Escapes `text` and links entry names in it. */
export function linkify(text: string, ctx?: LinkContext): string {
  if (!ctx) return esc(text);
  const rs = ctx.rs === '2024' ? '2024' : '2014';
  const index = indexes.get(rs) ?? indexes.set(rs, build(rs)).get(rs)!;
  const lower = text.toLowerCase();
  let out = '';
  let last = 0;
  const re = /[A-Za-z]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const i = m.index;
    if (isLetter(text[i - 1])) continue;
    const list = index.get(m[0].toLowerCase());
    if (!list) continue;
    for (const t of list) {
      if (!lower.startsWith(t.name, i) || isLetter(text[i + t.name.length])) continue;
      if (t.href === ctx.self || t.href === `${ctx.self}/` || ctx.seen.has(t.href)) break;
      const found = text.slice(i, i + t.name.length);
      const italicSpell = ctx.em && t.spell;
      if (STOP.has(t.name) && !italicSpell) break;
      if (!t.multi && !italicSpell) {
        // One word: capitalised and not opening a sentence.
        const before = text.slice(0, i).trimEnd();
        const opening = !before || /[.!?:;•(\n]$/.test(before);
        if (!/^[A-Z]/.test(found) || opening) break;
      }
      ctx.seen.add(t.href);
      out += esc(text.slice(last, i)) + `<a class="xl" href="${t.href}">${esc(found)}</a>`;
      last = i + t.name.length;
      re.lastIndex = last;
      break;
    }
  }
  return out + esc(text.slice(last));
}
