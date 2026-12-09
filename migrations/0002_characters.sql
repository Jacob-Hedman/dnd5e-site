-- The 5e character library (character sheets). Rows hold the sheet document as JSON (src/lib/sheet5e.ts);
-- the list page reads the small columns only. Same shape as the 3.5 Codex's library, in this site's own D1.
CREATE TABLE IF NOT EXISTS characters (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL DEFAULT '',
  player   TEXT NOT NULL DEFAULT '',
  summary  TEXT NOT NULL DEFAULT '',
  data     TEXT NOT NULL,
  pin_hash TEXT,
  rev      INTEGER NOT NULL DEFAULT 1,
  created  TEXT NOT NULL,
  updated  TEXT NOT NULL,
  deleted  TEXT
);
CREATE INDEX IF NOT EXISTS characters_updated ON characters (deleted, updated);

-- Earlier versions of each sheet, newest 20 kept per character. Every save keeps the version it replaces.
CREATE TABLE IF NOT EXISTS revisions (
  character_id TEXT NOT NULL,
  rev          INTEGER NOT NULL,
  data         TEXT NOT NULL,
  saved        TEXT NOT NULL,
  PRIMARY KEY (character_id, rev)
);
