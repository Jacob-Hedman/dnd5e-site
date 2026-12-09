// The Codex gate (Pages project "codex-gate"): one sign-in, then a choice of edition.
//
//   GET  /                     signed in: the picker (two boxes, D&D 3.5 and D&D 5e, with counts)
//                              otherwise: the login page
//   POST /__login              password check (the same SITE_PASSWORD as both sites)
//   GET  /__go?to=35|5e&next=  signed in: a one-time ticket, then 303 to <site>/__handoff
//                              otherwise: the login page, which returns here afterwards
//   GET  /__logout             the sign-out page; POST signs out of the gate
//
// The gate holds no Codex content and no data beyond the counts in ../counts.json. Each site keeps
// its own session cookie; the ticket (./_lib/handoff.js) is how the gate vouches for a reader.
//
// Secrets: SITE_PASSWORD and HANDOFF_SECRET (identical on codex-gate, dnd35-codex and dnd5e-codex),
// SESSION_SECRET (the gate's own).
// Variables: SITE_35_URL, SITE_5E_URL (e.g. https://dnd35-codex.pages.dev). The gate never
// redirects anywhere else.

import { safeEqual, sha256Hex } from './_lib/apiAuth.js';
import { mintTicket } from './_lib/handoff.js';
import counts from '../counts.json' with { type: 'json' };

const COOKIE = '__Host-codex_session';
const SESSION_DAYS = 14;
const cookieAttrs = 'Path=/; HttpOnly; Secure; SameSite=Lax';
const CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': CSP,
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
};

const EDITIONS = {
  35: { env: 'SITE_35_URL', label: 'D&D 3.5', key: '3.5' },
  '5e': { env: 'SITE_5E_URL', label: 'D&D 5e', key: '5e' },
};

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
const sessionSig = async (env, exp) => hmacHex(env.SESSION_SECRET, `session:v2:${await sha256Hex(env.SITE_PASSWORD)}:${exp}`);

function getCookie(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1);
  }
  return null;
}

async function hasValidSession(request, env) {
  const raw = getCookie(request, COOKIE);
  const m = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(raw ?? '');
  if (!m || Number(m[1]) * 1000 < Date.now()) return false;
  return safeEqual(await sessionSig(env, m[1]), m[2]);
}

// Same rules as the sites: a path on this site only, printable ASCII, no "//" or "\".
const safePath = (p) =>
  typeof p === 'string' && p.length <= 2048 && /^\/(?![/\\])[\x21-\x5b\x5d-\x7e]*$/.test(p) ? p : '/';

function crossSite(request, url) {
  const site = request.headers.get('Sec-Fetch-Site');
  if (site) return site === 'cross-site';
  const origin = request.headers.get('Origin');
  return !!origin && origin !== url.origin;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n).toLocaleString('en-US');

function siteOrigin(env, to) {
  const e = EDITIONS[to];
  if (!e) return null;
  try {
    const u = new URL(String(env[e.env] ?? ''));
    return u.protocol === 'https:' || u.hostname === 'localhost' ? u : null;
  } catch {
    return null;
  }
}

function page({ title, body, status = 200, cookies = [] }) {
  const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<meta name="theme-color" content="#000000" />
<title>Codex · ${esc(title)}</title>
<style>
  :root { color-scheme: light; --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace; --sans: "Helvetica Neue", Helvetica, Arial, sans-serif; }
  * { box-sizing: border-box; margin: 0; }
  body { min-height: 100vh; display: grid; grid-template-rows: auto 1fr auto; background: #fff; color: #000; font: 15px/1.5 var(--sans); }
  header { background: #000; color: #fff; height: 60px; display: flex; align-items: center; gap: 12px; padding: 0 24px; font: 900 22px/1 var(--sans); letter-spacing: .02em; text-transform: uppercase; }
  header i { width: 0; height: 0; border-left: 13px solid transparent; border-right: 13px solid transparent; border-top: 22px solid #fff; }
  header small { font: 500 11px var(--mono); letter-spacing: .1em; color: #9a9a9a; }
  main { display: grid; place-items: center; padding: 32px 16px; }
  .card { width: min(100%, 26rem); border: 3px solid #000; box-shadow: 10px 10px 0 #ff2a1a; padding: 22px 22px 18px; background: #fff; }
  .line { display: flex; border: 2px solid #000; width: max-content; font: 500 11.5px var(--mono); text-transform: uppercase; letter-spacing: .06em; }
  .line span { padding: 4px 9px; }
  .line span + span { border-left: 2px solid #000; background: #ff2a1a; color: #fff; }
  h1 { margin: 14px 0 8px; font: 900 48px/.9 var(--sans); text-transform: uppercase; letter-spacing: -.03em; }
  p.sub { font: 500 12.5px/1.55 var(--mono); text-transform: uppercase; letter-spacing: .03em; }
  form { margin-top: 18px; display: grid; gap: 10px; }
  input[type=password] { width: 100%; height: 52px; padding: 0 12px; font: 600 18px var(--sans); color: #000; background: #fff; border: 3px solid #000; border-radius: 0; outline: none; }
  input[type=password]:focus { box-shadow: 5px 5px 0 #ff2a1a; }
  button { height: 48px; font: 700 14px var(--mono); text-transform: uppercase; letter-spacing: .04em; cursor: pointer; color: #fff; background: #000; border: 3px solid #000; border-radius: 0; padding: 0 16px; }
  button:hover { background: #ff2a1a; border-color: #ff2a1a; }
  :focus-visible { outline: 3px solid #ff2a1a; outline-offset: 1px; }
  .err { font: 600 12px var(--mono); text-transform: uppercase; min-height: 1.3em; }
  .err:not(:empty) { background: #ffd200; padding: 4px 8px; }
  .pick { width: min(100%, 60rem); }
  .pick h1 { font-size: clamp(36px, 7vw, 64px); }
  .boxes { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: 28px; margin-top: 24px; }
  a.box { display: grid; gap: 14px; align-content: start; border: 3px solid #000; box-shadow: 10px 10px 0 #ff2a1a; padding: 22px; color: #000; text-decoration: none; background: #fff; }
  a.box:hover, a.box:focus-visible { box-shadow: 10px 10px 0 #000; background: #fff6f5; }
  a.box h2 { font: 900 40px/.95 var(--sans); text-transform: uppercase; letter-spacing: -.02em; }
  a.box .tag { font: 500 11.5px var(--mono); text-transform: uppercase; letter-spacing: .06em; }
  a.box dl { display: grid; grid-template-columns: 1fr auto; border-top: 2px solid #000; font: 500 13px var(--mono); }
  a.box dt, a.box dd { padding: 6px 0; border-bottom: 1px solid #ddd; }
  a.box dd { text-align: right; font-weight: 700; }
  a.box .go { font: 700 14px var(--mono); text-transform: uppercase; }
  a.box .note { font: 500 11.5px var(--mono); color: #555; }
  footer { padding: 14px 24px; display: flex; justify-content: flex-end; }
  footer form { margin: 0; }
  footer button { height: 36px; font-size: 12px; background: #fff; color: #000; }
</style>
</head>
<body>
  <header><i aria-hidden="true"></i>Codex <small>3.5 · 5e</small></header>
  <main>${body}</main>
</body>
</html>`, { status, headers });
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, ...SECURITY_HEADERS });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 303, headers });
}

const loginPage = (nextPath, failed) =>
  page({
    title: 'sign in',
    status: 401,
    body: `<div class="card">
      <div class="line"><span>Private archive</span><span>Restricted</span></div>
      <h1>Sign in</h1>
      <p class="sub">Enter the password to open the Codex.</p>
      <form method="post" action="/__login">
        <input type="hidden" name="next" value="${esc(nextPath)}" />
        <input type="password" name="password" placeholder="Password" aria-label="Password" autofocus autocomplete="current-password" required />
        <button type="submit">Open the Codex</button>
      </form>
      <div class="err" role="alert">${failed ? 'Wrong password. Nothing stirs.' : ''}</div>
    </div>`,
  });

const logoutPage = () =>
  page({
    title: 'sign out',
    body: `<div class="card">
      <div class="line"><span>Private archive</span><span>Restricted</span></div>
      <h1>Sign out</h1>
      <p class="sub">Close the Codex on this device.</p>
      <form method="post" action="/__logout"><button type="submit">Sign out</button></form>
    </div>`,
  });

function box(to, data) {
  const e = EDITIONS[to];
  const rows = (data?.rows ?? []).map(([label, n]) => `<dt>${esc(label)}</dt><dd>${fmt(n)}</dd>`).join('');
  const note = data?.note ? `<span class="note">${esc(data.note)}</span>` : '';
  const built = data?.built ? `<span class="note">Data built ${esc(data.built)}</span>` : '';
  return `<a class="box" href="/__go?to=${to}">
      <span class="tag">${esc(data?.tag ?? '')}</span>
      <h2>${esc(e.label)}</h2>
      <dl>${rows}</dl>
      ${note}${built}
      <span class="go">Open the ${esc(e.label)} Codex →</span>
    </a>`;
}

const pickerPage = () =>
  page({
    title: 'choose an edition',
    body: `<div class="pick">
      <div class="line"><span>Private archive</span><span>Choose an edition</span></div>
      <h1>The Codex</h1>
      <p class="sub">Two editions, two separate libraries. Nothing is shared between them.</p>
      <div class="boxes">${box('35', counts['3.5'])}${box('5e', counts['5e'])}</div>
    </div>
    <footer><form method="post" action="/__logout"><button type="submit">Sign out</button></form></footer>`,
  });

export async function onRequest(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);

  if (!env.SITE_PASSWORD || !env.SESSION_SECRET || !env.HANDOFF_SECRET) {
    return new Response('Authentication is not configured for this deployment.', { status: 503, headers: SECURITY_HEADERS });
  }

  if (url.pathname === '/robots.txt') return ctx.next();

  if (url.pathname === '/__logout') {
    if (request.method === 'POST' && !crossSite(request, url)) return redirect('/', [`${COOKIE}=; Max-Age=0; ${cookieAttrs}`]);
    return logoutPage();
  }

  if (request.method === 'POST' && url.pathname === '/__login') {
    if (crossSite(request, url)) return loginPage('/', false);
    let password = '';
    let nextPath = '/';
    try {
      const form = await request.formData();
      password = String(form.get('password') ?? '');
      nextPath = safePath(String(form.get('next') ?? '/'));
    } catch {
      // malformed body -> a failed attempt
    }
    const [got, want] = await Promise.all([sha256Hex(password), sha256Hex(env.SITE_PASSWORD)]);
    if (password && safeEqual(got, want)) {
      const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
      return redirect(nextPath, [`${COOKIE}=${exp}.${await sessionSig(env, exp)}; Max-Age=${SESSION_DAYS * 86400}; ${cookieAttrs}`]);
    }
    await new Promise((r) => setTimeout(r, 400));
    return loginPage(nextPath, true);
  }

  const signedIn = await hasValidSession(request, env);

  if (url.pathname === '/__go') {
    const to = url.searchParams.get('to') ?? '';
    const target = siteOrigin(env, to);
    if (!target) return redirect('/');
    const nextPath = safePath(url.searchParams.get('next') ?? '/');
    if (!signedIn) return loginPage(safePath(`/__go?to=${encodeURIComponent(to)}&next=${encodeURIComponent(nextPath)}`), false);
    const ticket = await mintTicket(env, target.host);
    return redirect(`${target.origin}/__handoff?t=${ticket}&next=${encodeURIComponent(nextPath)}`);
  }

  if (url.pathname === '/' || url.pathname === '/index.html') return signedIn ? pickerPage() : loginPage('/', false);
  return redirect('/');
}
