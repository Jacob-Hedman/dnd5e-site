-- Sign-in tickets from the Codex gate are single use: each ticket's nonce is kept here until it
-- expires (server/handoff.js). Rows live about a minute.
CREATE TABLE IF NOT EXISTS handoff_nonces (
  nonce TEXT PRIMARY KEY,
  exp   INTEGER NOT NULL
);
