/**
 * What a link to one of pm's own pages points at: `{ kind: 'task', ref: 51 }` for `https://pm.example.com/tasks/51`,
 * `{ kind: 'client', ref: 'acme' }` for `/clients/acme`, `{ kind: 'project', ref: 7 }` for `/projects/7` (the address or just the
 * path), or null for any other link. A link with an address only counts when it is on one of `origins`, the addresses pm is served
 * from (an address, or a list of them), so a link to another site's `/tasks/51` is left alone.
 */
export function pmLink(href, origins) {
  const text = String(href || '').trim();
  const read = (path) => {
    const found = /^\/(?:(tasks|projects)\/(\d+)|(clients)\/([^/?#]+))\/?$/.exec(path);
    if (!found) return null;
    if (found[3]) return found[4] === 'new' ? null : { kind: 'client', ref: decodeURIComponent(found[4]) };
    return { kind: found[1] === 'tasks' ? 'task' : 'project', ref: Number(found[2]) };
  };
  const relative = /^(\/[^?#]*)(?:[?#].*)?$/.exec(text);
  try {
    if (relative) return read(relative[1]);
    const url = new URL(text);
    const known = [origins].flat().filter(Boolean).map((origin) => new URL(origin).origin);
    return known.includes(url.origin) ? read(url.pathname) : null;
  } catch {
    return null;
  }
}

/** The id of the pm task a link points at, or null for any other link (see `pmLink`). */
export function taskLinkId(href, origins) {
  const link = pmLink(href, origins);
  return link?.kind === 'task' ? link.ref : null;
}

// An address as it reads, without its scheme, a trailing slash or capitals: what two spellings of the same address share.
const spelled = (address) => String(address || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();

/** Whether a link's text is just its address (a pasted link, however a phone wrote it down), as opposed to words the writer chose for it. */
export function isBareLink(text, href) {
  const shown = String(text || '').trim();
  return shown === '' || spelled(shown) === spelled(href);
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
