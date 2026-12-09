// /data/print-sigils.json: every class's sigil plate (finished SVG), keyed by class slug, for the printable
// character sheet's title plate (src/pages/characters/print.astro). Built from src/data at build time.
import type { APIRoute } from 'astro';
import { loadFull } from '../../lib/data';
import { plate, sigilRow } from '../../lib/sigil';

export const GET: APIRoute = () => {
  const out: Record<string, string> = {};
  for (const c of loadFull('class')) out[c.slug] = plate(sigilRow({ ...c, kind: c.kind ?? 'class' }));
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
};
