// "+ Character" on entry pages (src/components/AddToCharacter.astro): pick a character from the library,
// or start a new one, and its sheet opens with the entry being added (src/scripts/sheet5e.ts, ?add=kind:slug).
// The sheet does the adding, so the same choices (skills, ability scores, subclass…) are asked as on the sheet.
import { newSheet } from '../lib/sheet5e';
import { api, esc, type ListRow } from './api';

const LAST = 'codex5e-last-character';
const lastId = () => {
  try {
    return localStorage.getItem(LAST) ?? '';
  } catch {
    return '';
  }
};

async function render(box: HTMLElement) {
  box.innerHTML = '<p class="add-note">Loading characters…</p>';
  try {
    const { characters: rows } = await api.list();
    const last = lastId();
    const sorted = [...rows].sort((a: ListRow, b: ListRow) => Number(b.id === last) - Number(a.id === last));
    box.innerHTML =
      sorted
        .map((r) => `<button type="button" role="menuitem" data-addto="${esc(r.id)}">${esc(r.name)}${r.locked ? ' <i class="add-lock">PIN</i>' : ''}<small>${esc(r.summary || 'No species or class yet')}</small></button>`)
        .join('') + '<button type="button" role="menuitem" data-addto="new" class="add-new">+ New character with this<small>starts a sheet in the library</small></button>';
  } catch (e: any) {
    box.innerHTML = `<p class="add-note">${esc(e.message)}</p>`;
  }
}

const go = (id: string, p: { k: string; s: string }) => {
  try {
    localStorage.setItem(LAST, id);
  } catch {
    /* private mode */
  }
  location.href = `/characters/sheet/?id=${encodeURIComponent(id)}&add=${encodeURIComponent(`${p.k}:${p.s}`)}`;
};

let bound = false;
export function initAddChar() {
  if (bound) return;
  bound = true;
  document.addEventListener(
    'toggle',
    (e) => {
      const d = e.target as HTMLDetailsElement;
      if (d instanceof HTMLDetailsElement && d.open && d.dataset.addchar) render(d.querySelector('[data-addchar-list]')!);
    },
    true,
  );
  document.addEventListener('click', async (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-addto]');
    if (!b) return;
    const menu = b.closest<HTMLDetailsElement>('details[data-addchar]')!;
    const p = JSON.parse(menu.dataset.addchar!) as { k: string; s: string; n: string; rs: string };
    const box = menu.querySelector<HTMLElement>('[data-addchar-list]')!;
    if (b.dataset.addto !== 'new') return go(b.dataset.addto!, p);
    box.innerHTML = '<p class="add-note">Starting a new character…</p>';
    try {
      const s = newSheet(p.rs === '2014' ? '2014' : '2024');
      s.header.name = 'New character';
      const r = await api.create(s);
      go(r.id, p);
    } catch (err: any) {
      box.innerHTML = `<p class="add-note is-bad">${esc(err.message)}</p>`;
    }
  });
}
