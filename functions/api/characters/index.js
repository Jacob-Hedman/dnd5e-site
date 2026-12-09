// GET  /api/characters        the library list (no sheet data)
//      ?deleted=1              the deleted characters instead, newest deletion first, with `deleted`
//                              (restore one with POST /api/characters/:id/restore)
// POST /api/characters        create: { data, pin? } -> { id, rev }
import { json, now, newId, pinHash, meta, readBody, isSheet, noDb, fail } from '../../../server/characters.js';

export async function onRequestGet({ request, env }) {
  if (!env.DB) return noDb();
  if (new URL(request.url).searchParams.get('deleted') === '1') {
    const { results } = await env.DB.prepare(
      `SELECT id, name, player, summary, rev, updated, deleted, pin_hash IS NOT NULL AS locked
         FROM characters WHERE deleted IS NOT NULL ORDER BY deleted DESC LIMIT 50`,
    ).all();
    return json({ characters: results.map((r) => ({ ...r, locked: !!r.locked })) });
  }
  const { results } = await env.DB.prepare(
    `SELECT id, name, player, summary, rev, updated, pin_hash IS NOT NULL AS locked
       FROM characters WHERE deleted IS NULL ORDER BY updated DESC`,
  ).all();
  return json({ characters: results.map((r) => ({ ...r, locked: !!r.locked })) });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return noDb();
  try {
    const body = await readBody(request);
    if (!isSheet(body.data)) return json({ error: 'Missing sheet data' }, 400);
    const id = newId();
    const t = now();
    const m = meta(body.data);
    const pin = body.pin ? String(body.pin) : '';
    await env.DB.prepare(
      `INSERT INTO characters (id, name, player, summary, data, pin_hash, rev, created, updated)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(id, m.name, m.player, m.summary, JSON.stringify(body.data), pin ? await pinHash(id, pin) : null, t, t)
      .run();
    return json({ id, rev: 1, updated: t }, 201);
  } catch (e) {
    return fail(e);
  }
}
