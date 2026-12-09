// /data/glossary.json: the glossary cards behind highlighted words (src/lib/glossary.ts, src/scripts/rules.ts).
import type { APIRoute } from 'astro';
import { glossary } from '../../lib/glossary';

export const GET: APIRoute = () => new Response(JSON.stringify(glossary()), { headers: { 'Content-Type': 'application/json' } });
