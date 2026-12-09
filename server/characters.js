// Shared helpers for the character library API (functions/api/characters/*). The API sits behind
// the site's password middleware (cookie only: the API for other apps is not part of the 5e site yet); a per-character PIN only guards against accidental edits.

export const MAX_BYTES = 1_000_000;
export const KEEP_REVISIONS = 20;

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

export const now = () => new Date().toISOString();

export function newId() {
  const a = new Uint8Array(10);
  crypto.getRandomValues(a);
  return 'c' + [...a].map((b) => (b % 36).toString(36)).join('');
}

const enc = new TextEncoder();
export async function pinHash(id, pin) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(`codex-pin:${id}:${pin}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function pinOk(row, request) {
  if (!row.pin_hash) return true;
  const pin = request.headers.get('X-Character-Pin') || '';
  return pin !== '' && (await pinHash(row.id, pin)) === row.pin_hash;
}

// List columns are taken from the sheet so the list page never loads whole sheets (5e sheet shape: src/lib/sheet5e.ts).
export function meta(data) {
  const s = (v, n = 200) => String(v ?? '').slice(0, n);
  const h = data?.header ?? {};
  const cls = (Array.isArray(data?.classes) ? data.classes : []).filter((c) => String(c?.name ?? '').trim() && Number(c?.levels) > 0);
  const level = cls.reduce((t, c) => t + Number(c.levels), 0);
  const species = s(data?.species?.name, 80);
  const classLine = cls.map((c) => `${String(c.name).trim()} ${Number(c.levels)}`).join(' / ');
  return {
    name: s(h.name) || 'Unnamed character',
    player: s(h.player),
    summary: [species, s(classLine, 120), level ? `Level ${level}` : '', data?.ruleset ? `${s(data.ruleset, 4)} rules` : ''].filter(Boolean).join(' · '),
  };
}

export async function readBody(request) {
  const text = await request.text();
  // In bytes.
  if (enc.encode(text).length > MAX_BYTES) throw Object.assign(new Error('Sheet too large'), { status: 413 });
  try {
    return JSON.parse(text || '{}');
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

export const isSheet = (d) => d && typeof d === 'object' && !Array.isArray(d);

export const noDb = () => json({ error: 'The character library is not configured on this deployment (no DB binding).' }, 503);

export function fail(e) {
  return json({ error: e.message || 'Error' }, e.status || 500);
}
