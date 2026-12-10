// /data/sheet-tips.json: short hover text for the sheet's tooltips (spells and magic items; the rest is in
// sheet-rules.json). Loaded the first time a tooltip needs it.
import type { APIRoute } from 'astro';
import { loadFull } from '../../lib/data';

const plain = (html: string | null | undefined, cap = 280) => {
  const t = String(html ?? '')
    .replace(/<\/(p|li|h\d)>|<br\s*\/?>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > cap ? `${t.slice(0, cap).replace(/\s+\S*$/, '')}…` : t;
};

export const GET: APIRoute = () => {
  const s: Record<string, (string | number)[]> = {};
  for (const x of loadFull('spell') as any[]) {
    s[x.slug] = [x.line ?? '', x.casting_time ?? '', x.range ?? '', x.duration ?? '', x.concentration ? 1 : 0, x.components ?? '', plain(x.html)];
  }
  const m: Record<string, string> = {};
  for (const x of loadFull('magic_item') as any[]) m[x.slug] = plain(x.html);
  const e: Record<string, string> = {};
  for (const x of loadFull('equipment') as any[]) if (x.html) e[x.slug] = plain(x.html, 200);
  return new Response(JSON.stringify({ s, m, e }), { headers: { 'Content-Type': 'application/json' } });
};
