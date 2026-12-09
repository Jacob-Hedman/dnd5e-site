// POST /api/characters/:id/restore  brings a deleted character back into the library -> { restored, rev }
// Needs the X-Character-Pin header when the character has a PIN, as deleting it did.
import { json, pinOk, noDb } from '../../../../server/characters.js';

export async function onRequestPost({ request, env, params }) {
  if (!env.DB) return noDb();
  const row = await env.DB.prepare(`SELECT id, pin_hash, rev, deleted FROM characters WHERE id = ?`).bind(params.id).first();
  if (!row) return json({ error: 'Not found' }, 404);
  if (!row.deleted) return json({ restored: false, rev: row.rev, error: 'Not deleted' }, 409);
  if (!(await pinOk(row, request))) return json({ error: 'Wrong PIN' }, 403);
  await env.DB.prepare(`UPDATE characters SET deleted = NULL WHERE id = ?`).bind(row.id).run();
  return json({ restored: true, rev: row.rev });
}
