// Changing a task at its source, for pm's start / done / reopen / drop. Notes tasks are rewritten in their file
// elsewhere (sources/markdown.js); this file handles GitHub, ClickUp and Linear. Starting a task also assigns it to the
// account making the change, so "start" means "I'm on it". Each change uses the account that reads the project, with
// the same fallback to other accounts as a sync.
import { clickupAuthorization } from './sources/clickup.js';
import { githubHeaders } from './github-headers.js';
import { linearQuery } from './sources/linear.js';
import { identify } from './accounts.js';
import { jiraRequest } from './sources/jira.js';
import { holdKinds, statusFits } from './holds.js';
import { nativeChange, nativeDelete, nativeNothing } from './native.js';

export const taskStatuses = ['open', 'in_progress', 'done', 'dropped', ...holdKinds];
const holdWords = { in_review: 'in review', waiting: 'waiting' };
/** What a writer answers for a hold the source has no fitting status for: nothing changes there, and pm marks the task itself. */
const pmOnly = (task, status, why) => ({ pmOnly: true, status: task.status, message: `Marked ${task.external_id} ${holdWords[status]} in pm only (${why})` });
/** pm's own state for a status, so the row updates straight away; the next sync brings the source's own wording. */
export const stateForStatus = { open: 'open', in_progress: 'active', done: 'done', dropped: 'done' };

/** Whether a source turned a change away for asking too much, too fast (HTTP 429, GitHub's 403 for its secondary limit, or the words of ClickUp's and Linear's own): worth asking again after a wait. */
export const isRateLimited = (error) => error?.status === 429 || /rate.?limit|too many requests|abuse detection|secondary limit/i.test(String(error?.message || ''));

async function send(url, { method = 'GET', headers, body, fetch, what }) {
  const response = await fetch(url, {
    method,
    headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`${what}: ${data?.message || data?.err || `HTTP ${response.status}`}`), { status: response.status });
  return data;
}

// --------------------------------------------------------------------------------------------------------- GitHub

/** GitHub has no "in progress": starting an issue assigns it to you. Done and drop close it (completed / not planned). */
async function githubChange(task, status, { token, credential, fetch }) {
  if (task.kind === 'pr') throw Object.assign(new Error('Merge or close pull requests on GitHub'), { status: 409, final: true });
  const [repo, number] = String(task.external_id).split('#');
  const headers = githubHeaders(token);
  const url = `https://api.github.com/repos/${repo}/issues/${number}`;
  const what = `GitHub ${task.external_id}`;
  if (holdKinds.includes(status)) return pmOnly(task, status, 'GitHub issues have no statuses');
  if (status === 'in_progress') {
    const { login } = await identify('github', credential, fetch);
    await send(`${url}/assignees`, { method: 'POST', headers, body: { assignees: [login] }, fetch, what });
    if (task.state === 'done') await send(url, { method: 'PATCH', headers, body: { state: 'open' }, fetch, what });
    return { status: 'open', message: `Assigned ${task.external_id} to ${login}` };
  }
  const change = {
    open: { state: 'open' },
    done: { state: 'closed', state_reason: 'completed' },
    dropped: { state: 'closed', state_reason: 'not_planned' }
  }[status];
  await send(url, { method: 'PATCH', headers, body: change, fetch, what });
  // The status pm keeps says how it ended, since GitHub's state alone is just "closed" (see outcome.js).
  return { status: status === 'dropped' ? 'not_planned' : change.state, message: `${status === 'open' ? 'Reopened' : 'Closed'} ${task.external_id}` };
}

// -------------------------------------------------------------------------------------------------------- ClickUp

/**
 * The list's status for a pm status: ClickUp statuses are per list, so the first of the right type, in list order.
 * Done goes to the list's closed status (ClickUp's main one), and only to a done-type status like "Done" when the list
 * has no closed status.
 */
export function clickupStatusFor(statuses, status) {
  if (holdKinds.includes(status)) return statuses.find((item) => !['open', 'closed', 'done'].includes(item.type) && statusFits(item.status, status))?.status || null;
  const ordered = [...statuses].sort((left, right) => Number(left.orderindex) - Number(right.orderindex));
  const ofType = (type) => ordered.find((item) => item.type === type);
  const choice = {
    open: ofType('open'),
    in_progress: ofType('custom'),
    done: ofType('closed') || ofType('done'),
    dropped: ofType('closed') || ofType('done')
  }[status];
  return choice?.status || null;
}

async function clickupChange(task, status, { token, credential, fetch }) {
  const api = 'https://api.clickup.com/api/v2';
  const headers = { Authorization: clickupAuthorization(token) };
  const what = `ClickUp ${task.external_id}`;
  const current = await send(`${api}/task/${task.external_id}`, { headers, fetch, what });
  const list = await send(`${api}/list/${current.list.id}`, { headers, fetch, what });
  const target = clickupStatusFor(list.statuses || [], status);
  if (!target && holdKinds.includes(status)) return pmOnly({ ...task, status: current.status?.status ?? task.status }, status, `${list.name} has no ${holdWords[status]} status`);
  if (!target) throw Object.assign(new Error(`${list.name} has no ${status === 'in_progress' ? 'in-progress' : status} status in ClickUp`), { status: 409, final: true });
  const body = { status: target };
  if (status === 'in_progress') body.assignees = { add: [Number((await identify('clickup', credential, fetch)).id)] };
  await send(`${api}/task/${task.external_id}`, { method: 'PUT', headers, body, fetch, what });
  return { status: target, message: `Moved ${current.name} to "${target}"${status === 'in_progress' ? ' and assigned it to you' : ''}` };
}

// --------------------------------------------------------------------------------------------------------- Linear

/** The team's workflow state for a pm status: the first (by position) of the matching type. */
export function linearStateFor(states, status) {
  if (holdKinds.includes(status)) return [...states].filter((state) => ['started', 'unstarted'].includes(state.type) && statusFits(state.name, status)).sort((left, right) => left.position - right.position)[0] || null;
  const type = { open: 'unstarted', in_progress: 'started', done: 'completed', dropped: 'canceled' }[status];
  return [...states].filter((state) => state.type === type).sort((left, right) => left.position - right.position)[0] || null;
}

async function linearChange(task, status, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery(`query($id: String!) {
      viewer { id }
      issue(id: $id) { id team { name states { nodes { id name type position } } } }
    }`, { id: task.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  const state = linearStateFor(found.issue.team.states.nodes, status);
  if (!state && holdKinds.includes(status)) return pmOnly(task, status, `${found.issue.team.name} has no ${holdWords[status]} state`);
  if (!state) throw Object.assign(new Error(`${found.issue.team.name} has no ${status} state in Linear`), { status: 409, final: true });
  const input = { stateId: state.id, ...(status === 'in_progress' && { assigneeId: found.viewer.id }) };
  const result = await linearQuery(`mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`,
    { id: found.issue.id, input }, { token, fetch, what }).catch((error) => {
    // Accounts connected before pm could write only granted "read".
    if (error.status === 403) throw Object.assign(new Error(`${what}: this Linear account only allows reading. Connect it again under Accounts to allow changes`), { status: 403 });
    throw error;
  });
  if (!result.issueUpdate?.success) throw new Error(`${what}: Linear did not accept the change`);
  return { status: state.name, message: `Moved ${task.external_id} to ${state.name}${status === 'in_progress' ? ' and assigned it to you' : ''}` };
}

// ---------------------------------------------------------------------------------------------------------- Jira

/**
 * The transition that takes an issue to a pm status: Jira workflows are per project, so it goes by the status category of
 * where each transition leads (new, in progress, done), the first of the right kind. Dropping prefers a transition that is
 * named like a rejection ("Won't do", "Cancelled").
 */
export function jiraTransitionFor(transitions, status) {
  if (holdKinds.includes(status)) return transitions.find((item) => item.to?.statusCategory?.key !== 'done' && statusFits(item.to?.name || item.name, status)) || null;
  const category = { open: 'new', in_progress: 'indeterminate', done: 'done', dropped: 'done' }[status];
  const matching = transitions.filter((item) => item.to?.statusCategory?.key === category);
  if (status === 'dropped') return matching.find((item) => /won'?t|cancel|reject|declin|invalid|duplicate/i.test(item.to?.name || item.name)) || matching[0] || null;
  if (status === 'done') return matching.find((item) => !/won'?t|cancel|reject|declin|invalid|duplicate/i.test(item.to?.name || item.name)) || matching[0] || null;
  return matching[0] || null;
}

async function jiraChange(task, status, { token, credential, fetch }) {
  const what = `Jira ${task.external_id}`;
  const path = `/issue/${encodeURIComponent(task.external_id)}`;
  const { transitions = [] } = await jiraRequest(token, `${path}/transitions`, { fetch, what });
  const transition = jiraTransitionFor(transitions, status);
  if (!transition && holdKinds.includes(status)) return pmOnly(task, status, `its Jira workflow has no ${holdWords[status]} status to move it to from here`);
  if (!transition) throw Object.assign(new Error(`${what} cannot move to ${status === 'in_progress' ? 'in progress' : status} from where it is in its Jira workflow`), { status: 409, final: true });
  await jiraRequest(token, `${path}/transitions`, { method: 'POST', body: { transition: { id: transition.id } }, fetch, what });
  if (status === 'in_progress') {
    const user = await identify('jira', credential, fetch);
    await jiraRequest(token, `${path}/assignee`, { method: 'PUT', body: { accountId: user.id }, fetch, what });
  }
  return { status: transition.to?.name || transition.name, message: `Moved ${task.external_id} to ${transition.to?.name || transition.name}${status === 'in_progress' ? ' and assigned it to you' : ''}` };
}

export const writers = { github: githubChange, clickup: clickupChange, linear: linearChange, jira: jiraChange, pm: nativeChange };

// ----------------------------------------------------------------------------------------------------------- Deleting
//
// Deleting a task removes it at its source, for good. A source that was already without it counts as done. GitHub cannot delete an
// issue through its API, so there the task is closed as not planned instead (`deleters.github` is absent; the route does that).

async function clickupDelete(task, { token, fetch }) {
  const what = `ClickUp ${task.external_id}`;
  await send(`https://api.clickup.com/api/v2/task/${task.external_id}`, { method: 'DELETE', headers: { Authorization: clickupAuthorization(token) }, fetch, what })
    .catch((error) => { if (error.status !== 404) throw error; });
  return { message: `Deleted ${task.external_id} in ClickUp` };
}

async function linearDelete(task, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery('query($id: String!) { issue(id: $id) { id } }', { id: task.external_id }, { token, fetch, what })
    .catch((error) => { if (error.status === 404 || /not found|entity/i.test(error.message)) return { issue: null }; throw error; });
  if (found.issue) {
    const result = await linearQuery('mutation($id: String!) { issueDelete(id: $id) { success } }', { id: found.issue.id }, { token, fetch, what }).catch((error) => {
      if (error.status === 403) throw Object.assign(new Error(`${what}: this Linear account only allows reading. Connect it again under Accounts to allow changes`), { status: 403 });
      throw error;
    });
    if (!result.issueDelete?.success) throw new Error(`${what}: Linear did not delete it`);
  }
  return { message: `Deleted ${task.external_id} in Linear` };
}

async function jiraDelete(task, { token, fetch }) {
  const what = `Jira ${task.external_id}`;
  // Its sub-tasks go with it: Jira refuses to delete an issue that has them otherwise.
  await jiraRequest(token, `/issue/${encodeURIComponent(task.external_id)}?deleteSubtasks=true`, { method: 'DELETE', fetch, what })
    .catch((error) => { if (error.status !== 404) throw error; });
  return { message: `Deleted ${task.external_id} in Jira` };
}

export const deleters = { clickup: clickupDelete, linear: linearDelete, jira: jiraDelete, pm: nativeDelete };

// ------------------------------------------------------------------------------------------------------- Due dates

/** ClickUp: a day, not a moment: noon in your timezone (TZ), so it reads as the same day there. `null` clears it. */
async function clickupDue(task, day, { token, fetch }) {
  const what = `ClickUp ${task.external_id}`;
  const body = day ? { due_date: new Date(`${day}T12:00:00`).getTime(), due_date_time: false } : { due_date: null };
  await send(`https://api.clickup.com/api/v2/task/${task.external_id}`, { method: 'PUT', headers: { Authorization: clickupAuthorization(token) }, body, fetch, what });
}

async function linearDue(task, day, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery('query($id: String!) { issue(id: $id) { id } }', { id: task.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  const result = await linearQuery('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }',
    { id: found.issue.id, input: { dueDate: day } }, { token, fetch, what }).catch((error) => {
    // Accounts connected before pm could write only granted "read".
    if (error.status === 403) throw Object.assign(new Error(`${what}: this Linear account only allows reading. Connect it again under Accounts to allow changes`), { status: 403 });
    throw error;
  });
  if (!result.issueUpdate?.success) throw new Error(`${what}: Linear did not accept the change`);
}

async function jiraDue(task, day, { token, fetch }) {
  const what = `Jira ${task.external_id}`;
  await jiraRequest(token, `/issue/${encodeURIComponent(task.external_id)}`, { method: 'PUT', body: { fields: { duedate: day } }, fetch, what });
}

/**
 * Change a task's due date at its source: a day (2026-12-31), or null to clear it. GitHub issues have none of their own
 * (a milestone's date is the milestone's), so only these three can be changed.
 */
export const dueWriters = { clickup: clickupDue, linear: linearDue, jira: jiraDue, pm: nativeNothing };

// -------------------------------------------------------------------------------------------------------- Priorities

/** The levels pm offers, in order. Each source has its own words for them; `none` clears the priority. */
export const priorityLevels = ['urgent', 'high', 'medium', 'low', 'none'];
/** How pm shows a level on a task (and keeps it until the next sync brings the source's own wording). */
export const priorityNames = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: null };
/** The sources with a priority pm can change. GitHub has none, and pm only reads Bitbucket. Jira always has one, so it has no `none`. */
export const priorityChoices = { linear: priorityLevels, clickup: priorityLevels, jira: priorityLevels.slice(0, 4), pm: priorityLevels };

/** A priority as typed (`Urgent`, `normal`, null for none) as one of pm's levels, or null when it is not one. */
export function priorityInput(value) {
  if (value === null) return 'none';
  const word = String(value).trim().toLowerCase();
  return priorityLevels.includes(word) ? word : word === 'normal' ? 'medium' : null;
}

async function clickupPriority(task, level, { token, fetch }) {
  // ClickUp's own numbers: 1 urgent, 2 high, 3 normal, 4 low; null for none.
  const body = { priority: level === 'none' ? null : priorityLevels.indexOf(level) + 1 };
  await send(`https://api.clickup.com/api/v2/task/${task.external_id}`, { method: 'PUT', headers: { Authorization: clickupAuthorization(token) }, body, fetch, what: `ClickUp ${task.external_id}` });
}

async function linearPriority(task, level, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery('query($id: String!) { issue(id: $id) { id } }', { id: task.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  // Linear's own numbers: 0 none, 1 urgent, 2 high, 3 medium, 4 low.
  const input = { priority: level === 'none' ? 0 : priorityLevels.indexOf(level) + 1 };
  const result = await linearQuery('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }',
    { id: found.issue.id, input }, { token, fetch, what }).catch(readOnlyHint(what));
  if (!result.issueUpdate?.success) throw new Error(`${what}: Linear did not accept the change`);
}

/** The names a Jira site may call each level, best match first (the default scheme has Highest, High, Medium, Low and Lowest). */
const jiraNames = { urgent: ['highest', 'urgent', 'critical', 'blocker'], high: ['high', 'major'], medium: ['medium', 'normal'], low: ['low', 'minor', 'lowest', 'trivial'] };

/** The priority of a Jira site (one of its `allowedValues`) that stands for a pm level, or null when the site has none like it. */
export function jiraPriorityFor(allowed, level) {
  for (const name of jiraNames[level] || []) {
    const found = allowed.find((item) => String(item.name).toLowerCase() === name);
    if (found) return found;
  }
  return null;
}

async function jiraPriority(task, level, { token, fetch }) {
  const what = `Jira ${task.external_id}`;
  const path = `/issue/${encodeURIComponent(task.external_id)}`;
  // Priorities are per site (and scheme), so the ones this issue can take are read first.
  const meta = await jiraRequest(token, `${path}/editmeta`, { fetch, what });
  const field = meta.fields?.priority;
  if (!field) throw Object.assign(new Error(`${what} has no priority field that can be changed`), { status: 409, final: true });
  const chosen = jiraPriorityFor(field.allowedValues || [], level);
  if (!chosen) throw Object.assign(new Error(`${what} has no ${level} priority in Jira (it has ${(field.allowedValues || []).map((item) => item.name).join(', ') || 'none'})`), { status: 409, final: true });
  await jiraRequest(token, path, { method: 'PUT', body: { fields: { priority: { id: chosen.id } } }, fetch, what });
}

/** Change a task's priority at its source: ClickUp, Linear and Jira (GitHub has none, and Bitbucket is read only). */
export const priorityWriters = { clickup: clickupPriority, linear: linearPriority, jira: jiraPriority, pm: nativeNothing };

// ------------------------------------------------------------------------------------------------------ Descriptions

async function githubBody(task, text, { token, fetch }) {
  const [repo, number] = String(task.external_id).split('#');
  const headers = githubHeaders(token);
  await send(`https://api.github.com/repos/${repo}/issues/${number}`, { method: 'PATCH', headers, body: { body: text }, fetch, what: `GitHub ${task.external_id}` });
}

async function clickupBody(task, text, { token, fetch }) {
  await send(`https://api.clickup.com/api/v2/task/${task.external_id}`, {
    method: 'PUT', headers: { Authorization: clickupAuthorization(token) }, body: { markdown_description: text }, fetch, what: `ClickUp ${task.external_id}`
  });
}

async function linearBody(task, text, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery('query($id: String!) { issue(id: $id) { id } }', { id: task.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  const result = await linearQuery('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }',
    { id: found.issue.id, input: { description: text } }, { token, fetch, what }).catch(readOnlyHint(what));
  if (!result.issueUpdate?.success) throw new Error(`${what}: Linear did not accept the change`);
}

/** Accounts connected before pm could write only granted "read". */
export function readOnlyHint(what) {
  return (error) => {
    if (error.status === 403) throw Object.assign(new Error(`${what}: this Linear account only allows reading. Connect it again under Accounts to allow changes`), { status: 403 });
    throw error;
  };
}

/**
 * Change a task's description at its source, as Markdown: GitHub, ClickUp and Linear. Jira keeps descriptions in its own
 * document format, which pm cannot write.
 */
export const bodyWriters = { github: githubBody, clickup: clickupBody, linear: linearBody, pm: nativeNothing };

// ---------------------------------------------------------------------------------------------------------------- Titles

async function githubTitle(task, title, { token, fetch }) {
  const [repo, number] = String(task.external_id).split('#');
  const headers = githubHeaders(token);
  await send(`https://api.github.com/repos/${repo}/issues/${number}`, { method: 'PATCH', headers, body: { title }, fetch, what: `GitHub ${task.external_id}` });
}

async function clickupTitle(task, title, { token, fetch }) {
  await send(`https://api.clickup.com/api/v2/task/${task.external_id}`, {
    method: 'PUT', headers: { Authorization: clickupAuthorization(token) }, body: { name: title }, fetch, what: `ClickUp ${task.external_id}`
  });
}

async function linearTitle(task, title, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery('query($id: String!) { issue(id: $id) { id } }', { id: task.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  const result = await linearQuery('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }',
    { id: found.issue.id, input: { title } }, { token, fetch, what }).catch(readOnlyHint(what));
  if (!result.issueUpdate?.success) throw new Error(`${what}: Linear did not accept the change`);
}

async function jiraTitle(task, title, { token, fetch }) {
  await jiraRequest(token, `/issue/${encodeURIComponent(task.external_id)}`, { method: 'PUT', body: { fields: { summary: title } }, fetch, what: `Jira ${task.external_id}` });
}

/** Change a task's title at its source: GitHub (issues and pull requests), ClickUp, Linear and Jira. */
export const titleWriters = { github: githubTitle, clickup: clickupTitle, linear: linearTitle, jira: jiraTitle, pm: nativeNothing };

// ------------------------------------------------------------------------------------------------------------ Moving

/**
 * Move a Linear issue to where a pm project follows: into its Linear project (and that project's team, when the issue's own
 * team is not one of them) or, for a followed team, into the team and out of any project. Returns the issue's identifier
 * (a move to another team renames it, ENG-5 becoming WEB-12) and url.
 */
async function linearMove(task, target, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const isTeam = target.kind === 'team';
  const found = await linearQuery(`query($id: String!, $key: String!) {
      issue(id: $id) { id team { id } }
      ${isTeam
    ? 'teams(filter: { key: { eq: $key } }) { nodes { id } }'
    : 'projects(filter: { slugId: { eq: $key } }) { nodes { id teams { nodes { id } } } }'}
    }`, { id: task.external_id, key: target.id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  const place = (isTeam ? found.teams : found.projects).nodes[0];
  if (!place) throw Object.assign(new Error(`${target.name || target.id} was not found in Linear`), { status: 404 });
  let input;
  if (isTeam) {
    input = { teamId: place.id, projectId: null };
  } else {
    const teams = place.teams.nodes.map((team) => team.id);
    if (!teams.length) throw Object.assign(new Error(`${what}: the Linear project ${target.name || target.id} has no team to move an issue into`), { status: 409, final: true });
    input = { projectId: place.id, ...(!teams.includes(found.issue.team.id) && { teamId: teams[0] }) };
  }
  const result = await linearQuery('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { identifier url } } }',
    { id: found.issue.id, input }, { token, fetch, what }).catch(readOnlyHint(what));
  if (!result.issueUpdate?.success) throw new Error(`${what}: Linear did not accept the change`);
  return { external_id: result.issueUpdate.issue?.identifier || task.external_id, url: result.issueUpdate.issue?.url || null };
}

/** Change which project a task is in, at its source. Only Linear for now: GitHub, ClickUp and Jira tasks stay where they were made. */
export const moveWriters = { linear: linearMove, pm: nativeNothing };

/** The Linear place a pm project follows, to move an issue into: its first Linear project, else its first team. */
export function linearTargetOf(project) {
  const targets = project.linear_targets || [];
  return targets.find((target) => target.kind === 'project') || targets.find((target) => target.kind === 'team') || null;
}

// ---------------------------------------------------------------------------------------------------------- Subtasks

/** GitHub: the issue joins the parent's sub-issues (it leaves any parent it had, as an issue has only one). Both are issues of repositories the account can write to. */
async function githubParent(task, parent, { token, fetch }) {
  const headers = githubHeaders(token);
  const [repo, number] = String(task.external_id).split('#');
  const [parentRepo, parentNumber] = String(parent.external_id).split('#');
  // The sub-issues API takes the issue's own id, not its number.
  const issue = await send(`https://api.github.com/repos/${repo}/issues/${number}`, { headers, fetch, what: `GitHub ${task.external_id}` });
  await send(`https://api.github.com/repos/${parentRepo}/issues/${parentNumber}/sub_issues`, {
    method: 'POST', headers, body: { sub_issue_id: issue.id, replace_parent: true }, fetch, what: `GitHub ${parent.external_id}`
  });
}

async function clickupParent(task, parent, { token, fetch }) {
  await send(`https://api.clickup.com/api/v2/task/${task.external_id}`, {
    method: 'PUT', headers: { Authorization: clickupAuthorization(token) }, body: { parent: parent.external_id }, fetch, what: `ClickUp ${task.external_id}`
  });
}

async function linearParent(task, parent, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery('query($id: String!, $parent: String!) { issue(id: $id) { id } parent: issue(id: $parent) { id } }',
    { id: task.external_id, parent: parent.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  if (!found.parent) throw Object.assign(new Error(`Linear ${parent.external_id}: not found`), { status: 404 });
  const result = await linearQuery('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }',
    { id: found.issue.id, input: { parentId: found.parent.id } }, { token, fetch, what }).catch(readOnlyHint(what));
  if (!result.issueUpdate?.success) throw new Error(`${what}: Linear did not accept the change`);
}

/**
 * Make a task a subtask of another, at its source: GitHub (a sub-issue), ClickUp and Linear. Jira keeps subtasks as their own
 * issue type, so an issue cannot be turned into one without changing its type.
 */
export const parentWriters = { github: githubParent, clickup: clickupParent, linear: linearParent, pm: nativeNothing };
