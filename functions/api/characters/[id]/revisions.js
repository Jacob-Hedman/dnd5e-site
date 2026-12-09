// GET /api/characters/:id/revisions          earlier versions: [{ rev, saved, name }]
// GET /api/characters/:id/revisions?rev=N    one version's sheet: { rev, saved, data }
// Restoring is a normal save of that data, so it becomes a new revision itself.
import { json, noDb } from '../../../../server/characters.js';

export async function onRequestGet({ request, env, params }) {
  if (!env.DB) return noDb();
  const rev = new URL(request.url).searchParams.get('rev');
  if (rev) {
    const r = await env.DB.prepare(`SELECT rev, saved, data FROM revisions WHERE character_id = ? AND rev = ?`)
      .bind(params.id, Number(rev))
      .first();
    return r ? json({ rev: r.rev, saved: r.saved, data: JSON.parse(r.data) }) : json({ error: 'Not found' }, 404);
  }
  const { results } = await env.DB.prepare(
    `SELECT rev, saved, json_extract(data, '$.header.name') AS name FROM revisions WHERE character_id = ? ORDER BY rev DESC`,
  )
    .bind(params.id)
    .all();
  return json({ revisions: results });
}
