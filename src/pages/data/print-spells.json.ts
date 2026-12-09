// /data/print-spells.json: the table facts of every spell (casting time, range, duration, concentration,
// ritual, components, school, save, damage), keyed by slug, for the printable sheet's spell page.
import type { APIRoute } from 'astro';
import { loadFull } from '../../lib/data';

export const GET: APIRoute = () => {
  const out: Record<string, (string | number)[]> = {};
  for (const s of loadFull('spell') as any[]) {
    out[s.slug] = [
      s.casting_time ?? '', s.range ?? '', s.duration ?? '', s.concentration ? 1 : 0, s.ritual ? 1 : 0, s.components ?? '', s.school ?? '',
      (s.tags?.save ?? []).join(', '), (s.tags?.damage ?? []).join(', '),
    ];
  }
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
};
