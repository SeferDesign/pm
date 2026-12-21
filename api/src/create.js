// Making a new task at its source: a GitHub issue, a ClickUp task or a Linear issue. The destination comes from what a
// pm project follows (its repository, its ClickUp lists, folders and spaces, its Linear teams and projects), so the
// client and project you pick decide where it goes. Assigning to yourself is the default, as starting a task is.
import { mapIssue as githubIssue } from './sources/github.js';
import { githubHeaders } from './github-headers.js';
import { clickupAuthorization, mapTask as clickupTask, resolveTarget } from './sources/clickup.js';
import { issueFields, linearQuery, mapIssue as linearIssue } from './sources/linear.js';
import { identify, credentialsFor, readWithCredentials } from './accounts.js';
import { createNativeTask } from './native.js';

const lifetimeMs = 5 * 60 * 1000;
const cache = new Map();

// Where a new task goes when you don't choose: Linear first, then ClickUp, then GitHub, and pm last: a project that follows a source keeps making its
// tasks there, and one that follows none (or was moved to pm, SDC-288) makes them in pm. Destinations are listed in this order too.
const sourceOrder = ['linear', 'clickup', 'github', 'pm'];
const byPriority = (left, right) => sourceOrder.indexOf(left.source) - sourceOrder.indexOf(right.source);

const github = (repo) => ({ source: 'github', kind: 'repo', id: repo, name: repo, label: `GitHub · ${repo}` });

/**
 * Where a project's new tasks can go: its GitHub repository, each ClickUp list (a followed folder or space is opened up
 * into its lists), each Linear team and project, with Linear first, then ClickUp, then GitHub (the first is the default). Returns { destinations, problems }; a ClickUp location that could not
 * be read is a problem, not a failure.
 */
export async function destinationsFor(project, credentials, { fetch = globalThis.fetch } = {}) {
  const key = `${project.id}:${JSON.stringify(project.github_repos)}:${JSON.stringify(project.clickup_targets)}:${JSON.stringify(project.linear_targets)}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const destinations = [];
  const problems = [];
  for (const repo of project.github_repos || []) destinations.push(github(repo));
  for (const target of project.clickup_targets || []) {
    if (target.kind === 'list') {
      destinations.push({ source: 'clickup', kind: 'list', id: String(target.id), name: target.name || String(target.id), label: `ClickUp · ${target.name || target.id}` });
      continue;
    }
    try {
      const found = await readWithCredentials(credentialsFor(project, 'clickup', credentials),
        (token) => resolveTarget(target, { token, fetch }), { what: `ClickUp ${target.name || target.id}` });
      for (const list of found.lists) {
        destinations.push({ source: 'clickup', kind: 'list', id: list.id, name: list.name, label: `ClickUp · ${found.name} › ${list.name}` });
      }
    } catch (error) {
      problems.push(error.message);
    }
  }
  for (const target of project.linear_targets || []) {
    destinations.push({ source: 'linear', kind: target.kind, id: String(target.id), name: target.name || String(target.id),
      label: `Linear · ${target.name || target.id}${target.kind === 'team' ? ' (team)' : ''}` });
  }
  // Every project can keep tasks in pm itself (native.js). It goes last, so a project that follows a source still defaults to it until pm is made the first choice.
  destinations.push({ source: 'pm', kind: 'project', id: String(project.id), name: project.name, label: `pm · ${project.name}` });
  // The same list can be reached twice (followed itself and inside a followed space).
  const seen = new Set();
  const unique = destinations.filter((item) => !seen.has(`${item.source}:${item.kind}:${item.id}`) && seen.add(`${item.source}:${item.kind}:${item.id}`)).sort(byPriority);
  const value = { destinations: unique, problems };
  if (!problems.length) cache.set(key, { value, expires: Date.now() + lifetimeMs });
  return value;
}

async function send(url, { headers, body, fetch, what }) {
  const response = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`${what}: ${data?.message || data?.err || `HTTP ${response.status}`}`), { status: response.status });
  return data;
}

async function createGithub(destination, { title, body, assignToMe, parent }, { token, credential, fetch }) {
  const headers = githubHeaders(token);
  const assignees = assignToMe ? [(await identify('github', credential, fetch)).login] : [];
  // A subtask is made in its parent's repository.
  const [parentRepo, parentNumber] = parent ? String(parent.external_id).split('#') : [];
  const repo = parentRepo || destination.id;
  const issue = await send(`https://api.github.com/repos/${repo}/issues`, { headers, fetch, what: `GitHub ${repo}`, body: { title, ...(body && { body }), ...(assignees.length && { assignees }) } });
  if (parent) {
    // The issue exists by now; if it cannot be joined to its parent, say so, and the next sync brings it in as a top-level issue.
    await send(`https://api.github.com/repos/${parentRepo}/issues/${parentNumber}/sub_issues`, { headers, fetch, what: `GitHub ${parent.external_id}`, body: { sub_issue_id: issue.id } })
      .catch((error) => { throw Object.assign(new Error(`${repo}#${issue.number} was created, but could not be made a subtask of ${parent.external_id}: ${error.message}`), { status: error.status }); });
  }
  return githubIssue(repo, issue);
}

async function createClickup(destination, { title, body, assignToMe, dueDate, parent }, { token, credential, fetch }) {
  const headers = { Authorization: clickupAuthorization(token) };
  const assignees = assignToMe ? [Number((await identify('clickup', credential, fetch)).id)] : [];
  // A subtask is made in its parent's list.
  if (parent) {
    const found = await fetch(`https://api.clickup.com/api/v2/task/${parent.external_id}`, { headers, signal: AbortSignal.timeout(20_000) });
    const data = await found.json().catch(() => null);
    if (!found.ok || !data?.list?.id) throw Object.assign(new Error(`ClickUp ${parent.external_id}: ${data?.err || `HTTP ${found.status}`}`), { status: found.status });
    destination = { ...destination, id: data.list.id, name: data.list.name || destination.name };
  }
  const task = await send(`https://api.clickup.com/api/v2/list/${destination.id}/task`, {
    headers, fetch, what: `ClickUp ${destination.name}`, body: {
      name: title, ...(parent && { parent: parent.external_id }), ...(body && { markdown_description: body }), ...(assignees.length && { assignees }),
      // A day, not a moment: noon in your timezone (TZ), so it reads as the same day there.
      ...(dueDate && { due_date: new Date(`${dueDate}T12:00:00`).getTime(), due_date_time: false })
    }
  });
  return clickupTask({ ...task, list: task.list?.name ? task.list : { ...task.list, name: destination.name } });
}

async function createLinear(destination, { title, body, assignToMe, dueDate, parent }, { token, fetch }) {
  const what = `Linear ${destination.name}`;
  let teamId;
  let projectId = null;
  let parentId = null;
  let viewerId;
  if (parent) {
    // A subtask is made in its parent's team and project.
    const found = await linearQuery('query($id: String!) { viewer { id } issue(id: $id) { id team { id } project { id } } }', { id: parent.external_id }, { token, fetch, what });
    if (!found.issue) throw Object.assign(new Error(`Linear ${parent.external_id}: not found`), { status: 404 });
    ({ viewer: { id: viewerId } } = found);
    teamId = found.issue.team.id;
    projectId = found.issue.project?.id ?? null;
    parentId = found.issue.id;
  } else {
    const filter = destination.kind === 'team' ? 'team' : 'project';
    const found = await linearQuery(`query($key: String!) {
        viewer { id }
        ${filter === 'team'
    ? 'teams(filter: { key: { eq: $key } }) { nodes { id } }'
    : 'projects(filter: { slugId: { eq: $key } }) { nodes { id teams(first: 1) { nodes { id } } } }'}
      }`, { key: destination.id }, { token, fetch, what });
    const place = (filter === 'team' ? found.teams : found.projects).nodes[0];
    if (!place) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
    teamId = filter === 'team' ? place.id : place.teams.nodes[0]?.id;
    if (!teamId) throw Object.assign(new Error(`${what}: this Linear project has no team to make an issue in`), { status: 409 });
    if (filter === 'project') projectId = place.id;
    viewerId = found.viewer.id;
  }
  const input = { teamId, title, ...(body && { description: body }), ...(projectId && { projectId }), ...(parentId && { parentId }), ...(assignToMe && { assigneeId: viewerId }), ...(dueDate && { dueDate }) };
  const result = await linearQuery(`mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${issueFields} } } }`, { input }, { token, fetch, what }).catch((error) => {
    // Accounts connected before pm could write only granted "read".
    if (error.status === 403) throw Object.assign(new Error(`${what}: this Linear account only allows reading. Connect it again under Accounts to allow changes`), { status: 403 });
    throw error;
  });
  if (!result.issueCreate?.success || !result.issueCreate.issue) throw new Error(`${what}: Linear did not make the issue`);
  return linearIssue(result.issueCreate.issue);
}

/**
 * Who "assign to me" means for each source the destinations use: the login of the account that would make the task (the
 * project's pinned account, else the first connected one that has a token). { linear: 'rob', github: 'rob' }; a source whose
 * account can't be identified is left out.
 */
export async function assigneesFor(project, destinations, credentials, { fetch = globalThis.fetch } = {}) {
  const names = {};
  // pm's own tasks need no account: they are assigned to the person signed in (the route knows them).
  for (const source of new Set(destinations.map((item) => item.source).filter((name) => name !== 'pm'))) {
    const credential = credentialsFor(project, source, credentials).find((item) => item.token);
    if (!credential) continue;
    try {
      names[source] = (await identify(source, credential, fetch)).login || undefined;
    } catch { /* the name is a nicety; the task is still made with whichever account works */ }
  }
  return names;
}

/**
 * A new task's title as it goes to its source: trimmed, and without one trailing period (dictation ends every sentence with one:
 * "This is a test." becomes "This is a test"). An ellipsis ("Wait for it...") is left alone.
 */
export function newTaskTitle(value) {
  return String(value ?? '').trim().replace(/(?<!\.)\.$/, '').trim();
}

/** A due date as a day (2026-12-31), or null; an error message when it is not a real day. */
export function dueDateInput(value) {
  if (value === undefined || value === null || value === '') return { day: null };
  const day = String(value).trim();
  const real = /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
  return real ? { day } : { error: 'The due date must be a day like 2026-12-31' };
}

/** An estimate (pm's own) as whole minutes from 1 to 1,440 (a day), or null to have none; an error message otherwise. Not given is `{ minutes: undefined }`. */
export function estimateInput(value) {
  if (value === undefined) return { minutes: undefined };
  if (value === null || value === '') return { minutes: null };
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return { error: 'estimate_minutes must be a whole number of minutes from 1 to 1440, or null to clear it' };
  return { minutes };
}

const creators = { github: createGithub, clickup: createClickup, linear: createLinear };

/** The scope a sync files a task made in this destination under (a GitHub repository, or a project's list for the others), so it is not retired as stale. */
export const scopeFor = (project, destination) => (destination.source === 'github' ? `github:${destination.id}` : `${destination.source}:project:${project.id}`);


/** Makes the task at its source with the first account that can, and returns it as pm stores tasks. */
export async function createTask(project, destination, input, credentials, { fetch = globalThis.fetch, store = null, actor = null } = {}) {
  if (destination.source === 'pm') return createNativeTask(store, project, input, { actor });
  const create = creators[destination.source];
  return readWithCredentials(credentialsFor(project, destination.source, credentials),
    (token, credential) => create(destination, input, { token, credential, fetch }), { what: destination.label });
}

/**
 * Makes a task under another one, at the same source: a GitHub sub-issue (in the parent's repository), a ClickUp subtask (in
 * the parent's list) or a Linear sub-issue (in the parent's team and project). Jira is not made here at all. Returns it as pm stores tasks.
 */
export async function createSubtask(project, parent, input, credentials, { fetch = globalThis.fetch, store = null, actor = null } = {}) {
  if (parent.source === 'pm') return createNativeTask(store, project, { ...input, parent }, { actor });
  const create = creators[parent.source];
  const destination = { source: parent.source, kind: 'subtask', id: parent.external_id, name: parent.external_id, label: `${parent.source} · ${parent.external_id}` };
  return readWithCredentials(credentialsFor(project, parent.source, credentials),
    (token, credential) => create(destination, { ...input, parent }, { token, credential, fetch }), { what: parent.external_id });
}

/** Test hook: forget the destinations kept for five minutes. */
export function clearDestinationCache() {
  cache.clear();
}
