// Finds the task pm holds for a link to an issue at its source (GitHub, Linear, ClickUp, Jira), so a note that links to one can
// show it as a chip. Only tasks pm already syncs are found; a link to anything else is just a link.
import { outcomeOf } from './outcome.js';

/** What a link names: its source, the task's id there and (for Jira, which has many sites) the host it must be on. Null for other links. */
export function referenceInLink(link) {
  let url;
  try {
    url = new URL(String(link || '').trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const path = url.pathname.split('/').filter(Boolean);
  const host = url.hostname.toLowerCase();
  if (host === 'github.com' && path.length >= 4 && ['issues', 'pull'].includes(path[2]) && /^\d+$/.test(path[3])) {
    return { source: 'github', externalId: `${path[0]}/${path[1]}#${path[3]}`, host };
  }
  if (host === 'linear.app' && path.length >= 3 && path[1] === 'issue' && /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(path[2])) {
    return { source: 'linear', externalId: path[2].toUpperCase(), host };
  }
  if (host === 'app.clickup.com' && path[0] === 't' && path.length >= 2 && path.length <= 3 && /^[a-z0-9]+$/i.test(path.at(-1))) {
    return { source: 'clickup', externalId: path.at(-1), host };
  }
  if (path[0] === 'browse' && path.length === 2 && /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(path[1])) {
    return { source: 'jira', externalId: path[1].toUpperCase(), host, mustMatchHost: true };
  }
  return null;
}

/** The task for a link to one at its source: `{ id, title, state, … }` for a chip, or null when pm does not hold it. */
export async function taskForLink(store, link) {
  const reference = referenceInLink(link);
  if (!reference) return null;
  // A Linear issue that was moved into pm keeps its identifier: the old link finds it there.
  const task = await store.getTaskByExternalId(reference.source, reference.externalId)
    ?? (reference.source === 'linear' ? await store.getTaskByExternalId('pm', reference.externalId) : null);
  if (!task) return null;
  // A Jira key is only unique on its site: the task has to be on the site the link names.
  if (reference.mustMatchHost) {
    try {
      if (new URL(task.url).hostname.toLowerCase() !== reference.host) return null;
    } catch {
      return null;
    }
  }
  return { id: task.id, title: task.title, state: task.state, outcome: outcomeOf(task.state, task.status), status: task.status, source: task.source, kind: task.kind, external_id: task.external_id, url: task.url };
}
