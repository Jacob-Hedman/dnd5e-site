// GET /api/portrait?url=https://…  the image at a link, for a character portrait (server/portrait.js).
import { portraitFrom } from '../../server/portrait.js';
import { json } from '../../server/characters.js';

export async function onRequestGet({ request }) {
  const r = await portraitFrom(new URL(request.url).searchParams.get('url'));
  if (r.error) return json({ error: r.error }, r.status);
  return new Response(r.body, { headers: { 'Content-Type': r.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
