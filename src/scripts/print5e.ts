// The printable character sheet page (src/pages/characters/print.astro): loads the sheet and the Codex data it
// needs, draws the pages (src/lib/print5e.ts) and opens the print dialog on request. Read only.
import { normalize, derive, resources, fillCutTexts, type RClass } from '../lib/sheet5e';
import { renderPrint } from '../lib/print5e';
import { gi } from '../lib/gameicons';
import { api } from './api';

const getJson = (url: string) => fetch(url, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${url} (${r.status})`))));

export async function initPrint5e() {
  const id = new URLSearchParams(location.search).get('id') ?? '';
  const status = document.querySelector<HTMLElement>('[data-status]')!;
  const pages = document.querySelector<HTMLElement>('[data-pages]')!;
  const go = document.querySelector<HTMLButtonElement>('[data-print]')!;
  const back = document.querySelector<HTMLAnchorElement>('[data-back]')!;
  if (!id) {
    status.textContent = 'No character chosen.';
    return;
  }
  back.href = `/characters/sheet/?id=${encodeURIComponent(id)}`;
  // The look: Modern (default) or Classic. Same pages, same numbers.
  const style = new URLSearchParams(location.search).get('style') === 'classic' ? 'classic' : 'modern';
  document.body.classList.add(`st-${style}`);
  document.querySelectorAll<HTMLAnchorElement>('[data-style]').forEach((a) => {
    a.href = `?id=${encodeURIComponent(id)}&style=${a.dataset.style}`;
    a.setAttribute('aria-current', String(a.dataset.style === style));
  });
  try {
    const [row, rules, sigils, spellData] = await Promise.all([
      api.get(id),
      getJson('/data/sheet-rules.json').catch(() => ({ classes: [] })),
      getJson('/data/print-sigils.json').catch(() => ({})),
      getJson('/data/print-spells.json').catch(() => ({})),
    ]);
    const sh = normalize(row.data);
    fillCutTexts(sh, rules); // text saved cut short ("…") by an older data file
    const d = derive(sh);
    const res = resources(sh, (rules.classes ?? []) as RClass[]);
    document.title = `${sh.header.name || 'Character'} · printable sheet (${style === 'classic' ? 'Classic' : 'Modern'})`;
    const opt = (k: string) => document.querySelector<HTMLInputElement>(`[data-opt="${k}"]`)?.checked ?? false;
    const draw = () => {
      pages.innerHTML = renderPrint(sh, d, res, {
        spells: opt('spells'), story: opt('story'), notes: opt('notes'), sigils, spellData, icon: (n) => gi(n),
        printed: new Date().toISOString().slice(0, 10), rev: row.rev,
      });
    };
    // A page that runs a little long (the footer alone spilling onto an extra sheet of paper) gets its feature
    // text shrunk to fit; a much longer one keeps its size and continues on the next sheet.
    const fit = () => {
      const max = (277 * 96) / 25.4;
      for (const pg of pages.querySelectorAll<HTMLElement>('.pg-2, .pg-4')) {
        const cols = [...pg.querySelectorAll<HTMLElement>('.ft-cols')];
        cols.forEach((c) => (c.style.zoom = ''));
        if (pg.scrollHeight <= max + 1 || pg.scrollHeight > max * 1.25) continue;
        for (let z = 0.96; z >= 0.8 && pg.scrollHeight > max + 1; z -= 0.02) cols.forEach((c) => (c.style.zoom = String(z)));
      }
    };
    const redraw = () => { draw(); fit(); };
    draw();
    document.querySelectorAll('[data-opt]').forEach((el) => el.addEventListener('change', redraw));
    await document.fonts.ready;
    fit();
    status.textContent = `${sh.header.name || 'Character'}: ready to print (${style === 'classic' ? 'Classic' : 'Modern'})`;
    go.disabled = false;
    go.addEventListener('click', () => window.print());
  } catch (e) {
    status.textContent = `Could not load the sheet: ${(e as Error).message}`;
  }
}
