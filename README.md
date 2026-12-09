# dnd5e-site: the D&D 5e Codex

The 5th edition Codex: a searchable reference (and, later, character sheets) built from
[`dnd5e-db`](https://github.com/Jacob-Hedman/dnd5e-db). It is **fully separate from the 3.5 Codex**:
its own repo, Pages project (`dnd5e-codex`), D1 database (`codex5e-characters`) and data.

It started as a one-time copy of [`dnd35-site`](https://github.com/Jacob-Hedman/dnd35-site) at
commit 99ea360 (look, gate, security checks), with all 3.5 data and 3.5 rules code left out. There is
no shared package: a fix that matters to both sites is ported by hand.

## Layout

| Path | What |
|---|---|
| `src/` | The Astro site (Astro 7 + Tailwind v4, static) |
| `functions/_middleware.js` | Password gate for every request; accepts gate tickets at `/__handoff` |
| `server/handoff.js` | Ticket check (copy of the 3.5 site's file) |
| `migrations/` | D1 migrations for `codex5e-characters` |
| `gate/` | The Codex gate, its own Pages project `codex-gate`: shared sign-in + edition picker |

## Sign-in

1. `codex-gate` asks for the password (same `SITE_PASSWORD` as the 3.5 site) and shows two boxes,
   D&D 3.5 and D&D 5e, with content counts from `gate/counts.json`.
2. Picking one mints a 60-second, single-use ticket for that site's host; the site's `/__handoff`
   checks it and sets its own 14-day `__Host-codex_session` cookie.
3. `GATE_URL` (in `wrangler.toml` here; a Pages variable on `dnd35-codex`) turns this on. Each site
   keeps a local `/__login` as a fallback.

Secrets on each Pages project (`wrangler pages secret put <NAME> --project-name <project>`):

| Secret | dnd35-codex | dnd5e-codex | codex-gate |
|---|---|---|---|
| `SITE_PASSWORD` | the password | same | same |
| `HANDOFF_SECRET` (signs tickets) | shared value | same | same |
| `SESSION_SECRET` (signs cookies) | its own, untouched | its own | its own |

Without them a project answers 503 (the 3.5 site only ignores tickets without `HANDOFF_SECRET`).
Set each project to **Fail closed** (Settings → Runtime) as on the 3.5 site.

## Data

The pages are built from JSON exported from `dnd5e.db` (repo dnd5e-db) and committed here, as on the
3.5 site: `src/data/<kind>.json` (full records) and `public/data/` (browse indexes and search).

```bash
npm run export        # reads ../dnd5e-db/dnd5e.db (or pass a path); refuses a database without meta.edition = '5e'
node gate/build-counts.mjs --35 ../dnd35-site/src/data/meta.json --5e ../dnd5e-db/dnd5e.db   # picker numbers
```

A 2014 entry keeps its slug (`/spells/fireball`); a 2024 entry ends in `-2024` (`/spells/fireball-2024`).

## Printable sheet

`/characters/print/?id=…&style=modern|classic` (sheet → More → Print / PDF) draws a character as paper
pages for pen-and-paper play; the browser's Print / Save as PDF makes the file. Two looks on one layout:
**Modern** (the Codex's black / red / white, `src/styles/print5e.css`) and **Classic** (serif, parchment and
crimson, `src/styles/print5e-classic.css`). Markup: `src/lib/print5e.ts`; tests: `tests/print5e.test.ts`.

## Develop

```bash
npm install
npm run dev           # the site, no gate
npm run test:gate     # this site's gate + tickets
npm run test:picker   # the Codex gate
npm run build
```

Picker counts: `node --no-warnings gate/build-counts.mjs --35 ../dnd35-site/src/data/meta.json --5e ../dnd5e-db/dnd5e.db`
(both read-only), then commit `gate/counts.json`.

## Deploy

Push to `main`: `.github/workflows/deploy.yml` tests, builds and deploys `dnd5e-codex` and `codex-gate`.
Needs the repo secret `CLOUDFLARE_API_TOKEN`.
