// Self-test for the edge password gate (functions/_middleware.js), run in CI before every
// deploy: `npm run test:gate`. It drives onRequest() with Node's own Request/Response and a
// stand-in for the static files, so no Cloudflare runtime is needed.
import { createHash } from 'node:crypto';
import { onRequest } from '../functions/_middleware.js';
import { mintTicket } from '../server/handoff.js';

const ORIGIN = 'https://codex.test';
const ENV = { SITE_PASSWORD: 'test password', SESSION_SECRET: 'test-session-secret', HANDOFF_SECRET: 'test-handoff-secret' };
const CONTENT = '<html>the codex itself</html>';
const staticFile = async () =>
  new Response(CONTENT, { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=0, must-revalidate' } });

let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

async function call(method, path, { env = ENV, headers = {}, form, next = staticFile } = {}) {
  const init = { method, headers: { ...headers } };
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  const res = await onRequest({ request: new Request(ORIGIN + path, init), env, next, data: {} });
  return { res, body: await res.text(), cookies: res.headers.getSetCookie() };
}
const login = (form, headers = { 'Sec-Fetch-Site': 'same-origin', Origin: ORIGIN }) =>
  call('POST', '/__login', { form, headers });
const hasGateHeaders = (res) =>
  res.headers.get('X-Frame-Options') === 'DENY' &&
  res.headers.get('X-Content-Type-Options') === 'nosniff' &&
  /frame-ancestors 'none'/.test(res.headers.get('Content-Security-Policy') ?? '');

// secrets missing: closed, never content
{
  const { res, body } = await call('GET', '/', { env: {} });
  check(res.status === 503 && !body.includes(CONTENT), 'no secrets -> 503, no content');
}

// no session: the login page, never content, with the security headers
for (const path of ['/', '/data/search.json', '/_astro/x.js', '/spells/fireball/', '/robots.txt']) {
  const { res, body } = await call('GET', path);
  check(res.status === 401 && body.includes('Sign in') && !body.includes(CONTENT), `GET ${path} without a session -> login page`);
}
{
  const { res } = await call('GET', '/');
  check(hasGateHeaders(res) && /default-src 'none'/.test(res.headers.get('Content-Security-Policy')), 'login page carries the security headers and a no-script CSP');
}

// wrong password: refused, slowly
{
  const t0 = Date.now();
  const { res, body, cookies } = await login({ password: 'nope', next: '/spells/' });
  check(res.status === 401 && body.includes('Wrong password') && !cookies.length && Date.now() - t0 >= 350, 'wrong password -> 401 after the brute-force delay, no cookie');
}

// right password: a __Host- session cookie, the legacy cookie cleared, back to `next`
const ok = await login({ password: ENV.SITE_PASSWORD, next: '/spells/fireball/?q=a%20b' });
const session = ok.cookies.find((c) => c.startsWith('__Host-codex_session='));
check(ok.res.status === 303 && ok.res.headers.get('Location') === '/spells/fireball/?q=a%20b', 'right password -> 303 to next');
check(!!session && /; Max-Age=1209600;/.test(session) && /HttpOnly/.test(session) && /Secure/.test(session) && /SameSite=Lax/.test(session) && /Path=\//.test(session), 'session cookie: __Host-, 14 days, HttpOnly, Secure, SameSite=Lax, Path=/');
check(ok.cookies.some((c) => /^codex_session=; Max-Age=0/.test(c)), 'legacy codex_session cookie cleared');
const cookie = session.split(';')[0];

// the redirect after sign-in never leaves the site
for (const next of ['/\\evil.example/', '//evil.example/', '/\\/evil.example', 'https://evil.example/', 'evil.example', '/\tevil', '/a\\b', '/ spaced', '/café', '']) {
  const { res } = await login({ password: ENV.SITE_PASSWORD, next });
  const loc = res.headers.get('Location');
  check(loc === '/' && new URL(loc, ORIGIN).origin === ORIGIN, `next=${JSON.stringify(next)} -> redirects to /`);
}

// a login form posted from another site is ignored (no cookie, its `next` dropped)
for (const headers of [{ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.example' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
  const { res, body, cookies } = await login({ password: ENV.SITE_PASSWORD, next: '/\\evil.example/' }, headers);
  check(res.status === 401 && !cookies.length && body.includes('name="next" value="/"'), `cross-site login ${JSON.stringify(headers)} -> ignored`);
}

// with the session: the site, with its CSP and headers, cached privately
{
  const { res, body } = await call('GET', '/spells/fireball/', { headers: { Cookie: `other=1; ${cookie}` } });
  const scriptSrc = (res.headers.get('Content-Security-Policy') ?? '').split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'));
  check(res.status === 200 && body === CONTENT, 'valid session -> content');
  check(hasGateHeaders(res) && scriptSrc === "script-src 'self'", "content carries the security headers and script-src 'self' (no inline scripts)");
  check(res.headers.get('Cache-Control') === 'private, max-age=0, must-revalidate', 'content Cache-Control public -> private');
}

// sessions that must not work
{
  const [name, value] = cookie.split('=');
  const [exp, sig] = value.split('.');
  const tampered = `${name}=${exp}.${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`;
  const later = `${name}=${Number(exp) + 1}.${sig}`;
  for (const [what, c] of [['tampered signature', tampered], ['extended expiry', later], ['old cookie name', `codex_session=${value}`], ['garbage', `${name}=abc`]]) {
    const { res, body } = await call('GET', '/', { headers: { Cookie: c } });
    check(res.status === 401 && !body.includes(CONTENT), `${what} -> login page`);
  }
  const { res } = await call('GET', '/', { env: { ...ENV, SITE_PASSWORD: 'a new password' }, headers: { Cookie: cookie } });
  check(res.status === 401, 'changing SITE_PASSWORD ends existing sessions');
}

// sign-out is a same-site POST; a visit or a foreign form only shows the button
{
  const get = await call('GET', '/__logout', { headers: { Cookie: cookie } });
  check(get.res.status === 200 && /method="post" action="\/__logout"/.test(get.body) && !get.cookies.length, 'GET /__logout -> sign-out page, cookie kept');
  const foreign = await call('POST', '/__logout', { headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } });
  check(foreign.res.status === 200 && !foreign.cookies.length, 'cross-site POST /__logout -> ignored');
  const out = await call('POST', '/__logout', { headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' } });
  check(out.res.status === 303 && out.res.headers.get('Location') === '/' && out.cookies.length === 2 && out.cookies.every((c) => /Max-Age=0/.test(c)), 'POST /__logout -> both cookies cleared');
}

// API without a session: JSON that says how to sign in, never content
for (const path of ['/api', '/api/characters', '/api/entries?name=Fireball', '/data/search.json']) {
  const { res, body } = await call('GET', path);
  const api = path.startsWith('/api');
  check(res.status === 401 && !body.includes(CONTENT) && hasGateHeaders(res) && (api ? /"signIn"/.test(body) && /application\/json/.test(res.headers.get('Content-Type')) : body.includes('Sign in')), `GET ${path} without a session -> 401 ${api ? 'JSON' : 'login page'}`);
}
// a server-side client (no Origin, no Sec-Fetch-Site) can sign in
{
  const { res, cookies } = await call('POST', '/__login', { form: { password: ENV.SITE_PASSWORD } });
  check(res.status === 303 && cookies.some((c) => c.startsWith('__Host-codex_session=')), 'POST /__login without browser headers -> session cookie');
}

// /api/v1/*: a bearer token instead of the cookie, checked here before anything is served
{
  const TOKEN = 'k'.repeat(43);
  const HASH = createHash('sha256').update(TOKEN).digest('hex');
  // A stand-in token table with one live token.
  const db = {
    prepare: () => {
      const stmt = { args: [], bind: (...a) => ((stmt.args = a), stmt), run: async () => ({ meta: { changes: 1 } }) };
      stmt.first = async () => (stmt.args[0] === HASH ? { token_id: 't1', character_id: 'c1', label: 'test', scopes: 'read', hash: HASH, last_used: null, revoked: null } : null);
      return stmt;
    },
  };
  const API_ENV = { ...ENV, DB: db, API_ALLOWED_ORIGINS: 'https://vtt.example.com' };
  let reached = 0;
  const apiRoute = async () => (reached++, new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }));
  const api = (path, headers = {}, env = API_ENV, method = 'GET', next = apiRoute) => call(method, path, { env, headers, next });

  for (const [what, headers] of [
    ['no token', {}],
    ['a malformed token', { Authorization: 'Bearer nope' }],
    ['an unknown token', { Authorization: `Bearer ${'x'.repeat(43)}` }],
    ['a valid session cookie but no token', { Cookie: cookie }],
  ]) {
    reached = 0;
    const { res, body } = await api('/api/v1/characters/c1', headers);
    check(res.status === 401 && reached === 0 && !body.includes(CONTENT) && JSON.parse(body).code === 'unauthorized' && hasGateHeaders(res), `/api/v1 with ${what} -> 401 JSON, nothing served`);
  }
  {
    reached = 0;
    const { res } = await api('/api/v1/characters/c1', { Authorization: `Bearer ${TOKEN}` }, { DB: db });
    check(res.status === 503 && reached === 0, '/api/v1 on a deployment without its secrets -> 503');
  }
  {
    reached = 0;
    const { res } = await api('/api/v1/characters/c1', { Authorization: `Bearer ${TOKEN}` }, { ...ENV, DB: { prepare: () => { throw new Error('down'); } } });
    check(res.status === 503 && reached === 0, '/api/v1 with the token table unreadable -> 503, not open');
  }
  {
    reached = 0;
    const { res, body } = await api('/api/v1/characters/c1', { Authorization: `Bearer ${TOKEN}` });
    check(res.status === 200 && reached === 1 && body === '{"ok":true}' && hasGateHeaders(res), '/api/v1 with a valid token -> the route, with the security headers');
  }
  {
    // No route matched: Pages would serve the static site (its 404 page) — the gate turns that into JSON.
    const { res, body } = await api('/api/v1/nothing', { Authorization: `Bearer ${TOKEN}` }, API_ENV, 'GET', staticFile);
    check(res.status === 404 && !body.includes(CONTENT) && JSON.parse(body).code === 'not_found', '/api/v1 path without a route -> JSON 404, never site content');
  }
  {
    reached = 0;
    const ok = await api('/api/v1/characters/c1', { Origin: 'https://vtt.example.com', 'Access-Control-Request-Method': 'GET' }, API_ENV, 'OPTIONS');
    const bad = await api('/api/v1/characters/c1', { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' }, API_ENV, 'OPTIONS');
    check(ok.res.status === 204 && ok.res.headers.get('Access-Control-Allow-Origin') === 'https://vtt.example.com' && reached === 0, 'CORS preflight from an allowed origin -> 204, route not run');
    check(bad.res.status === 403 && !bad.res.headers.get('Access-Control-Allow-Origin'), 'CORS preflight from another origin -> 403');
  }
  // The token opens /api/v1/* only: the rest of the site, including the cookie API, stays gated.
  for (const path of ['/', '/api/characters', '/api/characters/c1', '/api/characters/c1/tokens', '/api/v1', '/api/v10/characters/c1', '/api/v1x/characters/c1', '/API/V1/characters/c1', '/data/search.json']) {
    reached = 0;
    const { res, body } = await api(path, { Authorization: `Bearer ${TOKEN}` });
    // the cookie API answers JSON that says how to sign in; everything else, the login page
    const asJson = path === '/api' || path.startsWith('/api/');
    check(res.status === 401 && (asJson ? /"signIn"/.test(body) : body.includes('Sign in')) && reached === 0, `GET ${path} with a token but no session -> ${asJson ? '401 JSON' : 'login page'}`);
  }
}

// Entry through the Codex gate (GATE_URL set): tickets for /__handoff, and visits sent to the gate.
{
  const GATE = 'https://codex-gate.test';
  const HOST = new URL(ORIGIN).host;
  const used = new Set();
  // A stand-in for the handoff_nonces table: INSERT OR IGNORE reports 0 changes for a nonce seen before.
  const nonceDb = {
    prepare: (sql) => {
      const stmt = { args: [], bind: (...a) => ((stmt.args = a), stmt) };
      stmt.run = async () => {
        if (sql.startsWith('DELETE')) return { meta: { changes: 0 } };
        const fresh = !used.has(stmt.args[0]);
        used.add(stmt.args[0]);
        return { meta: { changes: fresh ? 1 : 0 } };
      };
      return stmt;
    },
  };
  const GENV = { ...ENV, GATE_URL: GATE, DB: nonceDb };

  // without GATE_URL nothing changes: the local login page
  {
    const { res } = await call('GET', '/spells/');
    check(res.status === 401, 'no GATE_URL -> local login page, as before');
  }
  // with GATE_URL: a visit without a session goes to the gate, carrying where it was going
  {
    const { res, body } = await call('GET', '/spells/fireball/?q=1', { env: GENV });
    check(res.status === 303 && res.headers.get('Location') === `${GATE}/__go?to=5e&next=${encodeURIComponent('/spells/fireball/?q=1')}` && !body.includes(CONTENT), 'GATE_URL: no session -> 303 to the gate');
  }
  {
    const { res, body } = await call('GET', '/__login', { env: GENV });
    check(res.status === 401 && body.includes('Sign in'), 'GATE_URL: /__login still shows the local login page');
    const { res: api } = await call('GET', '/api/characters', { env: GENV });
    check(api.status === 401 && /application\/json/.test(api.headers.get('Content-Type')), 'GATE_URL: cookie API without a session -> 401 JSON, not a redirect');
  }
  // a good ticket: a session cookie and back to next
  const t1 = await mintTicket(GENV, HOST);
  {
    const { res, cookies } = await call('GET', `/__handoff?t=${t1}&next=${encodeURIComponent('/feats/?x=1')}`, { env: GENV });
    const c = cookies.find((x) => x.startsWith('__Host-codex_session='));
    check(res.status === 303 && res.headers.get('Location') === '/feats/?x=1' && !!c && /Max-Age=1209600/.test(c), 'valid ticket -> session cookie, 303 to next');
    const { res: after, body } = await call('GET', '/feats/', { env: GENV, headers: { Cookie: c.split(';')[0] } });
    check(after.status === 200 && body === CONTENT, 'session from a ticket opens the site');
  }
  // tickets that must not work: replayed, other site, expired, tampered, other password, garbage
  {
    const bad = [
      ['a replayed ticket', t1],
      ['a ticket for another site', await mintTicket(GENV, 'dnd35-codex.test')],
      ['an expired ticket', await mintTicket(GENV, HOST, Date.now() - 120_000)],
      ['a tampered ticket', (await mintTicket(GENV, HOST)).replace(/.$/, (ch) => (ch === '0' ? '1' : '0'))],
      ['a ticket signed with another password', await mintTicket({ ...GENV, SITE_PASSWORD: 'other' }, HOST)],
      ['a ticket signed with another handoff secret', await mintTicket({ ...GENV, HANDOFF_SECRET: 'other' }, HOST)],
      ['garbage', 'v1.abc'],
    ];
    for (const [what, t] of bad) {
      const { res, cookies } = await call('GET', `/__handoff?t=${encodeURIComponent(t)}&next=/feats/`, { env: GENV });
      check(res.status === 303 && res.headers.get('Location').startsWith(`${GATE}/__go?to=5e`) && !cookies.length, `${what} -> no cookie, back to the gate`);
    }
    const { res, cookies } = await call('GET', `/__handoff?t=v1.abc`, { env: ENV });
    check(res.status === 401 && !cookies.length, 'bad ticket without GATE_URL -> local login page');
  }
  // next never leaves the site
  for (const next of ['//evil.example/', 'https://evil.example/', '/\\evil.example']) {
    const t = await mintTicket(GENV, HOST);
    const { res } = await call('GET', `/__handoff?t=${t}&next=${encodeURIComponent(next)}`, { env: GENV });
    check(res.headers.get('Location') === '/', `handoff next=${JSON.stringify(next)} -> /`);
  }
  // a site without HANDOFF_SECRET accepts no ticket
  {
    const t = await mintTicket(GENV, HOST);
    const { HANDOFF_SECRET, ...noHandoff } = GENV;
    const { cookies } = await call('GET', `/__handoff?t=${t}`, { env: noHandoff });
    check(!cookies.length, 'no HANDOFF_SECRET -> ticket refused, no session');
  }
  // a nonce table that cannot be written: closed
  {
    const t = await mintTicket(GENV, HOST);
    const { cookies } = await call('GET', `/__handoff?t=${t}`, { env: { ...GENV, DB: { prepare: () => { throw new Error('down'); } } } });
    check(!cookies.length, 'nonce table unreadable -> no session');
  }
  // sign-out continues on the gate
  {
    const out = await call('POST', '/__logout', { env: GENV, headers: { 'Sec-Fetch-Site': 'same-origin' } });
    check(out.res.status === 303 && out.res.headers.get('Location') === `${GATE}/__logout` && out.cookies.every((c) => /Max-Age=0/.test(c)), 'GATE_URL: POST /__logout -> cookies cleared, on to the gate');
  }
}

if (failed) {
  console.error(`\n${failed} gate check(s) failed`);
  process.exit(1);
}
console.log('\nall gate checks passed');
