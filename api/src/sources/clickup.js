import { mapLimit, tooMany } from './limits.js';
import { clickupProgress } from './progress.js';

// ClickUp: the open tasks in a project's lists, read with an OAuth or personal token. Changes live in writes.js.
const api = 'https://api.clickup.com/api/v2';

export const clickupKinds = ['list', 'folder', 'space'];

/**
 * A list, folder or space to follow: "list:901234", "space:9012", a bare id (a list), or a ClickUp URL
 * (".../v/li/901234", ".../v/l/6-901234-1", ".../v/f/9012", ".../v/s/9012", or "?list=901234"). Returns { kind, id } or null.
 */
export function normalizeClickupTarget(value) {
  if (!value) return null;
  if (typeof value === 'object') return clickupKinds.includes(value.kind) && /^\d+$/.test(String(value.id)) ? { kind: value.kind, id: String(value.id) } : null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return { kind: 'list', id: text };
  const prefixed = text.match(/^(list|folder|space):\s*(\d+)$/i);
  if (prefixed) return { kind: prefixed[1].toLowerCase(), id: prefixed[2] };
  // A list's own page, as ClickUp copies its link: ".../v/l/6-901234-1" (the Personal List's too).
  const list = text.match(/\/li\/(\d+)/) || text.match(/[?&]list=(\d+)/) || text.match(/\/v\/l\/6-(\d+)/);
  if (list) return { kind: 'list', id: list[1] };
  const folder = text.match(/\/f\/(\d+)/);
  if (folder) return { kind: 'folder', id: folder[1] };
  const space = text.match(/\/s\/(\d+)/);
  return space ? { kind: 'space', id: space[1] } : null;
}

/** OAuth tokens go after "Bearer"; personal tokens (pk_...) go on their own. */
export const clickupAuthorization = (token) => (String(token).startsWith('pk_') ? token : `Bearer ${token}`);

const dateFromMillis = (value) => (value ? new Date(Number(value)).toISOString() : null);
// ClickUp keeps start and due dates as moments; the day is the one in your timezone (TZ), not in UTC.
const dayFromMillis = (value) => (value ? new Date(Number(value)).toLocaleDateString('en-CA', { timeZone: process.env.TZ || undefined }) : null);

export function mapTask(task) {
  const type = task.status?.type;
  return {
    external_id: task.id,
    kind: 'task',
    title: task.name,
    body: task.markdown_description || task.text_content || task.description || null,
    status: task.status?.status || 'open',
    state: type === 'closed' || type === 'done' ? 'done' : type === 'custom' ? 'active' : 'open',
    url: task.url,
    labels: (task.tags || []).map((tag) => tag.name),
    assignees: (task.assignees || []).map((user) => user.username || user.email).filter(Boolean),
    priority: task.priority?.priority || null,
    due_date: dayFromMillis(task.due_date),
    source_estimate_minutes: task.time_estimate ? Math.max(Math.round(Number(task.time_estimate) / 60_000), 1) : null,
    start_date: dayFromMillis(task.start_date),
    source_created_at: dateFromMillis(task.date_created),
    source_updated_at: dateFromMillis(task.date_updated),
    author: task.creator?.username || task.creator?.email || null,
    custom_id: task.custom_id || null,
    parent_external_id: task.parent || null,
    ...clickupProgress(task),
    section: task.list?.name || null
  };
}

/** A list's open tasks; with `assignee` (a ClickUp user id), only those assigned to that person. */
export async function fetchListTasks(listId, { token, fetch = globalThis.fetch, maxPages = 10, assignee = null } = {}) {
  if (!token) throw new Error('No ClickUp token is set (CLICKUP_API_TOKEN)');
  const tasks = [];
  let complete = false;
  for (let page = 0; page < maxPages; page += 1) {
    const query = new URLSearchParams({ page: String(page), subtasks: 'true', include_markdown_description: 'true' });
    if (assignee) query.append('assignees[]', String(assignee));
    const response = await fetch(`${api}/list/${listId}/task?${query}`, {
      headers: { Authorization: clickupAuthorization(token) },
      signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw Object.assign(new Error(`ClickUp list ${listId}: ${body?.err || `HTTP ${response.status}`}`), { status: response.status });
    }
    const body = await response.json();
    tasks.push(...(body.tasks || []).map(mapTask));
    if (body.last_page !== false || !(body.tasks || []).length) { complete = true; break; }
  }
  if (!complete) throw tooMany(`ClickUp list ${listId}`, maxPages * 100);
  return tasks.filter((task) => task.state !== 'done');
}

async function getJson(url, token, fetch, what) {
  const response = await fetch(url, { headers: { Authorization: clickupAuthorization(token) }, signal: AbortSignal.timeout(20_000) });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`ClickUp ${what}: ${body?.err || `HTTP ${response.status}`}`), { status: response.status });
  return body;
}

/** The lists a list, folder or space stands for, with the target's own name. Archived lists are left out. */
export async function resolveTarget(target, { token, fetch = globalThis.fetch }) {
  const what = `${target.kind} ${target.id}`;
  if (target.kind === 'list') {
    const list = await getJson(`${api}/list/${target.id}`, token, fetch, what);
    return { name: list.name, spaceId: list.space?.id ? String(list.space.id) : null, lists: [{ id: String(list.id), name: list.name }] };
  }
  if (target.kind === 'folder') {
    const folder = await getJson(`${api}/folder/${target.id}`, token, fetch, what);
    return { name: folder.name, spaceId: folder.space?.id ? String(folder.space.id) : null, lists: (folder.lists || []).filter((list) => !list.archived).map((list) => ({ id: String(list.id), name: list.name })) };
  }
  const space = await getJson(`${api}/space/${target.id}`, token, fetch, what);
  const [{ folders = [] }, { lists = [] }] = await Promise.all([
    getJson(`${api}/space/${target.id}/folder?archived=false`, token, fetch, what),
    getJson(`${api}/space/${target.id}/list?archived=false`, token, fetch, what)
  ]);
  const all = [...folders.flatMap((folder) => folder.lists || []), ...lists].filter((list) => !list.archived);
  return { name: space.name, spaceId: String(target.id), lists: all.map((list) => ({ id: String(list.id), name: list.name })) };
}

/** ClickUp's own page for a list, folder or space (the app opens the same path under clickup://). */
export function clickupUrl(target, teamId) {
  if (!teamId) return null;
  const path = target.kind === 'list' ? `v/li/${target.id}` : target.kind === 'folder' ? `v/o/f/${target.id}` : `v/o/s/${target.id}`;
  return `https://app.clickup.com/${teamId}/${path}`;
}

const listReads = 4;
// A space stays in its workspace, so once found it is not asked for again on every sync.
const teamsOfSpaces = new Map();

/** The workspace (team) a space belongs to: the only one the token sees, or the one whose spaces include it. */
async function teamOfSpace(spaceId, { token, fetch }) {
  if (teamsOfSpaces.has(String(spaceId))) return teamsOfSpaces.get(String(spaceId));
  const found = await findTeamOfSpace(spaceId, { token, fetch });
  if (found) teamsOfSpaces.set(String(spaceId), found);
  return found;
}

async function findTeamOfSpace(spaceId, { token, fetch }) {
  const { teams = [] } = await getJson(`${api}/team`, token, fetch, 'workspaces').catch(() => ({}));
  if (teams.length === 1) return String(teams[0].id);
  for (const team of teams) {
    const { spaces = [] } = await getJson(`${api}/team/${team.id}/space?archived=false`, token, fetch, 'spaces').catch(() => ({}));
    if (spaces.some((space) => String(space.id) === String(spaceId))) return String(team.id);
  }
  return null;
}

/**
 * The open tasks of every list behind a project's targets, each task once (a task can sit in several lists, and a
 * list can be both followed and inside a followed space). Also returns the targets with their current names.
 */
export async function fetchTargetTasks(targets, { token, fetch = globalThis.fetch, assignee = null }) {
  if (!token) throw new Error('No ClickUp token is set (CLICKUP_API_TOKEN)');
  const named = [];
  const lists = new Map();
  // The targets are looked up together, and so are the workspaces of their spaces (the link that opens one in ClickUp needs it; once per space).
  const resolvedTargets = await mapLimit(targets, listReads, (target) => resolveTarget(target, { token, fetch }));
  const spaces = [...new Set(resolvedTargets.map((resolved) => resolved.spaceId).filter(Boolean))];
  const teams = new Map(await mapLimit(spaces, listReads, async (spaceId) => [spaceId, await teamOfSpace(spaceId, { token, fetch })]));
  for (const [index, target] of targets.entries()) {
    const resolved = resolvedTargets[index];
    named.push({ kind: target.kind, id: target.id, name: resolved.name || null, url: clickupUrl(target, teams.get(resolved.spaceId)) });
    for (const list of resolved.lists) lists.set(list.id, list);
  }
  const tasks = new Map();
  // A few lists at a time (ClickUp allows 100 requests a minute); the tasks are put together in the lists' order, so a task in
  // two lists is filed under the first, as when they were read one after the other.
  const read = await mapLimit([...lists.values()], listReads, async (list) => ({ list, found: await fetchListTasks(list.id, { token, fetch, assignee }) }));
  for (const { list, found } of read) {
    for (const task of found) {
      if (!tasks.has(task.external_id)) tasks.set(task.external_id, { ...task, section: task.section || list.name });
    }
  }
  // Subtasks name their parent by id only. Parents read here give their title; others (say, not assigned to you) are
  // looked up, a few at most.
  const missing = [...new Set([...tasks.values()].map((task) => task.parent_external_id).filter((id) => id && !tasks.has(id)))].slice(0, 20);
  const titles = new Map([...tasks.values()].map((task) => [task.external_id, task.title]));
  await mapLimit(missing, listReads, async (id) => {
    const parent = await getJson(`${api}/task/${id}`, token, fetch, `task ${id}`).catch(() => null);
    if (parent?.name) titles.set(id, parent.name);
  });
  for (const task of tasks.values()) {
    if (task.parent_external_id) task.parent_title = titles.get(task.parent_external_id) || null;
  }
  return { targets: named, tasks: [...tasks.values()] };
}
