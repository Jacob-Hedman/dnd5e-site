// Rules text in the browser: glossary cards on highlighted words, the "Highlight rules" switch,
// and the ink-in, where a paragraph's highlights fill in when it first scrolls into view.
const HL_KEY = 'codex-hl';

// ---------------------------------------------------------------- the switch
export function highlightsOn(): boolean {
  return document.documentElement.dataset.hl !== 'off';
}
function setHighlights(on: boolean) {
  if (on) delete document.documentElement.dataset.hl;
  else document.documentElement.dataset.hl = 'off';
  try {
    localStorage.setItem(HL_KEY, on ? 'on' : 'off');
  } catch {
    /* not remembered */
  }
  syncSwitches();
}
function syncSwitches() {
  document.querySelectorAll<HTMLInputElement>('[data-hl-toggle]').forEach((cb) => (cb.checked = highlightsOn()));
}

// ---------------------------------------------------------------- glossary cards
type Term = { key: string; name: string; kind: string; text: string; href: string };
let glossary: Record<string, Term> | null = null;
let loading: Promise<void> | null = null;
const load = () =>
  (loading ??= fetch('/data/glossary.json')
    .then((r) => r.json())
    .then((g) => void (glossary = g))
    .catch(() => void (glossary = {})));

let card: HTMLElement | null = null;
let owner: HTMLElement | null = null;
let hideTimer = 0;
let shownAt = 0; // scroll position when the card opened
const KIND: Record<string, string> = { condition: 'Condition', term: 'Rules term' };

function ensureCard(): HTMLElement {
  if (card && card.isConnected) return card;
  card = document.createElement('div');
  card.className = 'gcard';
  card.id = 'gcard';
  card.setAttribute('role', 'tooltip');
  card.hidden = true;
  card.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  card.addEventListener('mouseleave', () => hide(200));
  document.body.append(card);
  return card;
}
async function show(el: HTMLElement) {
  clearTimeout(hideTimer);
  if (!highlightsOn()) return;
  await load();
  const t = glossary?.[el.dataset.g ?? ''];
  if (!t) return;
  const c = ensureCard();
  owner?.removeAttribute('aria-describedby');
  owner = el;
  el.setAttribute('aria-describedby', 'gcard');
  c.innerHTML = '';
  const k = Object.assign(document.createElement('span'), { className: 'gcard-k', textContent: KIND[t.kind] ?? 'Glossary' });
  const h = Object.assign(document.createElement('b'), { textContent: t.name });
  const p = Object.assign(document.createElement('p'), { textContent: t.text });
  const a = Object.assign(document.createElement('a'), { href: t.href, textContent: t.kind === 'condition' ? 'The condition →' : 'All terms and conditions →' });
  c.append(k, h, p, a);
  c.hidden = false;
  // Below the word, kept inside the viewport; above it when there is no room below.
  const r = el.getBoundingClientRect();
  const w = Math.min(340, innerWidth - 24);
  c.style.width = `${w}px`;
  const left = Math.max(12, Math.min(r.left, innerWidth - w - 12));
  c.style.left = `${left}px`;
  const below = r.bottom + 8;
  const hgt = c.offsetHeight;
  c.style.top = `${below + hgt > innerHeight - 8 ? Math.max(8, r.top - hgt - 8) : below}px`;
  c.classList.remove('in');
  void c.offsetWidth;
  c.classList.add('in');
  shownAt = scrollY;
}
function hide(delay = 120) {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    if (card) card.hidden = true;
    owner?.removeAttribute('aria-describedby');
    owner = null;
  }, delay);
}

// ---------------------------------------------------------------- ink-in
let io: IntersectionObserver | null = null;
function inkIn() {
  io?.disconnect();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
  io = new IntersectionObserver(
    (es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        io!.unobserve(e.target);
        e.target.classList.replace('ink-armed', 'ink');
      }
    },
    { rootMargin: '0px 0px -12% 0px' },
  );
  document.querySelectorAll<HTMLElement>('.prose-dnd p, .fx p').forEach((p) => {
    const marks = p.querySelectorAll<HTMLElement>('.rl');
    if (!marks.length || p.classList.contains('ink') || p.classList.contains('ink-armed')) return;
    const r = p.getBoundingClientRect();
    if (r.top < innerHeight && r.bottom > 0) return; // on screen at load: shown as is
    marks.forEach((m, i) => m.style.setProperty('--k', String(Math.min(i, 10))));
    p.classList.add('ink-armed');
    io!.observe(p);
  });
}

// ---------------------------------------------------------------- wiring
let bound = false;
export function initRules() {
  syncSwitches();
  inkIn();
  if (bound) return;
  bound = true;
  const coarse = matchMedia('(hover: none)');
  document.addEventListener('mouseover', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-g]');
    if (el && !coarse.matches) show(el);
  });
  document.addEventListener('mouseout', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-g]');
    // Touch screens send a synthetic mouseout after a tap: the card stays until a tap elsewhere.
    if (el && !coarse.matches && !el.contains(e.relatedTarget as Node)) hide(250);
  });
  document.addEventListener('focusin', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-g]');
    if (el) show(el);
  });
  document.addEventListener('focusout', (e) => {
    if (!coarse.matches && (e.target as Element).closest('[data-g]')) hide(250);
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && hide(0));
  // Touch: the first tap on a word opens its card (the card links on to the glossary). Capture
  // phase, so it runs before the page router follows the link.
  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-g]');
      if (el && coarse.matches && highlightsOn() && owner !== el) {
        e.preventDefault();
        e.stopPropagation();
        show(el);
      }
    },
    true,
  );
  document.addEventListener('click', (e) => {
    const t = e.target as Element;
    const el = t.closest<HTMLElement>('[data-g]');
    if (!t.closest('#gcard') && !el) hide(0);
    const sw = t.closest<HTMLInputElement>('[data-hl-toggle]');
    if (sw) setHighlights(sw.checked);
  });
  // A real scroll closes the card; the small scroll a tap can cause does not.
  window.addEventListener('scroll', () => card && !card.hidden && Math.abs(scrollY - shownAt) > 80 && hide(0), { passive: true });
  document.addEventListener('astro:before-swap', () => hide(0));
}
