// GET    /api/characters/:id   { id, data, rev, updated, locked }; with If-None-Match "<rev>" and no newer
//                              version: 304 (the sheet page checks for changes made elsewhere)
// PUT    /api/characters/:id   save: { data, rev } -> { rev, updated }; 409 when rev is stale
//                              PIN changes: { pin: "new" } sets, { pin: "" } clears (current PIN in header)
// DELETE /api/characters/:id   soft delete
// Writes need the X-Character-Pin header when the character has a PIN. Every save keeps the version it
// replaces in `revisions` (newest 20), so no save loses the sheet it overwrote.
import { json, now, pinHash, pinOk, meta, readBody, isSheet, noDb, fail, KEEP_REVISIONS } from '../../../../server/characters.js';

const load = (env, id) => env.DB.prepare(`SELECT * FROM characters WHERE id = ? AND deleted IS NULL`).bind(id).first();

export async function onRequestGet({ request, env, params }) {
  if (!env.DB) return noDb();
  const row = await load(env, params.id);
  if (!row) return json({ error: 'Not found' }, 404);
  const etag = `"${row.rev}"`;
  if ((request.headers.get('If-None-Match') ?? '').replace(/^W\//, '') === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-store' } });
  }
  const res = json({ id: row.id, data: JSON.parse(row.data), rev: row.rev, updated: row.updated, locked: !!row.pin_hash });
  res.headers.set('ETag', etag);
  return res;
}

export async function onRequestPut({ request, env, params }) {
  if (!env.DB) return noDb();
  try {
    const row = await load(env, params.id);
    if (!row) return json({ error: 'Not found' }, 404);
    if (!(await pinOk(row, request))) return json({ error: 'Wrong PIN' }, 403);
    const body = await readBody(request);
    const t = now();

    if ('pin' in body && !('data' in body)) {
      const pin = String(body.pin ?? '');
      await env.DB.prepare(`UPDATE characters SET pin_hash = ? WHERE id = ?`)
        .bind(pin ? await pinHash(row.id, pin) : null, row.id)
        .run();
      return json({ locked: !!pin, rev: row.rev, updated: row.updated });
    }

    if (!isSheet(body.data)) return json({ error: 'Missing sheet data' }, 400);
    if (!body.force && Number(body.rev) !== row.rev) {
      return json({ error: 'Changed elsewhere', rev: row.rev, updated: row.updated }, 409);
    }
    const m = meta(body.data);
    const rev = row.rev + 1;
    // Written only on the version just read: another save that lands in between is never overwritten
    // unseen; this save gets 409 instead.
    const [, update] = await env.DB.batch([
      env.DB.prepare(`INSERT OR REPLACE INTO revisions (character_id, rev, data, saved) VALUES (?, ?, ?, ?)`).bind(row.id, row.rev, row.data, row.updated),
      env.DB.prepare(`UPDATE characters SET name = ?, player = ?, summary = ?, data = ?, rev = ?, updated = ? WHERE id = ? AND rev = ?`).bind(
        m.name, m.player, m.summary, JSON.stringify(body.data), rev, t, row.id, row.rev,
      ),
      env.DB.prepare(
        `DELETE FROM revisions WHERE character_id = ? AND rev NOT IN
           (SELECT rev FROM revisions WHERE character_id = ? ORDER BY rev DESC LIMIT ?)`,
      ).bind(row.id, row.id, KEEP_REVISIONS),
    ]);
    if (!update?.meta?.changes) {
      const cur = await load(env, row.id);
      return json({ error: 'Changed elsewhere', rev: cur?.rev, updated: cur?.updated }, 409);
    }
    return json({ rev, updated: t });
  } catch (e) {
    return fail(e);
  }
}

export async function onRequestDelete({ request, env, params }) {
  if (!env.DB) return noDb();
  const row = await load(env, params.id);
  if (!row) return json({ error: 'Not found' }, 404);
  if (!(await pinOk(row, request))) return json({ error: 'Wrong PIN' }, 403);
  await env.DB.prepare(`UPDATE characters SET deleted = ? WHERE id = ?`).bind(now(), row.id).run();
  return json({ deleted: true });
}
