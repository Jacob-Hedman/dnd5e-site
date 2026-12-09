// Edge authentication gate for the whole D&D 5e Codex site (Cloudflare Pages Functions).
//
// Every request — pages, JSON indexes, assets — must carry a valid HMAC-signed
// session cookie, or it receives the login screen instead of content. The
// password check happens HERE, at Cloudflare's edge, before any file is served,
// so nothing in the repo or the served bundle contains the secret.
//
// Secrets (set in the Cloudflare dashboard or `wrangler pages secret put`):
//   SITE_PASSWORD  — the site password (never committed)
//   SESSION_SECRET — random hex used to sign session cookies
// Local testing: `wrangler pages dev` reads both from .dev.vars (gitignored).
// Note: `astro dev` / `astro preview` bypass Functions — local dev stays open.
//
// The one exception to the cookie: the API for other apps, /api/v1/*, which needs a bearer token
// for one character instead (server/apiAuth.js) and never serves anything but its own JSON.
//
// A session signs its expiry together with a fingerprint of the password, so changing
// SITE_PASSWORD (or SESSION_SECRET) signs everyone out.
//
// The Pages project must be set to "Fail closed" (Settings → Runtime → Fail open / closed).
// On the Workers Free plan, "Fail open" serves the static files WITHOUT running this gate
// once the account's daily Functions quota is used up.

import { authenticate, apiError, corsOrigin, withCors, preflight, safeEqual, sha256Hex } from '../server/apiAuth.js';
import { acceptTicket, gateUrl } from '../server/handoff.js';

// Entry through the Codex gate (the 3.5 / 5e picker). Only when GATE_URL is set: a visit without a
// session goes to the gate, which signs in with the same password and sends the reader back with a
// one-time ticket for /__handoff. Without GATE_URL the site keeps its own login page, as before.
// The local login (/__login) always stays available as a fallback.
const GATE_EDITION = '5e';

const COOKIE = '__Host-codex_session'; // __Host-: only ever Secure, Path=/ and this exact host
const LEGACY_COOKIE = 'codex_session'; // the name before 2026-09-25, cleared on sign-in/out
const SESSION_DAYS = 14;

// The site's pages: scripts only from this site (no inline scripts or event handlers; the build
// fails if a page has one, see scripts/security-check.mjs), no plugins, no framing.
const SITE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
// The sign-in pages carry their own inline styles and no scripts at all.
const GATE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
// API responses are data only.
const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Sent with every response: no framing, no MIME sniffing, no Referer to other sites, no
// powerful browser features, and a browsing context of its own.
const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

const enc = new TextEncoder();
const toHex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}


function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1);
  }
  return null;
}

// What a session signs: its expiry and the password's fingerprint (the fingerprint itself
// never leaves the server).
async function sessionSig(env, exp) {
  return hmacHex(env.SESSION_SECRET, `session:v2:${await sha256Hex(env.SITE_PASSWORD)}:${exp}`);
}

async function hasValidSession(request, env) {
  const raw = getCookie(request, COOKIE);
  if (!raw) return false;
  const dot = raw.indexOf('.');
  if (dot <= 0) return false;
  const exp = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!/^\d{1,12}$/.test(exp) || Number(exp) * 1000 < Date.now()) return false;
  return safeEqual(await sessionSig(env, exp), sig);
}

const cookieAttrs = 'Path=/; HttpOnly; Secure; SameSite=Lax';
const clearCookies = [`${COOKIE}=; Max-Age=0; ${cookieAttrs}`, `${LEGACY_COOKIE}=; Max-Age=0; ${cookieAttrs}`];

// Only ever redirect to a path on this site: "/…", never "//host" and no "\" anywhere
// (browsers read "\" as "/", so "/\evil.example" would leave the site). Printable ASCII only,
// which is all a real path + query from the address bar can contain.
const safePath = (p) =>
  typeof p === 'string' && p.length <= 2048 && /^\/(?![/\\])[\x21-\x5b\x5d-\x7e]*$/.test(p) ? p : '/';

// A form posted from another site is never acted on: it could plant its own `next` on the
// login page (login CSRF) or sign a reader out.
function crossSite(request, url) {
  const site = request.headers.get('Sec-Fetch-Site');
  if (site) return site === 'cross-site';
  const origin = request.headers.get('Origin');
  return !!origin && origin !== url.origin;
}

const escAttr = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function gatePage({ title, heading, sub, form, error = '' }) {
  // Codex 1.0 look (white paper, hard black, signal red). Everything is inline: the site's
  // own fonts and CSS sit behind this gate, so the page uses system fonts only.
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<meta name="theme-color" content="#000000" />
<title>D&amp;D 5e Codex · ${title}</title>
<style>
  :root { color-scheme: light; --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  * { box-sizing: border-box; margin: 0; }
  body { min-height: 100vh; display: grid; grid-template-rows: auto 1fr; background: #fff; color: #000; font: 15px/1.5 "Helvetica Neue", Helvetica, Arial, sans-serif; }
  header { background: #000; color: #fff; height: 60px; display: flex; align-items: center; gap: 12px; padding: 0 24px; font: 900 22px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .02em; text-transform: uppercase; }
  header i { width: 0; height: 0; border-left: 13px solid transparent; border-right: 13px solid transparent; border-top: 22px solid #fff; }
  header small { font: 500 11px var(--mono); letter-spacing: .1em; color: #9a9a9a; }
  main { display: grid; place-items: center; padding: 32px 16px; }
  .card { width: min(100%, 26rem); border: 3px solid #000; box-shadow: 10px 10px 0 #ff2a1a; padding: 22px 22px 18px; background: #fff; }
  .line { display: flex; border: 2px solid #000; width: max-content; font: 500 11.5px var(--mono); text-transform: uppercase; letter-spacing: .06em; }
  .line span { padding: 4px 9px; }
  .line span + span { border-left: 2px solid #000; background: #ff2a1a; color: #fff; }
  h1 { margin: 14px 0 8px; font: 900 48px/.9 "Helvetica Neue", Helvetica, Arial, sans-serif; text-transform: uppercase; letter-spacing: -.03em; }
  p.sub { font: 500 12.5px/1.55 var(--mono); text-transform: uppercase; letter-spacing: .03em; }
  form { margin-top: 18px; display: grid; gap: 10px; }
  input[type=password] { width: 100%; height: 52px; padding: 0 12px; font: 600 18px "Helvetica Neue", Helvetica, Arial, sans-serif; color: #000; background: #fff; border: 3px solid #000; border-radius: 0; outline: none; }
  input[type=password]:focus { box-shadow: 5px 5px 0 #ff2a1a; }
  button { height: 48px; font: 700 14px var(--mono); text-transform: uppercase; letter-spacing: .04em; cursor: pointer; color: #fff; background: #000; border: 3px solid #000; border-radius: 0; }
  button:hover { background: #ff2a1a; border-color: #ff2a1a; }
  :focus-visible { outline: 3px solid #ff2a1a; outline-offset: 1px; }
  .err { font: 600 12px var(--mono); text-transform: uppercase; min-height: 1.3em; }
  .err:not(:empty) { background: #ffd200; padding: 4px 8px; }
</style>
</head>
<body>
  <header><i aria-hidden="true"></i>Codex <small>D&amp;D 5e</small></header>
  <main>
    <div class="card">
      <div class="line"><span>Private archive</span><span>Restricted</span></div>
      <h1>${heading}</h1>
      <p class="sub">${sub}</p>
      ${form}
      <div class="err" role="alert">${error}</div>
    </div>
  </main>
</body>
</html>`;
}

const loginPage = (nextPath, failed) =>
  gatePage({
    title: 'sign in',
    heading: 'Sign in',
    sub: 'Enter the password to open the Codex.',
    form: `<form method="post" action="/__login">
        <input type="hidden" name="next" value="${escAttr(nextPath)}" />
        <input type="password" name="password" placeholder="Password" aria-label="Password" autofocus autocomplete="current-password" required />
        <button type="submit">Open the Codex</button>
      </form>`,
    error: failed ? 'Wrong password. Nothing stirs.' : '',
  });

// Signing out is a POST (a link or image elsewhere can't sign anyone out); a plain visit to
// /__logout gets this page with the button.
const logoutPage = () =>
  gatePage({
    title: 'sign out',
    heading: 'Sign out',
    sub: 'Close the Codex on this device.',
    form: `<form method="post" action="/__logout">
        <button type="submit">Sign out</button>
      </form>`,
  });

function withSecurityHeaders(headers, csp) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  headers.set('Content-Security-Policy', csp);
  return headers;
}

function gateResponse(html, status) {
  const headers = withSecurityHeaders(new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  }), GATE_CSP);
  return new Response(html, { status, headers });
}

const loginResponse = (nextPath, failed) => gateResponse(loginPage(nextPath, failed), 401);

function redirect(location, cookies) {
  const headers = withSecurityHeaders(new Headers({ Location: location, 'Cache-Control': 'no-store' }), GATE_CSP);
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 303, headers });
}

// /api/v1/*: a bearer token, never the cookie. A request without a valid token, or one that matches
// no API route (which would fall through to the static site), gets a JSON error and nothing else.
async function apiGate(ctx) {
  const { request, env } = ctx;
  const origin = corsOrigin(request, env);
  const finish = (res) => {
    const out = new Response(res.body, res);
    withSecurityHeaders(out.headers, API_CSP);
    withCors(out.headers, origin);
    return out;
  };
  if (request.method === 'OPTIONS') return finish(preflight(request, env));
  const auth = await authenticate(request, env, ctx.waitUntil?.bind(ctx));
  if (!auth.token) return finish(auth.response);
  ctx.data.apiToken = auth.token;
  let res;
  try {
    res = await ctx.next();
  } catch {
    return finish(apiError(500, 'error', 'Something went wrong.'));
  }
  const type = res.headers.get('Content-Type') ?? '';
  if (res.status !== 304 && !type.startsWith('application/json')) return finish(apiError(404, 'not_found', 'Not found'));
  return finish(res);
}

export async function onRequest(ctx) {
  const { request, env, next } = ctx;
  const url = new URL(request.url);

  // Fail CLOSED if the deployment is missing its secrets — never serve content.
  if (!env.SITE_PASSWORD || !env.SESSION_SECRET) {
    return new Response('Authentication is not configured for this deployment.', {
      status: 503,
      headers: withSecurityHeaders(new Headers({ 'Cache-Control': 'no-store' }), GATE_CSP),
    });
  }

  if (url.pathname.startsWith('/api/v1/')) return apiGate(ctx);

  const gate = gateUrl(env);

  if (url.pathname === '/__logout') {
    // Signed out here, then on the gate too (its page has the button for its own sign-out).
    if (request.method === 'POST' && !crossSite(request, url)) return redirect(gate ? `${gate}/__logout` : '/', clearCookies);
    return gateResponse(logoutPage(), 200);
  }

  // A ticket from the gate: one use, 60 seconds, for this host only.
  if (url.pathname === '/__handoff' && request.method === 'GET') {
    const nextPath = safePath(url.searchParams.get('next') ?? '/');
    if (await acceptTicket(env, url.host, url.searchParams.get('t'))) {
      const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
      const sig = await sessionSig(env, exp);
      return redirect(nextPath, [
        `${COOKIE}=${exp}.${sig}; Max-Age=${SESSION_DAYS * 86400}; ${cookieAttrs}`,
        `${LEGACY_COOKIE}=; Max-Age=0; ${cookieAttrs}`,
      ]);
    }
    // A bad, used or expired ticket: start again at the gate, or the local login without one.
    if (gate) return redirect(`${gate}/__go?to=${GATE_EDITION}&next=${encodeURIComponent(nextPath)}`, []);
    return loginResponse(nextPath, false);
  }

  if (await hasValidSession(request, env)) {
    const res = await next();
    const out = new Response(res.body, res);
    withSecurityHeaders(out.headers, SITE_CSP);
    // Pages marks static files "public"; behind the gate they are one reader's copy.
    const cc = out.headers.get('Cache-Control');
    if (cc && /\bpublic\b/.test(cc)) out.headers.set('Cache-Control', cc.replace(/\bpublic\b/, 'private'));
    return out;
  }

  if (request.method === 'POST' && url.pathname === '/__login') {
    // Posted from another site: show a fresh login page and ignore its `next`.
    if (crossSite(request, url)) return loginResponse('/', false);
    let password = '';
    let nextPath = '/';
    try {
      const form = await request.formData();
      password = String(form.get('password') ?? '');
      nextPath = safePath(String(form.get('next') ?? '/'));
    } catch {
      // malformed body -> treated as a failed attempt below
    }
    // Compare fixed-length digests so length/content never leak via timing.
    const [got, want] = await Promise.all([sha256Hex(password), sha256Hex(env.SITE_PASSWORD)]);
    if (password && safeEqual(got, want)) {
      const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
      const sig = await sessionSig(env, exp);
      return redirect(nextPath, [
        `${COOKIE}=${exp}.${sig}; Max-Age=${SESSION_DAYS * 86400}; ${cookieAttrs}`,
        `${LEGACY_COOKIE}=; Max-Age=0; ${cookieAttrs}`,
      ]);
    }
    await new Promise((r) => setTimeout(r, 400)); // damp brute-force attempts
    return loginResponse(nextPath, true);
  }

  // API clients get a JSON answer that says how to sign in (GET /api, once signed in, has the rest).
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const headers = withSecurityHeaders(new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }), GATE_CSP);
    const body = {
      error: 'Not signed in',
      signIn: 'POST /__login with a form body (application/x-www-form-urlencoded): password=<site password>. Keep the __Host-codex_session cookie from the 303 response and send it with every request; it lasts 14 days.',
      docs: 'GET /api once signed in',
    };
    return new Response(JSON.stringify(body), { status: 401, headers });
  }

  // Any other unauthenticated request: to the gate when there is one, else the login screen —
  // never content. The local login page stays reachable at /__login.
  const here = safePath(url.pathname + url.search);
  if (gate && request.method === 'GET' && url.pathname !== '/__login') {
    return redirect(`${gate}/__go?to=${GATE_EDITION}&next=${encodeURIComponent(here)}`, []);
  }
  return loginResponse(url.pathname === '/__login' ? safePath(url.searchParams.get('next') ?? '/') : here, false);
}
