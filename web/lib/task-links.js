/**
 * The id of the pm task a link points at (`https://pm.example.com/tasks/51`, or just `/tasks/51`), or null for any other link.
 * A link with an address only counts when it is on one of `origins`, the addresses pm is served from (an address, or a list of
 * them), so a link to another site's `/tasks/51` is left alone.
 */
export function taskLinkId(href, origins) {
  const text = String(href || '').trim();
  const relative = /^\/tasks\/(\d+)\/?(?:[?#].*)?$/.exec(text);
  if (relative) return Number(relative[1]);
  try {
    const url = new URL(text);
    const known = [origins].flat().filter(Boolean).map((origin) => new URL(origin).origin);
    if (!known.includes(url.origin)) return null;
    const found = /^\/tasks\/(\d+)\/?$/.exec(url.pathname);
    return found ? Number(found[1]) : null;
  } catch {
    return null;
  }
}

/** Whether a link's text is just its address (a pasted link), as opposed to words the writer chose for it. */
export function isBareLink(text, href) {
  const shown = String(text || '').trim();
  return shown === '' || shown === String(href || '').trim();
}
