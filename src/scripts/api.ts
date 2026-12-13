// Client for the character library API (functions/api/characters). The PIN for a character is
// kept for the browser session only.

export interface ListRow { id: string; name: string; player: string; summary: string; rev: number; updated: string; locked: boolean }
export interface Loaded { id: string; data: any; rev: number; updated: string; locked: boolean }

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any = null) {
    super(message);
  }
}

const pinKey = (id: string) => `codex5e-pin:${id}`;
export function getPin(id: string): string {
  try {
    return sessionStorage.getItem(pinKey(id)) ?? '';
  } catch {
    return '';
  }
}
export function setPin(id: string, pin: string) {
  try {
    if (pin) sessionStorage.setItem(pinKey(id), pin);
    else sessionStorage.removeItem(pinKey(id));
  } catch {
    /* private mode: the PIN is asked again */
  }
}

async function call(method: string, url: string, body?: unknown, pin?: string, keepalive = false): Promise<any> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (pin) headers['X-Character-Pin'] = pin;
  const text = body === undefined ? undefined : JSON.stringify(body);
  // Browsers refuse a keepalive request over 64 KB outright, so a big sheet is sent as a normal request
  // (the page's local backup covers it if the tab closes first).
  if (keepalive && text && new Blob([text]).size > 60_000) keepalive = false;
  const r = await fetch(url, { method, headers, body: text, keepalive, credentials: 'same-origin' });
  const type = r.headers.get('Content-Type') ?? '';
  if (!type.includes('application/json')) {
    throw new ApiError(r.status, r.status === 401 ? 'Signed out: reload the page to sign in again.' : `The library is unavailable (${r.status}).`);
  }
  const j = await r.json();
  if (!r.ok) throw new ApiError(r.status, j.error ?? `Error ${r.status}`, j);
  return j;
}

const base = '/api/characters';
export const api = {
  list: (): Promise<{ characters: ListRow[] }> => call('GET', base),
  deleted: (): Promise<{ characters: (ListRow & { deleted: string })[] }> => call('GET', `${base}?deleted=1`),
  restore: (id: string, pin: string): Promise<{ restored: boolean; rev: number }> => call('POST', `${base}/${id}/restore`, undefined, pin),
  create: (data: any, pin?: string): Promise<{ id: string; rev: number }> => call('POST', base, { data, pin }),
  get: (id: string): Promise<Loaded> => call('GET', `${base}/${id}`),
  save: (id: string, data: any, rev: number, pin: string, force = false, keepalive = false): Promise<{ rev: number; updated: string }> =>
    call('PUT', `${base}/${id}`, { data, rev, force }, pin, keepalive),
  setPin: (id: string, newPin: string, pin: string): Promise<{ locked: boolean }> => call('PUT', `${base}/${id}`, { pin: newPin }, pin),
  unlock: (id: string, pin: string): Promise<{ ok: boolean }> => call('POST', `${base}/${id}/unlock`, { pin }),
  remove: (id: string, pin: string) => call('DELETE', `${base}/${id}`, undefined, pin),
  /** The sheet if there is a version newer than `rev`, else null. Errors (offline, signed out) are null too. */
  newer: async (id: string, rev: number): Promise<Loaded | null> => {
    try {
      const r = await fetch(`${base}/${id}`, { headers: { 'If-None-Match': `"${rev}"` }, credentials: 'same-origin', cache: 'no-store' });
      if (r.status !== 200 || !(r.headers.get('Content-Type') ?? '').includes('application/json')) return null;
      const j = await r.json();
      return j.rev > rev ? j : null;
    } catch {
      return null;
    }
  },
  revisions: (id: string): Promise<{ revisions: { rev: number; saved: string; name: string }[] }> => call('GET', `${base}/${id}/revisions`),
  revision: (id: string, rev: number): Promise<{ rev: number; saved: string; data: any }> => call('GET', `${base}/${id}/revisions?rev=${rev}`),
};

// A small in-page dialog (the page's <dialog data-dlg>). Resolves with the form's named values,
// or null when cancelled.
// check: runs on OK; an error message keeps the dialog open, shown under the fields, and the
// first field shakes (a wrong PIN).
/** How the last ask() dialog closed: 'ok', 'cancel' or 'back' (a wizard step's Back). */
let lastClose = '';
export const closedWith = () => lastClose;
export const clearClosed = () => void (lastClose = '');

export function ask(
  root: ParentNode,
  title: string,
  body: string | Node,
  ok = 'OK',
  check?: (vals: Record<string, string>) => Promise<string | null>,
): Promise<Record<string, string> | null> {
  const dlg = root.querySelector<HTMLDialogElement>('[data-dlg]')!;
  const form = dlg.querySelector<HTMLFormElement>('form')!;
  dlg.querySelector('[data-dlg-title]')!.textContent = title;
  const b = dlg.querySelector('[data-dlg-body]')!;
  b.replaceChildren();
  if (typeof body === 'string') b.innerHTML = body;
  else b.append(body);
  // A wizard step asks for its Back button by setting data-back on the dialog; it is for that one dialog only.
  const backBtn = dlg.querySelector<HTMLButtonElement>('[data-dlg-back]');
  if (backBtn) backBtn.hidden = dlg.dataset.back !== '1';
  delete dlg.dataset.back;
  const okBtn = dlg.querySelector<HTMLButtonElement>('[data-dlg-ok]')!;
  okBtn.textContent = ok;
  okBtn.hidden = !ok;
  const values = () => {
    const vals: Record<string, string> = {};
    b.querySelectorAll<HTMLInputElement>('[name]').forEach((i) => (vals[i.name] = i.value));
    return vals;
  };
  // Enter in a field means OK (the form's default button would be Cancel, the first one).
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.isComposing || okBtn.hidden || !(e.target as Element).matches('input:not([type=checkbox], [type=radio], [type=search])')) return;
    e.preventDefault();
    form.requestSubmit(okBtn);
  };
  const onSubmit = async (e: SubmitEvent) => {
    if (!check || (e.submitter as HTMLButtonElement | null)?.value !== 'ok') return;
    e.preventDefault();
    okBtn.disabled = true;
    const err = await check(values()).catch((x: Error) => x.message);
    okBtn.disabled = false;
    if (!err) return dlg.close('ok');
    let msg = b.querySelector<HTMLElement>('[data-dlg-err]');
    if (!msg) {
      msg = document.createElement('p');
      msg.className = 'cs-dlg-err';
      msg.setAttribute('role', 'alert');
      msg.setAttribute('data-dlg-err', '');
      b.append(msg);
    }
    msg.textContent = err;
    const field = b.querySelector<HTMLInputElement>('input');
    if (field) {
      field.classList.add('is-error');
      field.classList.remove('is-shake');
      void field.offsetWidth; // play the shake again
      field.classList.add('is-shake');
      field.select();
    }
  };
  // A new answer clears the last complaint ("Choose 1 skill" stays up no longer than the mistake).
  const onChange = () => b.querySelector('[data-dlg-err]')?.remove();
  dlg.addEventListener('keydown', onKey);
  form.addEventListener('submit', onSubmit);
  b.addEventListener('change', onChange);
  dlg.showModal();
  b.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
  return new Promise((resolve) => {
    dlg.addEventListener(
      'close',
      () => {
        dlg.removeEventListener('keydown', onKey);
        form.removeEventListener('submit', onSubmit);
        b.removeEventListener('change', onChange);
        lastClose = dlg.returnValue;
        resolve(dlg.returnValue === 'ok' ? values() : null);
      },
      { once: true },
    );
  });
}

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '';
  const same = d.toDateString() === new Date().toDateString();
  return same ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}
