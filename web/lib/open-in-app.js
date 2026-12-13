// `/open/project/acme/site?to=/projects/1`: an address on the web that sends a phone or Mac to the app (`seferpm://project/acme/site`), and
// to the web page `to` when the app is not there. It exists because many apps (Google Calendar among them) make only https links clickable.

const segment = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,99}$/;

/** The app's own link for the path after /open (`['project', 'acme', 'site']`), or null when it is not made of plain words and ids. */
export function appLinkFor(parts) {
  const list = (Array.isArray(parts) ? parts : []).map((part) => { try { return decodeURIComponent(part); } catch { return ''; } });
  if (!list.length || list.length > 4 || !list.every((part) => segment.test(part))) return null;
  return `seferpm://${list.map(encodeURIComponent).join('/')}`;
}

/** The web page to fall back to: a path on this site (never another address), or null. */
export function fallbackFor(to) {
  const value = Array.isArray(to) ? to[0] : to;
  if (typeof value !== 'string' || value.length > 300) return null;
  return value.startsWith('/') && !value.startsWith('//') && !/[\\\s\p{Cc}]/u.test(value) ? value : null;
}

/** The https address that opens the app on a path, falling back to a web page: `${base}/open/project/acme/site?to=%2Fprojects%2F1`. */
export function openLink(base, parts, to) {
  return `${String(base).replace(/\/+$/, '')}/open/${parts.map(encodeURIComponent).join('/')}${to ? `?to=${encodeURIComponent(to)}` : ''}`;
}
