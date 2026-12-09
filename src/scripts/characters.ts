// The character library list (src/pages/characters/index.astro).
import { newSheet, normalize } from '../lib/sheet5e';
import { api, ask, esc, getPin, setPin, when, type ListRow } from './api';

const INIT = new WeakSet<HTMLElement>();

export function initCharacters() {
  const root = document.querySelector<HTMLElement>('[data-chars-page]');
  if (!root || INIT.has(root)) return;
  INIT.add(root);
  const list = root.querySelector<HTMLElement>('[data-list]')!;
  const status = (t: string, bad = false) => {
    const s = root.querySelector<HTMLElement>('[data-status]')!;
    s.textContent = t;
    s.classList.toggle('is-bad', bad);
  };
  let rows: ListRow[] = [];

  const render = () => {
    list.innerHTML = rows.length
      ? rows
          .map(
            (r) => `<li class="ch-row">
  <a class="ch-open" href="/characters/sheet/?id=${esc(r.id)}"><span><b>${esc(r.name)}</b>${r.locked ? ' <span class="ch-lock" title="Protected with a PIN">PIN</span>' : ''}</span>
    <span class="ch-sum">${esc(r.summary || 'No species or class yet')}</span></a>
  <span class="ch-meta">${r.player ? `${esc(r.player)} · ` : ''}edited ${esc(when(r.updated))}</span>
  <span class="ch-acts"><button type="button" class="cmp-btn" data-dup="${esc(r.id)}">Duplicate</button><button type="button" class="cmp-btn" data-del="${esc(r.id)}">Delete</button></span>
</li>`,
          )
          .join('')
      : '<li class="ch-empty">No characters yet. Start one with “New character”.</li>';
  };
  const refresh = () =>
    api
      .list()
      .then((r) => ((rows = r.characters), render(), status('')))
      .catch((e) => {
        list.innerHTML = `<li class="ch-empty">${esc(e.message)}</li>`;
      });

  // Recently deleted: loaded when opened, and again after a delete while it is open.
  const trash = root.querySelector<HTMLDetailsElement>('[data-trash]')!;
  const trashList = root.querySelector<HTMLElement>('[data-trash-list]')!;
  let gone: (ListRow & { deleted: string })[] = [];
  const refreshTrash = () =>
    api
      .deleted()
      .then((r) => {
        gone = r.characters;
        trashList.innerHTML = gone.length
          ? gone
              .map(
                (r) => `<li class="ch-row">
  <span class="ch-open"><span><b>${esc(r.name)}</b>${r.locked ? ' <span class="ch-lock" title="Protected with a PIN">PIN</span>' : ''}</span>
    <span class="ch-sum">${esc(r.summary || 'No species or class yet')}</span></span>
  <span class="ch-meta">${r.player ? `${esc(r.player)} · ` : ''}deleted ${esc(when(r.deleted))}</span>
  <span class="ch-acts"><button type="button" class="cmp-btn" data-restore="${esc(r.id)}">Restore</button></span>
</li>`,
              )
              .join('')
          : '<li class="ch-empty">Nothing deleted.</li>';
      })
      .catch((e) => {
        trashList.innerHTML = `<li class="ch-empty">${esc(e.message)}</li>`;
      });
  trash.addEventListener('toggle', () => {
    if (trash.open) refreshTrash();
  });

  const create = async (data: any, guide = false) => {
    const r = await api.create(data);
    location.href = `/characters/sheet/?id=${r.id}${guide ? '&guide=1' : ''}`;
  };

  root.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-act="new"]')) {
      const v = await ask(
        root,
        'New character',
        '<label class="cs-hf"><input name="name" autocomplete="off" /><span>Character name</span></label><label class="cs-hf"><input name="player" autocomplete="off" /><span>Player</span></label>' +
          '<label class="cs-hf"><select name="ruleset"><option value="2024">2024 rules (Player’s Handbook 2024)</option><option value="2014">2014 rules (Player’s Handbook 2014)</option></select><span>Rules</span></label>' +
          '<label class="cs-hf"><select name="setup"><option value="guide">Setup wizard: class, species, background, skills and choices step by step</option><option value="blank">Blank sheet: fill it in myself</option></select><span>How to start</span></label>',
        'Create',
      );
      if (!v) return;
      const s = newSheet(v.ruleset === '2014' ? '2014' : '2024');
      s.header.name = v.name.trim();
      s.header.player = v.player.trim();
      create(s, v.setup !== 'blank').catch((err) => status(`Not created: ${err.message}`, true));
      return;
    }
    const dup = t.closest<HTMLElement>('[data-dup]');
    if (dup) {
      try {
        const r = await api.get(dup.dataset.dup!);
        const s = normalize(r.data);
        s.header.name = `${s.header.name || 'Character'} (copy)`;
        await create(s);
      } catch (err: any) {
        status(`Not duplicated: ${err.message}`, true);
      }
      return;
    }
    const res = t.closest<HTMLElement>('[data-restore]');
    if (res) {
      const id = res.dataset.restore!;
      const row = gone.find((r) => r.id === id);
      let pin = getPin(id);
      if (row?.locked && !pin) {
        const v = await ask(root, `Restore ${row.name}?`, '<label class="cs-hf"><input name="pin" type="password" autocomplete="off" inputmode="numeric" /><span>PIN</span></label>', 'Restore');
        if (!v) return;
        pin = v.pin;
      }
      try {
        await api.restore(id, pin);
        await Promise.all([refresh(), refreshTrash()]);
        status(`Restored ${row?.name ?? ''}`.trim());
      } catch (err: any) {
        status(`Not restored: ${err.message}`, true);
      }
      return;
    }
    const del = t.closest<HTMLElement>('[data-del]');
    if (del) {
      const id = del.dataset.del!;
      const row = rows.find((r) => r.id === id);
      const needPin = row?.locked && !getPin(id);
      const v = await ask(
        root,
        `Delete ${row?.name ?? 'this character'}?`,
        `<p>The sheet is removed from the library for everyone. It can be put back from “Recently deleted” below.</p>${needPin ? '<label class="cs-hf"><input name="pin" type="password" autocomplete="off" inputmode="numeric" /><span>PIN</span></label>' : ''}`,
        'Delete',
      );
      if (!v) return;
      try {
        await api.remove(id, needPin ? v.pin : getPin(id));
        setPin(id, '');
        await refresh();
        if (trash.open) await refreshTrash();
        status('Deleted. It can be restored under “Recently deleted”.');
      } catch (err: any) {
        status(`Not deleted: ${err.message}`, true);
      }
    }
  });

  root.querySelector<HTMLInputElement>('[data-import]')!.addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      // A backup from Export ({ codex5eCharacter, data }) or a bare sheet. A 3.5 sheet is refused.
      if (j?.codexCharacter || j?.data?.build || j?.build) throw new Error('That is a 3.5 sheet; import it on the 3.5 Codex');
      await create(normalize(j?.codex5eCharacter ? j.data : j));
    } catch (err: any) {
      status(`Not imported: ${err.message}`, true);
    }
  });

  refresh();
}
