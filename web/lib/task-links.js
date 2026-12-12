/**
 * The id of the pm task a link points at (`https://pm.example.com/tasks/51`, or just `/tasks/51`), or null for any other link.
 * A link with an address only counts when it is on `origin`, the address pm itself is served from, so a link to another
 * site's `/tasks/51` is left alone.
 */
export function taskLinkId(href, origin) {
  const text = String(href || '').trim();
  const relative = /^\/tasks\/(\d+)\/?(?:[?#].*)?$/.exec(text);
  if (relative) return Number(relative[1]);
  if (!origin) return null;
  try {
    const url = new URL(text);
    if (url.origin !== new URL(origin).origin) return null;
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
