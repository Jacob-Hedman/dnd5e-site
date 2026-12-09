// Self-test for the Codex gate (gate/functions/_middleware.js): `npm run test:picker`.
// Drives onRequest() with Node's Request/Response; tickets are checked with the same acceptTicket()
// the two sites use.
import { onRequest } from './functions/_middleware.js';
import { acceptTicket } from './functions/_lib/handoff.js';

const ORIGIN = 'https://codex-gate.test';
const ENV = {
  SITE_PASSWORD: 'test password',
  SESSION_SECRET: 'test-gate-session-secret',
  HANDOFF_SECRET: 'test-handoff-secret',
  SITE_35_URL: 'https://dnd35-codex.test',
  SITE_5E_URL: 'https://dnd5e-codex.test',
};
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};
async function call(method, path, { env = ENV, headers = {}, form } = {}) {
  const init = { method, headers: { ...headers } };
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  const res = await onRequest({ request: new Request(ORIGIN + path, init), env, next: async () => new Response('robots'), data: {} });
  return { res, body: await res.text(), cookies: res.headers.getSetCookie() };
}
const same = { 'Sec-Fetch-Site': 'same-origin', Origin: ORIGIN };

{
  const { res } = await call('GET', '/', { env: {} });
  check(res.status === 503, 'no secrets -> 503');
  {
    const { HANDOFF_SECRET, ...noHandoff } = ENV;
    const r = await call('GET', '/', { env: noHandoff });
    check(r.res.status === 503, 'no HANDOFF_SECRET -> 503');
  }
}
{
  const { res, body } = await call('GET', '/');
  check(res.status === 401 && body.includes('Sign in') && !body.includes('Choose an edition'), 'no session -> login page, no picker');
  check(/default-src 'none'/.test(res.headers.get('Content-Security-Policy')) && res.headers.get('X-Frame-Options') === 'DENY', 'login page has a no-script CSP and no framing');
}
{
  const { res, cookies } = await call('POST', '/__login', { form: { password: 'nope', next: '/' }, headers: same });
  check(res.status === 401 && !cookies.length, 'wrong password -> no cookie');
}
const ok = await call('POST', '/__login', { form: { password: ENV.SITE_PASSWORD, next: '/__go?to=5e&next=%2Fspells%2F' }, headers: same });
const cookie = ok.cookies.find((c) => c.startsWith('__Host-codex_session='));
check(ok.res.status === 303 && ok.res.headers.get('Location') === '/__go?to=5e&next=%2Fspells%2F' && /Max-Age=1209600/.test(cookie ?? ''), 'right password -> session cookie, back to next');
const jar = { Cookie: cookie.split(';')[0] };
{
  const { res, body } = await call('GET', '/', { headers: jar });
  check(res.status === 200 && body.includes('D&amp;D 3.5') && body.includes('D&amp;D 5e') && body.includes('href="/__go?to=35"') && body.includes('href="/__go?to=5e"'), 'signed in -> picker with both editions');
  check(!/<script/i.test(body), 'picker has no scripts');
}
for (const [to, site] of [['35', ENV.SITE_35_URL], ['5e', ENV.SITE_5E_URL]]) {
  const { res } = await call('GET', `/__go?to=${to}&next=${encodeURIComponent('/feats/?q=a')}`, { headers: jar });
  const loc = new URL(res.headers.get('Location'));
  check(res.status === 303 && loc.origin === site && loc.pathname === '/__handoff' && loc.searchParams.get('next') === '/feats/?q=a', `__go to=${to} -> ${site}/__handoff with next`);
  const t = loc.searchParams.get('t');
  check(await acceptTicket(ENV, loc.host, t), `ticket for ${to} is accepted by that site`);
  const other = to === '35' ? new URL(ENV.SITE_5E_URL).host : new URL(ENV.SITE_35_URL).host;
  check(!(await acceptTicket(ENV, other, t)), `ticket for ${to} is refused by the other site`);
}
{
  const { res, body } = await call('GET', '/__go?to=5e&next=/spells/');
  check(res.status === 401 && body.includes('name="next" value="/__go?to=5e&amp;next=%2Fspells%2F"'), '__go without a session -> login page that returns to __go');
}
for (const to of ['', 'x', '4e', 'https://evil.example']) {
  const { res } = await call('GET', `/__go?to=${encodeURIComponent(to)}`, { headers: jar });
  check(res.status === 303 && res.headers.get('Location') === '/', `__go to=${JSON.stringify(to)} -> back to /`);
}
{
  const { res } = await call('GET', '/__go?to=5e&next=//evil.example/', { headers: jar });
  check(new URL(res.headers.get('Location')).searchParams.get('next') === '/', '__go never passes on an off-site next');
  const bad = await call('GET', '/__go?to=5e', { env: { ...ENV, SITE_5E_URL: 'http://dnd5e-codex.test' }, headers: jar });
  check(bad.res.headers.get('Location') === '/', 'a non-https site URL is refused');
}
{
  const { res, cookies } = await call('POST', '/__login', { form: { password: ENV.SITE_PASSWORD, next: '//evil.example' }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  check(res.status === 401 && !cookies.length, 'cross-site login form -> ignored');
}
{
  const { res } = await call('GET', '/', { env: { ...ENV, SITE_PASSWORD: 'changed' }, headers: jar });
  check(res.status === 401, 'changing SITE_PASSWORD ends gate sessions');
}
{
  const get = await call('GET', '/__logout', { headers: jar });
  check(get.res.status === 200 && !get.cookies.length, 'GET /__logout -> button only');
  const out = await call('POST', '/__logout', { headers: { ...jar, 'Sec-Fetch-Site': 'same-origin' } });
  check(out.res.status === 303 && out.cookies.every((c) => /Max-Age=0/.test(c)), 'POST /__logout -> cookie cleared');
}
{
  const { res } = await call('GET', '/anything', { headers: jar });
  check(res.status === 303 && res.headers.get('Location') === '/', 'unknown path -> /');
}
if (failed) {
  console.error(`\n${failed} picker check(s) failed`);
  process.exit(1);
}
console.log('\nall picker checks passed');
