// POST /api/characters/:id/unlock  { pin } -> { ok } — lets the sheet check a PIN before editing.
import { json, pinHash, readBody, noDb, fail } from '../../../../server/characters.js';

export async function onRequestPost({ request, env, params }) {
  if (!env.DB) return noDb();
  try {
    const row = await env.DB.prepare(`SELECT id, pin_hash FROM characters WHERE id = ? AND deleted IS NULL`).bind(params.id).first();
    if (!row) return json({ error: 'Not found' }, 404);
    const { pin } = await readBody(request);
    const ok = !row.pin_hash || (await pinHash(row.id, String(pin ?? ''))) === row.pin_hash;
    return json({ ok }, ok ? 200 : 403);
  } catch (e) {
    return fail(e);
  }
}
