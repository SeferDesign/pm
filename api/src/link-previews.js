// What a link on a task looks like (SDC-287): the page's own Open Graph card (title, description, picture, site name) read from the page
// when a task's page opens, and the card's picture passed on from here. Nothing is kept in the database or in S3: previews and pictures
// live in this process's memory for a few hours and are read again after that (or after a restart).
//
// pm fetches a web address somebody else wrote, so it is careful: only http(s) on the ports 80 and 443, never an address that resolves
// to this machine or a private network (checked again at every redirect), a short time, a small body, and a picture only if its
// bytes are a picture (no SVG, which can carry script).
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { sniffImage } from './images.js';

export const previewLimits = { page: 512 * 1024, picture: 3 * 1024 * 1024, previews: 500, pictures: 60, pictureBytes: 24 * 1024 * 1024, redirects: 4, timeoutMs: 8000, ttlMs: 6 * 3_600_000, failedTtlMs: 10 * 60_000 };

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
]) blocked.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) blocked.addSubnet(address, prefix, 'ipv6');

/** Whether an IP address is this machine's or a private network's (so pm must not fetch it). */
export const privateAddress = (address) => {
  const kind = net.isIP(address);
  return !kind || blocked.check(address, kind === 6 ? 'ipv6' : 'ipv4');
};

const fail = (status, message) => Object.assign(new Error(message), { status });
const deny = (status, message) => { throw fail(status, message); };

/** The web address as a URL pm may fetch (http or https, no sign-in in it, port 80 or 443), or null. */
export function webUrl(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !['', '80', '443'].includes(url.port)) return null;
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return null;
  url.hash = '';
  return url;
}

/** Throws unless the host resolves only to public addresses. `lookup` is `dns.lookup`'s shape, so tests can answer without a network. */
async function requirePublic(url, lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => deny(502, 'That address could not be found'));
  if (!addresses.length || addresses.some(({ address }) => privateAddress(address))) throw fail(400, 'pm only looks at public web addresses');
}

const decoders = { gzip: zlib.createGunzip, br: zlib.createBrotliDecompress, deflate: zlib.createInflate };

/**
 * `fetch`, as far as previews use it, connecting only to an address that was checked: the global one resolves the name again, so a
 * name that answers differently the second time (DNS rebinding) would reach a private address.
 */
export const guardedFetch = (lookup = dns.lookup) => (address, { headers, signal } = {}) => new Promise((resolve, reject) => {
  const url = new URL(address);
  const checked = (host, options, callback) => lookup(host, { all: true }).then((found) => {
    if (!found.length || found.some((item) => privateAddress(item.address))) throw fail(400, 'pm only looks at public web addresses');
    if (options.all) callback(null, found);
    else callback(null, found[0].address, found[0].family);
  }).catch(callback);
  const request = (url.protocol === 'https:' ? https : http).request(url, { headers: { ...headers, 'Accept-Encoding': 'gzip, br, deflate' }, signal, lookup: checked, agent: false }, (incoming) => {
    const decoder = decoders[incoming.headers['content-encoding']]?.();
    const body = decoder ? pipeline(incoming, decoder, () => {}) : incoming;
    const sent = new Headers(Object.entries(incoming.headersDistinct).flatMap(([name, values]) => values.map((value) => [name, value])));
    const status = incoming.statusCode >= 200 && incoming.statusCode < 600 ? incoming.statusCode : 502;
    const empty = [204, 205, 304].includes(status);
    if (empty) incoming.resume();
    resolve(new Response(empty ? null : Readable.toWeb(body), { status, headers: sent }));
  });
  request.on('error', reject);
  request.end();
});

async function readBody(response, limit) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const data = Buffer.from(await response.arrayBuffer());
    return { data: data.subarray(0, limit), truncated: data.length > limit };
  }
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size > limit) {
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return { data: Buffer.concat(chunks).subarray(0, limit), truncated };
}

/** The response for a public address, following redirects by hand so each hop is checked. */
async function getPublic(start, { fetch, lookup, accept }) {
  let url = start;
  for (let hop = 0; hop <= previewLimits.redirects; hop += 1) {
    await requirePublic(url, lookup);
    const response = await fetch(url.href, {
      redirect: 'manual',
      headers: { Accept: accept, 'User-Agent': 'Mozilla/5.0 (compatible; pm link preview)', 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(previewLimits.timeoutMs)
    });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!location) return { response, url };
    await response.body?.cancel?.().catch(() => {});
    url = webUrl(new URL(location, url).href) || deny(400, 'That link redirects somewhere pm will not open');
  }
  throw fail(502, 'That link redirects too many times');
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (text) => String(text).replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (match, dec, hex, name) => {
  const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
  if (code !== null) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
  return entities[name.toLowerCase()] ?? match;
});
const tidy = (text, length) => decode(text).replace(/\s+/g, ' ').trim().slice(0, length) || null;

const attributes = (tag) => {
  const found = {};
  for (const match of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) found[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  return found;
};

/** The card a page's head describes: { title, description, image, site }, from Open Graph, then Twitter's tags, then the plain ones. */
export function cardIn(html, base) {
  const head = String(html).slice(0, previewLimits.page);
  const meta = new Map();
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const found = attributes(tag);
    const key = (found.property || found.name || '').toLowerCase();
    if (key && found.content !== undefined && !meta.has(key)) meta.set(key, found.content);
  }
  const first = (...keys) => keys.map((key) => meta.get(key)).find((value) => value && value.trim());
  const pageTitle = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  let image = null;
  const picture = first('og:image', 'og:image:secure_url', 'og:image:url', 'twitter:image', 'twitter:image:src');
  if (picture) image = webUrl(new URL(decode(picture).trim(), base).href)?.href ?? null;
  return {
    title: tidy(first('og:title', 'twitter:title') ?? pageTitle ?? '', 200),
    description: tidy(first('og:description', 'twitter:description', 'description') ?? '', 300),
    image,
    site: tidy(first('og:site_name') ?? '', 80)
  };
}

const charsetOf = (type) => /charset=["']?([\w-]+)/i.exec(type || '')?.[1];
const decodeText = (data, type) => {
  try {
    return new TextDecoder(charsetOf(type) || 'utf-8').decode(data);
  } catch {
    return new TextDecoder('utf-8').decode(data);
  }
};

/** A cache that forgets the oldest entries past `size` and anything older than its time to live. */
function memory({ size, bytes = Infinity, weight = () => 0 }) {
  const entries = new Map();
  let held = 0;
  const drop = (key) => { held -= entries.get(key)?.weight ?? 0; entries.delete(key); };
  return {
    get(key, now) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.until <= now) { drop(key); return undefined; }
      return entry.value;
    },
    set(key, value, until) {
      drop(key);
      const entryWeight = weight(value);
      entries.set(key, { value, until, weight: entryWeight });
      held += entryWeight;
      while (entries.size > size || held > bytes) drop(entries.keys().next().value);
    },
    get size() { return entries.size; }
  };
}

/**
 * Reads link previews and their pictures from the web, remembering them in memory. `fetch` and `lookup` are the web's and DNS's
 * (tests give their own); `now` is the clock in milliseconds.
 */
export function createLinkPreviews({ lookup = dns.lookup, fetch = guardedFetch(lookup), now = Date.now } = {}) {
  const previews = memory({ size: previewLimits.previews });
  const pictures = memory({ size: previewLimits.pictures, bytes: previewLimits.pictureBytes, weight: (value) => value.data?.length ?? 0 });
  const reading = new Map();

  async function readPreview(url) {
    try {
      const { response, url: finalUrl } = await getPublic(url, { fetch, lookup, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' });
      const type = response.headers.get('content-type') || '';
      const card = { url: url.href, title: null, description: null, image: null, site: null };
      if (response.ok && /^image\//i.test(type)) {
        await response.body?.cancel?.().catch(() => {});
        return { ...card, image: finalUrl.href };
      }
      if (!response.ok || !/html|xml/i.test(type)) {
        await response.body?.cancel?.().catch(() => {});
        return card;
      }
      const { data } = await readBody(response, previewLimits.page);
      return { ...card, ...cardIn(decodeText(data, type), finalUrl.href) };
    } catch (error) {
      // A page that is down or will not say is no reason to fail: the card shows the address, and pm tries again in a few minutes.
      if (error.status === 400) throw error;
      return { url: url.href, title: null, description: null, image: null, site: null, unavailable: true };
    }
  }

  return {
    /** { url, title, description, image, site } for a web address (all but `url` can be null). Throws a 400 for one pm will not open. */
    async preview(address) {
      const url = webUrl(address) || deny(400, 'Only public web addresses (http or https) can be previewed');
      const key = url.href;
      const cached = previews.get(key, now());
      if (cached) return cached;
      if (!reading.has(key)) {
        reading.set(key, readPreview(url).then((card) => {
          previews.set(key, card, now() + (card.unavailable ? previewLimits.failedTtlMs : previewLimits.ttlMs));
          return card;
        }).finally(() => reading.delete(key)));
      }
      return reading.get(key);
    },

    /** { type, data } for a card's picture, read once and remembered. Throws with a status when it is not a picture pm will pass on. */
    async picture(address) {
      const url = webUrl(address) || deny(400, 'Only public web addresses (http or https) can be shown');
      const cached = pictures.get(url.href, now());
      if (cached) return cached;
      const { response } = await getPublic(url, { fetch, lookup, accept: 'image/png,image/jpeg,image/webp,image/gif,image/*;q=0.5' });
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        throw fail(404, 'That picture could not be read');
      }
      if (Number(response.headers.get('content-length')) > previewLimits.picture) {
        await response.body?.cancel?.().catch(() => {});
        throw fail(413, 'That picture is too large to show here');
      }
      const { data, truncated } = await readBody(response, previewLimits.picture);
      if (truncated) throw fail(413, 'That picture is too large to show here');
      const kind = sniffImage(data) || deny(415, 'That is not a picture pm can show');
      const picture = { type: kind.type, data };
      pictures.set(url.href, picture, now() + previewLimits.ttlMs);
      return picture;
    }
  };
}
