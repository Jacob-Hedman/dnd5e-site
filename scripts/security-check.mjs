// Build guard: fails the build if any page in dist/ contains markup that could run script.
// The site's pages carry only its own bundled scripts, so the Content-Security-Policy that
// functions/_middleware.js sends can say "script-src 'self'" (no inline scripts at all). This
// check keeps it that way, and catches scraped HTML that got past the template cleaner:
//
//   - an inline <script> that would execute (JSON data blocks are fine), or a script from elsewhere
//   - an inline event handler attribute (onclick=, onerror=, …)
//   - a javascript: URL in href / src / action
//   - <iframe>, <object>, <embed>, <frame>, <base>, <meta http-equiv="refresh">
//
// Runs as an Astro integration after every build (astro.config.mjs), or by hand:
//   node scripts/security-check.mjs [dist]
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RULES = [
  ['inline event handler', /<[a-z][a-z0-9-]*\b[^>]*?\son[a-z]+\s*=/gi],
  ['javascript: URL', /\s(?:href|src|action|formaction|xlink:href)\s*=\s*["']?\s*javascript:/gi],
  ['embedding tag', /<(?:iframe|object|embed|frame|base)\b/gi],
  ['meta refresh', /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/gi],
];

function* htmlFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* htmlFiles(p);
    else if (e.name.endsWith('.html')) yield p;
  }
}

export function scanDist(dist) {
  const problems = [];
  let pages = 0;
  for (const file of htmlFiles(dist)) {
    pages++;
    const html = readFileSync(file, 'utf8');
    const where = (i) => `${relative(dist, file)}: ${JSON.stringify(html.slice(Math.max(0, i - 40), i + 80))}`;
    for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
      const attrs = m[1];
      const src = /\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1];
      const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
      if (src) {
        if (!/^\/(?![/\\])/.test(src)) problems.push(`script from another site: ${where(m.index)}`);
      } else if (!type || /^(module|text\/javascript|application\/javascript)$/.test(type)) {
        problems.push(`inline script: ${where(m.index)}`);
      }
    }
    for (const [what, re] of RULES) for (const m of html.matchAll(re)) problems.push(`${what}: ${where(m.index)}`);
  }
  return { pages, problems };
}

/** Astro integration: run the scan when a build finishes; any finding fails the build. */
export default function securityCheck() {
  return {
    name: 'codex-security-check',
    hooks: {
      'astro:build:done': ({ dir, logger }) => {
        const { pages, problems } = scanDist(fileURLToPath(dir));
        if (problems.length) {
          for (const p of problems.slice(0, 50)) logger.error(p);
          throw new Error(`security check: ${problems.length} problem(s) in the built pages (first ${Math.min(50, problems.length)} above)`);
        }
        logger.info(`security check: ${pages} pages, no inline scripts, event handlers or javascript: URLs`);
      },
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dist = process.argv[2] ?? 'dist';
  const { pages, problems } = scanDist(dist);
  for (const p of problems.slice(0, 50)) console.error(p);
  console.log(`${pages} pages scanned, ${problems.length} problem(s)`);
  process.exit(problems.length ? 1 : 0);
}
