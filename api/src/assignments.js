// Who put a task on your list. A sync notices that a task is new to your list in a project that reads only what is assigned to you;
// this asks the task's source who assigned it, so an assignment by someone else is noted and one you made yourself is not.
//
//   GitHub  the issue's events (an `assigned` event names its actor)
//   Linear  the issue's history (who changed the assignee), else the issue's creator
//   Jira    the issue's changelog (who changed the assignee), else its reporter
//   ClickUp has no history to read; it only says who in a webhook (`taskAssigneeUpdated`), which is kept for a few minutes
//
// A source that cannot say leaves `by` null: the task is still flagged, with no name.
import { linearQuery } from './sources/linear.js';
import { jiraRequest } from './sources/jira.js';
import { credentialsFor, identify, readWithCredentials } from './accounts.js';

const hints = new Map();
const hintMs = 15 * 60_000;
const hintCap = 500;

/** What a ClickUp webhook said about an assignment: remembered for the sync it starts, which asks `hintFor`. */
export function rememberAssignment(source, id, { by, to = null, at = Date.now() }) {
  if (!by || !id) return;
  hints.set(`${source}:${id}`, { by: String(by), to: to == null ? null : String(to), at });
  while (hints.size > hintCap) hints.delete(hints.keys().next().value);
}

export function hintFor(source, id, now = Date.now()) {
  const hint = hints.get(`${source}:${id}`);
  if (!hint) return null;
  if (now - hint.at > hintMs) { hints.delete(`${source}:${id}`); return null; }
  return hint;
}

/** What a ClickUp `taskAssigneeUpdated` webhook says: who added each assignee, remembered by task and assignee. */
export function rememberClickupAssignment(body, now = Date.now()) {
  if (body?.event !== 'taskAssigneeUpdated') return 0;
  let count = 0;
  for (const item of body.history_items || []) {
    if (!/assignee/i.test(String(item.field || ''))) continue;
    const by = item.user?.username || item.user?.email;
    const to = item.after?.id ?? item.after?.username;
    if (!by || to == null) continue;
    rememberAssignment('clickup', `${body.task_id}:${to}`, { by, to, at: now });
    count += 1;
  }
  return count;
}

const sameAs = (value, me) => value != null && me.some((mine) => mine != null && String(mine).toLowerCase() === String(value).toLowerCase());

async function githubAssigner(task, { token, me, fetch }) {
  const [repo, number] = String(task.external_id).split('#');
  let found = null;
  // Oldest first, so the last assignment of you is the one that counts; a long history is read a page at a time.
  for (let page = 1; page <= 5; page += 1) {
    const response = await fetch(`https://api.github.com/repos/${repo}/issues/${number}/events?per_page=100&page=${page}`, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm' }, signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) throw Object.assign(new Error(`GitHub ${repo}#${number}: HTTP ${response.status}`), { status: response.status });
    const events = await response.json();
    for (const event of events) if (event.event === 'assigned' && sameAs(event.assignee?.login, me)) found = { by: event.actor?.login || null, at: event.created_at, self: sameAs(event.actor?.login, me) };
    if (events.length < 100) break;
  }
  return found;
}

async function linearAssigner(task, { token, me, fetch }) {
  const data = await linearQuery(`query($id: String!) { issue(id: $id) {
    creator { id name displayName } createdAt
    history(first: 50) { nodes { createdAt actor { id name displayName } toAssignee { id } } }
  } }`, { id: task.external_id }, { token, fetch, what: `Linear ${task.external_id}` });
  const issue = data.issue;
  if (!issue) return null;
  const name = (user) => user?.displayName || user?.name || null;
  const entry = [...(issue.history?.nodes || [])].filter((node) => node.toAssignee && sameAs(node.toAssignee.id, me)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (entry) return { by: name(entry.actor), at: entry.createdAt, self: sameAs(entry.actor?.id, me) };
  // Made already assigned to you: nothing in the history, so whoever made it.
  return issue.creator ? { by: name(issue.creator), at: issue.createdAt, self: sameAs(issue.creator.id, me) } : null;
}

async function jiraAssigner(task, { token, me, fetch }) {
  const issue = await jiraRequest(token, `/issue/${encodeURIComponent(task.external_id)}?fields=reporter,created&expand=changelog`, { fetch, what: `Jira ${task.external_id}` });
  const entries = (issue.changelog?.histories || [])
    .filter((history) => (history.items || []).some((item) => item.field === 'assignee' && sameAs(item.to, me)))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)));
  const name = (user) => user?.displayName || user?.emailAddress || null;
  if (entries[0]) return { by: name(entries[0].author), at: entries[0].created, self: sameAs(entries[0].author?.accountId, me) };
  const reporter = issue.fields?.reporter;
  return reporter ? { by: name(reporter), at: issue.fields?.created, self: sameAs(reporter.accountId, me) } : null;
}

function clickupAssigner(task, { me }) {
  for (const mine of me) {
    const hint = hintFor('clickup', `${task.external_id}:${mine}`);
    if (hint) return { by: hint.by, at: new Date(hint.at).toISOString(), self: sameAs(hint.by, me) };
  }
  return null;
}

const lookups = { github: githubAssigner, linear: linearAssigner, jira: jiraAssigner };

/**
 * Who assigned `task` to you, and when: `{ by, at, self }` (`by` null when the source does not say, `self` when it was you), or null.
 * Never throws: a source that cannot be asked leaves the answer unknown.
 */
export async function findAssigner(task, project, credentials, { fetch }) {
  try {
    const candidates = credentialsFor(project, task.source, credentials);
    if (task.source === 'clickup') {
      const me = [];
      for (const candidate of candidates) {
        const user = await identify('clickup', candidate, fetch).catch(() => null);
        if (user) me.push(user.id, user.login);
      }
      return clickupAssigner(task, { me });
    }
    const lookup = lookups[task.source];
    if (!lookup) return null;
    return await readWithCredentials(candidates, async (token, credential) => {
      const user = await identify(task.source, credential, fetch);
      // A Jira token is a credential, not a string; the lookups take what the source's own code takes.
      return lookup(task, { token, me: [user.login, user.id], fetch });
    }, { what: `${task.source} ${task.external_id}` });
  } catch {
    return null;
  }
}

/** Is this a task that has just come to you in a project that reads only what is assigned to you? (Not a pull request that is yours.) */
export const arrivedOnYourList = ({ task, change, project }) => Boolean((change?.created || change?.previous?.vanished) && project?.assigned_only && task.state !== 'done');
