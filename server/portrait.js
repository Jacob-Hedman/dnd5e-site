// A character portrait from a link (GET /api/portrait?url=…). The sheet page scales the image down
// and stores it in the sheet, as it does an uploaded one, so viewing a sheet never loads anything
// from another site (the site's Content-Security-Policy allows images from itself only). The API
// sits behind the site's password middleware.

export const MAX_IMAGE = 8_000_000;
const TYPES = /^image\/(jpeg|png|webp|gif|avif)$/;

const MAX_REDIRECTS = 5;

/** The link as a URL the fetcher may open, or { error, status }. */
function checkLink(link) {
  let url;
  try {
    url = new URL(String(link ?? '').trim());
  } catch {
    return { error: 'That is not a link.', status: 400 };
  }
  if (url.protocol !== 'https:') return { error: 'Use an https:// link.', status: 400 };
  // A website's name, not an address on a network or a login in the link.
  if (url.username || url.password || !url.hostname.includes('.') || /^\[|^\d+(\.\d+){3}$|\.(local|internal|localhost)$/i.test(url.hostname))
    return { error: 'Use a link to an image on a website.', status: 400 };
  return { url };
}

/** The image at a link: { body, type } or { error, status }. A web page (an imgur page, say) gives
 *  the image it names for link previews (og:image), one step only. */
export async function portraitFrom(link, fetchImpl = fetch, fromPage = false) {
  let checked = checkLink(link);
  if (!checked.url) return checked;
  let url = checked.url;
  let res;
  // Redirects are followed one at a time, so each new address gets the same checks as the link.
  for (let hop = 0; ; hop++) {
    try {
      res = await fetchImpl(url.href, {
        headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif', 'User-Agent': 'Mozilla/5.0 (compatible; D&D 3.5 Codex portrait)' },
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return { error: 'The link could not be reached.', status: 502 };
    }
    const to = res.status >= 300 && res.status < 400 ? res.headers.get('Location') : null;
    if (!to) break;
    if (hop >= MAX_REDIRECTS) return { error: 'The link redirects too many times.', status: 502 };
    checked = checkLink(new URL(to, url).href);
    if (!checked.url) return checked;
    url = checked.url;
  }
  if (!res.ok) return { error: `The link answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`, status: 502 };
  const type = String(res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'text/html' && !fromPage) {
    const image = previewImage(await readText(res, 1_000_000), url.href);
    if (image) return portraitFrom(image, fetchImpl, true);
    return { error: 'That link is a web page without an image. Copy the image’s own address (right-click the image, Copy image address).', status: 415 };
  }
  if (!TYPES.test(type)) return { error: 'That link is not a JPEG, PNG, WebP, GIF or AVIF image.', status: 415 };
  if (Number(res.headers.get('Content-Length') ?? 0) > MAX_IMAGE) return { error: 'The image is larger than 8 MB.', status: 413 };
  // At most MAX_IMAGE bytes, whatever the length header said.
  const chunks = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_IMAGE) {
      await reader.cancel();
      return { error: 'The image is larger than 8 MB.', status: 413 };
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) (body.set(c, at), (at += c.byteLength));
  return { body, type };
}

/** The start of a page: up to max bytes of text. */
async function readText(res, max) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    if (text.length >= max) {
      await reader.cancel();
      break;
    }
  }
  return text;
}

/** The image a page names for link previews: <meta property="og:image" content="…"> (or twitter:image). */
export function previewImage(html, base) {
  for (const m of String(html).matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = tag.match(/\b(?:property|name)\s*=\s*["']?(og:image(?::secure_url|:url)?|twitter:image(?::src)?)["'\s>]/i);
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!key || !content) continue;
    try {
      const u = new URL((content[1] ?? content[2]).replace(/&amp;/g, '&'), base);
      if (u.protocol === 'https:') return u.href;
    } catch {}
  }
  return '';
}
