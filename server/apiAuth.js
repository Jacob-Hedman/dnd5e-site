// Bearer tokens for the API other apps use (/api/v1/*). The password gate in functions/_middleware.js
// lets /api/v1/* through only with a valid token (authenticate below), and each route then checks
// the character and the scope (allow below). Everything fails closed: no database, an unreadable
// token table or a missing check answers an error, never data.
//
// A token is 32 random bytes, base64url (43 characters). Only its SHA-256 is stored. A token opens
// exactly one character, with the scopes it was made with.

export const SCOPES = ['read', 'write:play', 'write:build'];
// What a token may do is chosen as a tier. Every tier reads the whole sheet.
export const TIERS = {
  1: ['read'], // read only
  2: ['read', 'write:play'], // read, and change play state (hit points, coins, gear, conditions, spells used …)
  3: ['read', 'write:play', 'write:build'], // read, and change everything on the sheet
};
/** The tier a set of scopes amounts to. */
export const tierOf = (scopes) => (scopes.includes('write:build') ? 3 : scopes.includes('write:play') ? 2 : 1);
export const MAX_TOKENS = 20; // live tokens per character
const LAST_USED_EVERY_MS = 60_000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256Hex = async (s) => toHex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

// Constant-time string comparison (both sides are fixed-length hex digests).
export function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

/** A new token: the secret (shown once) and what is stored. */
export async function newToken() {
  const token = b64url(random(32));
  return { token, tokenId: 't' + [...random(10)].map((b) => (b % 36).toString(36)).join(''), hash: await sha256Hex(token) };
}

/** The scopes for a new token from a request body: `tier` 1–3, or (older clients) a list of scopes. Reading
 * always comes with it. Null when neither is valid. */
export function parseScopes(body) {
  if (body?.tier != null) return Number.isInteger(body.tier) && TIERS[body.tier] ? [...TIERS[body.tier]] : null;
  const v = body?.scopes;
  if (!Array.isArray(v) || !v.length) return null;
  const set = new Set(['read', ...v.map(String)]);
  if ([...set].some((s) => !SCOPES.includes(s))) return null;
  return SCOPES.filter((s) => set.has(s));
}

// Responses of /api/v1: JSON, `{ error, code }` on errors, never cached by shared caches.
export const apiJson = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
export const apiError = (status, code, error, headers) => apiJson({ error, code }, status, headers);

const unauthorized = () =>
  apiError(401, 'unauthorized', 'A valid API token is required (Authorization: Bearer <token>).', { 'WWW-Authenticate': 'Bearer' });

/**
 * Checks the request's bearer token. Returns `{ token }` ({ id, characterId, label, scopes }) or
 * `{ response }` with the error to send. `waitUntil` (optional) keeps the last-used update off the
 * response path.
 */
export async function authenticate(request, env, waitUntil) {
  const m = /^Bearer ([^\s]+)$/.exec(request.headers.get('Authorization') ?? '');
  if (!m || !TOKEN_RE.test(m[1])) return { response: unauthorized() };
  if (!env.DB) return { response: apiError(503, 'unavailable', 'The character library is not configured on this deployment.') };
  const hash = await sha256Hex(m[1]);
  let row;
  try {
    row = await env.DB.prepare(
      `SELECT token_id, character_id, label, scopes, hash, last_used, revoked FROM api_tokens WHERE hash = ?`,
    ).bind(hash).first();
  } catch {
    return { response: apiError(503, 'unavailable', 'Tokens cannot be checked right now.') };
  }
  if (!row || row.revoked || !safeEqual(String(row.hash), hash)) return { response: unauthorized() };

  const now = Date.now();
  if (!row.last_used || now - Date.parse(row.last_used) >= LAST_USED_EVERY_MS) {
    const t = new Date(now).toISOString();
    const update = env.DB.prepare(`UPDATE api_tokens SET last_used = ? WHERE token_id = ?`).bind(t, row.token_id).run().catch(() => {});
    if (waitUntil) waitUntil(update);
    else await update;
  }
  // Every token reads (tokens made before tiers could lack the scope; they read now too).
  const scopes = [...new Set(['read', ...String(row.scopes).split(' ').filter(Boolean)])];
  return { token: { id: row.token_id, characterId: row.character_id, label: row.label, scopes } };
}

/**
 * For a /api/v1 route: the token the gate checked, if it may use `scope` (or one of a list of
 * scopes) on character `id`.
 * Returns `{ token }` or `{ response }`. Another character's id is "not found", the same as an id
 * that does not exist, so a token cannot probe for other characters.
 */
export function allow(data, id, scope) {
  const token = data?.apiToken;
  if (!token) return { response: unauthorized() };
  if (token.characterId !== id) return { response: apiError(404, 'not_found', 'Not found') };
  const any = Array.isArray(scope) ? scope : [scope];
  if (!any.some((s) => token.scopes.includes(s))) return { response: apiError(403, 'scope', `This token lacks the "${any.join('" or "')}" scope.`) };
  return { token };
}

// ---- CORS: browser apps (Foundry) on an allowed origin. API_ALLOWED_ORIGINS is a comma-separated
// list of exact origins ("https://vtt.example.com,http://localhost:30000"); there is no wildcard.

function allowedOrigins(env) {
  return String(env.API_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\/[^/\s*]+$/.test(s));
}

/** The request's Origin when it is on the allowlist, else null. */
export function corsOrigin(request, env) {
  const origin = request.headers.get('Origin');
  return origin && allowedOrigins(env).includes(origin) ? origin : null;
}

/** Adds the CORS headers for an allowed origin to a response's headers. */
export function withCors(headers, origin) {
  headers.append('Vary', 'Origin');
  if (!origin) return headers;
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Expose-Headers', 'ETag, Idempotent-Replay');
  return headers;
}

/** The answer to an OPTIONS preflight. */
export function preflight(request, env) {
  const origin = corsOrigin(request, env);
  if (!origin) return apiError(403, 'cors', 'This origin is not allowed to use the API.', { Vary: 'Origin' });
  const headers = withCors(new Headers({ 'Cache-Control': 'no-store' }), origin);
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-None-Match');
  headers.set('Access-Control-Max-Age', '600');
  return new Response(null, { status: 204, headers });
}
