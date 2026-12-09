// Sign-in handoff from the Codex gate (the edition picker) to this site.
//
// The gate (a separate Pages project, code in dnd5e-site/gate/) signs the reader in with the same
// SITE_PASSWORD, then sends them here with a short-lived ticket:
//
//   GET /__handoff?t=v1.<exp>.<nonce>.<sig>&next=/path
//   sig = HMAC-SHA256(HANDOFF_SECRET, "handoff:v1:<audience host>:<exp>:<nonce>:<sha256(SITE_PASSWORD)>")
//
// A ticket is good for one site (the audience is this host), for 60 seconds, and once: its nonce
// is recorded in D1 (table handoff_nonces, migration 0005). Because it signs the password's
// fingerprint, changing SITE_PASSWORD voids every ticket as well as every session.
//
// HANDOFF_SECRET is shared by the gate and both sites; SESSION_SECRET stays each site's own (cookies
// cannot cross *.pages.dev hosts anyway). Without HANDOFF_SECRET no ticket is minted or accepted.
//
// A copy of the same file lives in dnd35-site (server/handoff.js) and dnd5e-site (server/handoff.js)
// this is the gate's copy: there is no shared package between the sites.

import { safeEqual, sha256Hex } from './apiAuth.js';

export const TICKET_SECONDS = 60;

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

const ticketSig = async (env, audience, exp, nonce) => {
  if (!env.HANDOFF_SECRET || !env.SITE_PASSWORD) throw new Error('handoff not configured');
  return hmacHex(env.HANDOFF_SECRET, `handoff:v1:${audience}:${exp}:${nonce}:${await sha256Hex(env.SITE_PASSWORD)}`);
};

/** Mint a ticket for `audience` (the target site's host, e.g. "dnd35-codex.pages.dev"). Used by the gate. */
export async function mintTicket(env, audience, now = Date.now()) {
  const exp = Math.floor(now / 1000) + TICKET_SECONDS;
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
  return `v1.${exp}.${nonce}.${await ticketSig(env, audience, exp, nonce)}`;
}

/**
 * Check a ticket for this site. Returns true only for a well-formed, correctly signed, unexpired
 * ticket for `audience` whose nonce has not been used before (when env.DB is bound).
 */
export async function acceptTicket(env, audience, ticket, now = Date.now()) {
  const m = /^v1\.(\d{1,12})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(String(ticket ?? ''));
  if (!m) return false;
  const [, exp, nonce, sig] = m;
  if (Number(exp) * 1000 < now || Number(exp) * 1000 > now + (TICKET_SECONDS + 5) * 1000) return false;
  let want;
  try { want = await ticketSig(env, audience, exp, nonce); } catch { return false; } // not configured: closed
  if (!safeEqual(want, sig)) return false;
  if (!env.DB) return true;
  try {
    await env.DB.prepare('DELETE FROM handoff_nonces WHERE exp < ?').bind(Math.floor(now / 1000)).run();
    const res = await env.DB.prepare('INSERT OR IGNORE INTO handoff_nonces (nonce, exp) VALUES (?, ?)').bind(nonce, Number(exp)).run();
    return (res?.meta?.changes ?? 0) === 1; // 0 = seen before: a replay
  } catch {
    return false; // fail closed: no record, no sign-in
  }
}

/** The gate's address from env.GATE_URL, or null when the gate is not configured. */
export function gateUrl(env) {
  try {
    const u = new URL(String(env.GATE_URL ?? ''));
    return u.protocol === 'https:' || u.hostname === 'localhost' ? u.origin : null;
  } catch {
    return null;
  }
}
