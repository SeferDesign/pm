// What the connected accounts can see, for the project form's pickers: GitHub repositories, and ClickUp spaces, folders
// and lists. Read live from GitHub and ClickUp and kept for five minutes, since walking a ClickUp workspace takes a
// few dozen requests.
import { clickupAuthorization } from './sources/clickup.js';
import { linearColor, linearQuery } from './sources/linear.js';
import { jiraRequest, parseJiraToken } from './sources/jira.js';
import { bitbucketRequest } from './sources/bitbucket.js';

const lifetimeMs = 5 * 60 * 1000;
const cache = new Map();

async function cached(key, refresh, load) {
  const hit = cache.get(key);
  if (!refresh && hit && hit.expires > Date.now()) return hit.value;
  const value = await load();
  cache.set(key, { value, expires: Date.now() + lifetimeMs });
  return value;
}

/** Forgets what was kept for a provider ("github"), so a list read straight after a change shows it. */
export function forgetDirectory(provider) {
  for (const key of cache.keys()) if (key.startsWith(`${provider}:`) || key.startsWith(`${provider}-`)) cache.delete(key);
}

async function getJson(url, headers, fetch, what) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${what}: ${body?.message || body?.err || `HTTP ${response.status}`}`);
  return body;
}

/** Each credential's items, merged (the first account that sees an item wins), plus a note for each that failed. */
async function gather(credentials, provider, refresh, load, keyOf) {
  const items = new Map();
  const problems = [];
  for (const credential of credentials) {
    if (!credential.token) {
      problems.push(credential.problem);
      continue;
    }
    try {
      const found = await cached(`${provider}:${credential.accountId ?? credential.label}`, refresh, () => load(credential.token));
      for (const item of found) {
        if (!items.has(keyOf(item))) items.set(keyOf(item), { ...item, account_id: credential.accountId, account: credential.label });
      }
    } catch (error) {
      problems.push(`${credential.label}: ${error.message}`);
    }
  }
  return { items: [...items.values()], problems };
}

export async function listGithubRepos(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' };
    const repos = [];
    for (let page = 1; page <= 10; page += 1) {
      const query = new URLSearchParams({ per_page: '100', page: String(page), sort: 'pushed', affiliation: 'owner,collaborator,organization_member' });
      const batch = await getJson(`https://api.github.com/user/repos?${query}`, headers, fetch, 'GitHub repositories');
      repos.push(...batch.filter((repo) => !repo.archived).map((repo) => ({
        full_name: repo.full_name, description: repo.description || null, private: Boolean(repo.private), pushed_at: repo.pushed_at || null
      })));
      if (batch.length < 100) break;
    }
    return repos;
  };
  const { items, problems } = await gather(credentials, 'github', refresh, load, (repo) => repo.full_name.toLowerCase());
  items.sort((left, right) => String(right.pushed_at).localeCompare(String(left.pushed_at)));
  return { repos: items, problems };
}

/** The Bitbucket repositories each connected account is a member of (`token` is the account's sealed email and API token). */
export async function listBitbucketRepos(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const repos = [];
    let next = `/repositories?${new URLSearchParams({ role: 'member', pagelen: '100', sort: '-updated_on' })}`;
    for (let page = 1; next && page <= 10; page += 1) {
      const batch = await bitbucketRequest(token, next, { fetch, what: 'Bitbucket repositories' });
      repos.push(...(batch.values || []).map((repo) => ({
        full_name: repo.full_name, description: repo.description || null, private: Boolean(repo.is_private), pushed_at: repo.updated_on || null
      })));
      next = batch.next || null;
    }
    return repos;
  };
  const { items, problems } = await gather(credentials, 'bitbucket', refresh, load, (repo) => repo.full_name.toLowerCase());
  items.sort((left, right) => String(right.pushed_at).localeCompare(String(left.pushed_at)));
  return { repos: items, problems };
}

/**
 * Where each connected GitHub account can make a repository: its own personal account, then the organizations it belongs to
 * (not every one lets members make repositories: GitHub says so when one is tried).
 */
export async function listGithubOwners(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' };
    const me = await getJson('https://api.github.com/user', headers, fetch, 'GitHub account');
    const owners = [{ login: me.login, kind: 'user', avatar_url: me.avatar_url || null }];
    for (let page = 1; page <= 5; page += 1) {
      const batch = await getJson(`https://api.github.com/user/orgs?per_page=100&page=${page}`, headers, fetch, 'GitHub organizations');
      owners.push(...batch.map((org) => ({ login: org.login, kind: 'org', avatar_url: org.avatar_url || null })));
      if (batch.length < 100) break;
    }
    return owners;
  };
  const { items, problems } = await gather(credentials, 'github-owners', refresh, load, (owner) => owner.login.toLowerCase());
  return { owners: items, problems };
}

/** The lists holding tasks assigned to `me` in a workspace that are in none of its listed spaces (a few pages of tasks at most). */
async function personalLists(team, { api, headers, fetch, me, spaceIds }) {
  if (!me) return [];
  const lists = new Map();
  for (let page = 0; page < 5; page += 1) {
    const query = new URLSearchParams({ page: String(page), subtasks: 'true' });
    query.append('assignees[]', String(me));
    const body = await getJson(`${api}/team/${team.id}/task?${query}`, headers, fetch, `ClickUp ${team.name}`).catch(() => null);
    const tasks = body?.tasks || [];
    for (const task of tasks) {
      if (task.list?.id && task.space?.id && !spaceIds.has(String(task.space.id))) lists.set(String(task.list.id), { id: task.list.id, name: task.list.name || String(task.list.id) });
    }
    if (tasks.length < 100) break;
  }
  return [...lists.values()];
}

export async function listClickupLocations(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const api = 'https://api.clickup.com/api/v2';
  const load = async (token) => {
    const headers = { Authorization: clickupAuthorization(token) };
    const { teams = [] } = await getJson(`${api}/team`, headers, fetch, 'ClickUp workspaces');
    const me = (await getJson(`${api}/user`, headers, fetch, 'ClickUp account').catch(() => null))?.user?.id || null;
    const locations = [];
    for (const team of teams) {
      const { spaces = [] } = await getJson(`${api}/team/${team.id}/space?archived=false`, headers, fetch, `ClickUp ${team.name}`);
      // Lists shared with you that sit in no space you can open are not in the spaces: ClickUp keeps them under "shared".
      // Not every token may ask, so a failure just leaves them out.
      const shared = (await getJson(`${api}/team/${team.id}/shared`, headers, fetch, `ClickUp ${team.name}`).catch(() => null))?.shared;
      const contents = await Promise.all(spaces.map((space) => Promise.all([
        getJson(`${api}/space/${space.id}/folder?archived=false`, headers, fetch, `ClickUp ${space.name}`),
        getJson(`${api}/space/${space.id}/list?archived=false`, headers, fetch, `ClickUp ${space.name}`)
      ])));
      spaces.forEach((space, index) => {
        const [{ folders = [] }, { lists = [] }] = contents[index];
        const spacePath = `${team.name} › ${space.name}`;
        const workspace = String(team.id);
        locations.push({ kind: 'space', id: String(space.id), name: space.name, path: team.name, workspace });
        for (const folder of folders) {
          locations.push({ kind: 'folder', id: String(folder.id), name: folder.name, path: spacePath, workspace });
          for (const list of folder.lists || []) {
            if (!list.archived) locations.push({ kind: 'list', id: String(list.id), name: list.name, path: `${spacePath} › ${folder.name}`, workspace });
          }
        }
        for (const list of lists) {
          if (!list.archived) locations.push({ kind: 'list', id: String(list.id), name: list.name, path: spacePath, workspace });
        }
      });
      const known = new Set(locations.filter((location) => location.workspace === String(team.id)).map((location) => `${location.kind}:${location.id}`));
      const sharedPath = `${team.name} › Personal and shared with you`;
      const addShared = (kind, item, path) => {
        if (!item || item.archived || known.has(`${kind}:${item.id}`)) return;
        known.add(`${kind}:${item.id}`);
        locations.push({ kind, id: String(item.id), name: item.name, path, workspace: String(team.id) });
      };
      for (const folder of shared?.folders || []) {
        addShared('folder', folder, sharedPath);
        for (const list of folder.lists || []) addShared('list', list, `${sharedPath} › ${folder.name}`);
      }
      for (const list of shared?.lists || []) addShared('list', list, sharedPath);
      // Your Personal List is in neither: ClickUp keeps it in a hidden space of its own that no listing returns. Its tasks
      // do show up in the workspace's task search, so any list holding a task assigned to you, in a space not listed
      // above, is a personal or shared one. (One with no task assigned to you can still be added by pasting its link.)
      const spaceIds = new Set(spaces.map((space) => String(space.id)));
      for (const list of await personalLists(team, { api, headers, fetch, me, spaceIds })) addShared('list', list, sharedPath);
    }
    return locations;
  };
  const { items, problems } = await gather(credentials, 'clickup', refresh, load, (location) => `${location.kind}:${location.id}`);
  return { locations: items, problems };
}

/** The ClickUp workspaces each connected account belongs to, for tying a client to one. */
export async function listClickupWorkspaces(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const { teams = [] } = await getJson('https://api.clickup.com/api/v2/team', { Authorization: clickupAuthorization(token) }, fetch, 'ClickUp workspaces');
    return teams.map((team) => ({ id: String(team.id), name: team.name }));
  };
  const { items, problems } = await gather(credentials, 'clickup-workspaces', refresh, load, (workspace) => workspace.id);
  items.sort((left, right) => left.name.localeCompare(right.name));
  return { workspaces: items, problems };
}

/** The Jira projects each connected account can see, for the project form's picker. */
export async function listJiraLocations(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const { site } = parseJiraToken(token);
    const projects = [];
    for (let startAt = 0; startAt < 1000;) {
      const page = await jiraRequest(token, `/project/search?maxResults=100&startAt=${startAt}&orderBy=name`, { fetch, what: 'Jira projects' });
      projects.push(...(page.values || []).map((project) => ({ kind: 'project', id: project.key, name: project.name, path: `${site} › ${project.key}` })));
      startAt += (page.values || []).length;
      if (page.isLast || !(page.values || []).length) break;
    }
    return projects;
  };
  const { items, problems } = await gather(credentials, 'jira', refresh, load, (project) => `${project.path}`);
  return { locations: items, problems };
}

/** Linear teams and projects (not finished ones) each account's workspace has, for the project form's picker. */
export async function listLinearLocations(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const data = await linearQuery(`{
        viewer { organization { name } }
        teams(first: 100) { nodes { key name } }
        projects(first: 100) { nodes { slugId name completedAt canceledAt teams(first: 3) { nodes { key name } } } }
      }`, {}, { token, fetch, what: 'Linear teams' });
    const workspace = data.viewer?.organization?.name || 'Linear';
    return [
      ...data.teams.nodes.map((team) => ({ kind: 'team', id: team.key, name: team.name, path: `${workspace} › ${team.key}` })),
      ...data.projects.nodes.filter((project) => !project.completedAt && !project.canceledAt).map((project) => ({
        kind: 'project', id: project.slugId, name: project.name,
        path: `${workspace} › ${project.teams.nodes.map((team) => team.name).join(', ') || 'project'}`
      }))
    ];
  };
  const { items, problems } = await gather(credentials, 'linear', refresh, load, (location) => `${location.kind}:${location.id}`);
  return { locations: items, problems };
}

/** Linear initiatives (not completed ones first), each with its Linear color and the short ids of its projects. Plans without initiatives answer with a problem. */
export async function listLinearInitiatives(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const data = await linearQuery(`{
        initiatives(first: 50) { nodes { id name url status color projects(first: 100) { nodes { slugId } } } }
      }`, {}, { token, fetch, what: 'Linear initiatives' });
    return data.initiatives.nodes.map((initiative) => ({
      id: initiative.id, name: initiative.name, url: initiative.url || null, status: initiative.status || null, color: linearColor(initiative.color),
      project_ids: initiative.projects.nodes.map((project) => project.slugId)
    }));
  };
  const { items, problems } = await gather(credentials, 'linear-initiatives', refresh, load, (initiative) => initiative.id);
  const finished = (initiative) => Number(initiative.status === 'Completed');
  items.sort((left, right) => finished(left) - finished(right) || left.name.localeCompare(right.name));
  return { initiatives: items, problems };
}

/**
 * Every Linear project each account's workspace has, finished ones too, with the teams it belongs to and the initiatives
 * it is in. For the screen that shows which Linear projects pm follows.
 */
export async function listLinearProjects(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const found = [];
    let workspace = 'Linear';
    for (let after = null, page = 0; page < 10; page += 1) {
      const data = await linearQuery(`query($after: String) {
          viewer { organization { name } }
          projects(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { id slugId name url status { name type } teams(first: 10) { nodes { key name } } initiatives(first: 10) { nodes { id name } } }
          }
        }`, { after }, { token, fetch, what: 'Linear projects' });
      workspace = data.viewer?.organization?.name || workspace;
      found.push(...data.projects.nodes);
      if (!data.projects.pageInfo?.hasNextPage) break;
      after = data.projects.pageInfo.endCursor;
    }
    return found.map((project) => ({
      id: project.id, slug_id: project.slugId, name: project.name, url: project.url || null,
      status: project.status?.name || null, status_type: project.status?.type || null, workspace,
      teams: project.teams.nodes.map((team) => ({ key: team.key, name: team.name })),
      initiatives: (project.initiatives?.nodes || []).map((initiative) => ({ id: initiative.id, name: initiative.name }))
    }));
  };
  const { items, problems } = await gather(credentials, 'linear-projects', refresh, load, (project) => project.slug_id);
  const finished = (project) => Number(['completed', 'canceled'].includes(project.status_type));
  items.sort((left, right) => finished(left) - finished(right) || left.name.localeCompare(right.name));
  return { projects: items, problems };
}

/** Linear's Free plan holds 250 issues (archived ones do not count). Linear's API does not report it, so it is written here. */
export const linearFreeIssueLimit = 250;

/**
 * What each connected Linear workspace allows: its plan, how many issues are open in it against the plan's limit, and
 * Linear's own resource quotas (labels, views, ...). Only the Free plan limits issues, and Linear's API does not say so:
 * a workspace with no subscription and no trial gets `linearFreeIssueLimit`. The quotas are read separately, so a token
 * that cannot read them still shows the plan.
 */
export async function listLinearLimits(credentials, { fetch = globalThis.fetch, refresh = false } = {}) {
  const load = async (token) => {
    const data = await linearQuery(`{
        viewer { organization { id name urlKey createdIssueCount userCount trialEndsAt subscription { type seats } } }
        teams(first: 100) { nodes { issueCount } }
      }`, {}, { token, fetch, what: 'Linear workspace' });
    const organization = data.viewer.organization;
    const trial = Boolean(organization.trialEndsAt) && new Date(organization.trialEndsAt) > new Date();
    const plan = organization.subscription?.type || (trial ? 'trial' : 'free');
    let quotas = [];
    let note = null;
    try {
      const found = await linearQuery('{ quotas(first: 100) { nodes { key name description limit scope } } }', {}, { token, fetch, what: 'Linear limits' });
      quotas = found.quotas.nodes.map((quota) => ({ key: quota.key, name: quota.name, description: quota.description || null, limit: quota.limit, scope: quota.scope }));
    } catch (error) {
      note = error.message;
    }
    return [{
      id: organization.id, workspace: organization.name, url_key: organization.urlKey || null,
      plan, seats: organization.subscription?.seats ?? null, trial_ends_at: trial ? organization.trialEndsAt : null,
      users: organization.userCount ?? null,
      issue_count: data.teams.nodes.reduce((sum, team) => sum + (team.issueCount || 0), 0),
      issue_limit: plan === 'free' ? linearFreeIssueLimit : null,
      issues_created: organization.createdIssueCount ?? null,
      quotas, note
    }];
  };
  const { items, problems } = await gather(credentials, 'linear-limits', refresh, load, (workspace) => workspace.id);
  items.sort((left, right) => left.workspace.localeCompare(right.workspace));
  return { limits: items, problems };
}

/** Test hook: forget everything cached. */
export function clearDirectoryCache() {
  cache.clear();
}
