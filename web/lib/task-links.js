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

/**
 * Whether a link looks like one to an issue at its source (GitHub, Linear, ClickUp, Jira): worth asking the API whether pm holds
 * that task. The API makes the real decision (api/src/task-links.js); this only spares it links that can't be one.
 */
export function looksLikeSourceLink(href) {
  try {
    const url = new URL(String(href || '').trim());
    if (!/^https?:$/.test(url.protocol)) return false;
    const path = url.pathname.split('/').filter(Boolean);
    const host = url.hostname.toLowerCase();
    return (host === 'github.com' && path.length >= 4 && ['issues', 'pull'].includes(path[2]) && /^\d+$/.test(path[3]))
      || (host === 'linear.app' && path.length >= 3 && path[1] === 'issue')
      || (host === 'app.clickup.com' && path[0] === 't' && path.length >= 2)
      || (path[0] === 'browse' && path.length === 2 && /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(path[1]));
  } catch {
    return false;
  }
}
