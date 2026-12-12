// Reads every source and brings the tasks table up to date. Each source (and each repository or list within one) is
// refreshed on its own: a failure keeps that part's previous tasks and is reported, and never wipes anything.
import fs from 'node:fs/promises';
import { clientFolders, findUnlinked, notesKind, slugify, titleize } from './sources/markdown.js';
import { fetchRepoIssues } from './sources/github.js';
import { fetchTargetTasks } from './sources/clickup.js';
import { fetchLinearIssues } from './sources/linear.js';
import { listLinearInitiatives } from './directory.js';
import { fetchJiraIssues } from './sources/jira.js';
import { sqlTime } from './db/store.js';
import { linkPullRequests } from './links.js';
import { observeTask } from './notifications/observe.js';
import { isOwnPullRequest } from './notifications/detect.js';
import { arrivedOnYourList, findAssigner } from './assignments.js';
import { watchRateLimits } from './sync-health.js';
import { credentialsFor, identify, loadCredentials, readWithCredentials } from './accounts.js';

// What `pm sync` can refresh. The notes only link clients to their folders; tasks come from the other three.
export const sourceNames = ['markdown', 'github', 'clickup', 'linear', 'jira'];
export const taskSourceNames = ['github', 'clickup', 'linear', 'jira'];

export function syncSettings(env = process.env) {
  return {
    notesRoot: env.NOTES_ROOT || null,
    // The notes folder is not readable from here: `pm agent` pushes its files (PUT /v1/notes/snapshot).
    notesFromAgent: env.NOTES_FROM_AGENT === '1',
    githubToken: env.GITHUB_TOKEN || null,
    clickupToken: env.CLICKUP_API_TOKEN || null,
    linearToken: env.LINEAR_API_KEY || null,
    tokenKey: env.TOKEN_ENCRYPTION_KEY || null
  };
}

async function uniqueClientSlug(store, base) {
  let slug = base || 'client';
  for (let suffix = 2; await store.getClient(slug); suffix += 1) slug = `${base}-${suffix}`;
  return slug;
}

/**
 * Connects the notes folder to clients; it never reads a note's contents and never makes a task. Folders at the top of
 * the notes folder become clients (when new); a document there only joins a client whose slug matches its name, and is
 * otherwise listed as "not linked yet". A client's or project's notes path that is not there is reported, and nothing
 * else changes. Tasks an earlier version read from notes are removed.
 */
export async function syncMarkdown(store, { notesRoot }) {
  if (!notesRoot) throw new Error('No notes folder is set (NOTES_DIR)');
  const missing = [];

  // 1. Folders at the top of the notes folder are clients (made when new).
  const folders = await clientFolders(notesRoot);
  for (const folder of folders) {
    if (await store.getClientByFolder(folder)) continue;
    const slug = await uniqueClientSlug(store, slugify(folder));
    await store.createClient({ slug, name: titleize(folder), notes_folder: folder });
  }

  // 2. Clients with a notes path of their own: a document, or a folder elsewhere.
  const claimed = new Set(folders);
  for (const client of await store.listClients()) {
    const target = client.notes_folder;
    if (!target) continue;
    claimed.add(target);
    if (!folders.includes(target) && !await notesKind(notesRoot, target).catch(() => null)) missing.push(target);
  }

  // 3. A document at the top that is named like a client joins it.
  for (const entry of await fs.readdir(notesRoot, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md') || entry.name.startsWith('.') || entry.name.startsWith('_') || claimed.has(entry.name)) continue;
    const client = await store.getClient(slugify(entry.name.replace(/\.md$/i, '')));
    if (!client || client.notes_folder) continue;
    await store.updateClient(client.id, { notes_folder: entry.name });
    claimed.add(entry.name);
  }

  // 4. Projects with their own document or folder.
  for (const project of await store.listProjects({ status: 'all' })) {
    if (!project.notes_file) continue;
    claimed.add(project.notes_file);
    if (!await notesKind(notesRoot, project.notes_file).catch(() => null)) missing.push(project.notes_file);
  }

  // Notes no longer make tasks: clear the ones an earlier version made.
  await store.deleteStaleScopes('markdown', []);
  if (missing.length) throw new Error(`Notes not found: ${[...new Set(missing)].join(', ')}`);
  const unlinked = (await findUnlinked(notesRoot, claimed)).length;
  return { count: 0, message: `${folders.length} client folders${unlinked ? `, ${unlinked} not linked to a client` : ''}` };
}

async function syncRemote(store, source, { projects, read, scopeOf, now, partial = false, observe = null }) {
  const seenAt = sqlTime(now);
  const errors = [];
  const liveScopes = [];
  let count = 0;
  for (const project of projects) {
    const scope = scopeOf(project);
    if (!scope) continue;
    liveScopes.push(scope);
    try {
      // A project's first read is not news: its tasks are not "new", they are just new to pm.
      const quiet = (await store.scopeSize(scope)) === 0;
      const tasks = await read(project);
      for (const task of tasks) {
        const full = { ...task, client_id: project.client_id, project_id: project.id, source, scope, seen_at: seenAt };
        const change = await store.upsertTask(full, { quiet });
        // What this change to the task means for someone (checks, a review, a new assignment). Telling them never fails the sync.
        if (!quiet && change && observe) await observe({ task: full, change, project }).catch(() => {});
      }
      // What left the list stays as done for a month, so "what did I finish" has an answer.
      await store.retireStaleTasks(scope, seenAt);
      count += tasks.length;
      await store.syncScopeResult(scope, { source, projectId: project.id, name: project.name, ok: true, count: tasks.length });
    } catch (error) {
      errors.push(`${project.name}: ${error.message}`);
      await store.syncScopeResult(scope, { source, projectId: project.id, name: project.name, ok: false, message: error.message }).catch(() => {});
    }
  }
  // A refresh of some projects (after a webhook) says nothing about the others, so it removes nothing.
  if (!partial) {
    await store.deleteStaleScopes(source, liveScopes);
    await store.pruneSyncScopes(source, liveScopes);
  }
  if (errors.length) {
    const error = new Error(errors.join('; '));
    error.count = count;
    throw error;
  }
  return { count, message: `${liveScopes.length} ${liveScopes.length === 1 ? 'project' : 'projects'}` };
}

/**
 * Re-reads the Linear color of each initiative a client is tied to, so a change made in Linear shows up in pm. Only the color
 * in the tie changes; a color picked in pm (the client's own) is left alone and still wins.
 */
export async function refreshInitiativeColors(store, linearCredentials, { fetch }) {
  const tied = (await store.listClients({ includeArchived: true })).filter((client) => client.linear_initiative?.id);
  if (!tied.length || !linearCredentials.length) return 0;
  const { initiatives } = await listLinearInitiatives(linearCredentials, { fetch, refresh: true });
  let changed = 0;
  for (const client of tied) {
    const found = initiatives.find((initiative) => initiative.id === client.linear_initiative.id);
    if (!found || (found.color ?? null) === (client.linear_initiative.color ?? null)) continue;
    const { color: _old, ...tie } = client.linear_initiative;
    await store.updateClient(client.id, { linear_initiative: { ...tie, ...(found.color && { color: found.color }) } });
    changed += 1;
  }
  return changed;
}

let running = null;

/** Refreshes the named sources (all by default). Concurrent calls share one run. */
export function runSync(store, options = {}) {
  // A refresh of chosen projects (from a webhook) waits for the run in progress rather than being lost to it.
  if (running && !options.projectIds) return running;
  const started = running ? running.catch(() => {}).then(() => runSyncNow(store, options)) : runSyncNow(store, options);
  const tracked = started.finally(() => { if (running === tracked) running = null; });
  running = tracked;
  return tracked;
}

/** `sync github: 41 tasks, 7 requests, 2.4 s` for each source read, when SYNC_TIMING=1: the numbers to look at before making a sync cheaper. */
function logTiming(source, { partial, count, requests, began, failed = false }) {
  if (process.env.SYNC_TIMING !== '1') return;
  console.info(`sync ${source}${partial ? ' (some projects)' : ''}: ${count} tasks, ${requests} requests, ${((performance.now() - began) / 1000).toFixed(1)} s${failed ? ', failed' : ''}`);
}

async function runSyncNow(store, { sources = sourceNames, projectIds = null, settings = syncSettings(), fetch: baseFetch = globalThis.fetch, now = new Date() } = {}) {
  const results = {};
  const partial = Array.isArray(projectIds);
  // The API allowance each source reports while it is read, noted for the sources page.
  const rates = new Map();
  // How many requests each source took this sync, for the timing line (SYNC_TIMING=1).
  const requests = new Map();
  const fetch = watchRateLimits(baseFetch, rates, requests);
  const remote = (sources.some((source) => source !== 'markdown') ? await store.projectsWithRemoteSources() : []).filter((project) => !partial || projectIds.includes(project.id));
  const credentials = remote.length ? await loadCredentials(store, settings, { fetch }) : { github: [], clickup: [], linear: [], jira: [] };
  // The GitHub accounts' logins tell which pull requests are yours; what a change to a task means is recorded as a notification.
  const logins = credentials.github.map((credential) => credential.user?.login).filter(Boolean);
  // A task that has just come to you is noted with who assigned it (unless that was you), and the notification names them.
  const observe = async (change) => {
    let assignment = null;
    if (arrivedOnYourList(change) && !isOwnPullRequest(change.task, logins)) {
      assignment = (await findAssigner(change.task, change.project, credentials, { fetch })) || { by: null, at: null, self: false };
      if (!assignment.self) await store.markAssigned(change.change.id, assignment);
    }
    return observeTask(store, { ...change, logins, assignment });
  };
  const jobs = {
    markdown: () => syncMarkdown(store, { notesRoot: settings.notesRoot }),
    github: () => syncRemote(store, 'github', {
      // One read per repository, filed under the project (its name says which repository when it has several).
      projects: remote.flatMap((project) => (project.github_repos || []).map((repo) => ({ ...project, github_repo: repo, name: project.github_repos.length > 1 ? `${project.name} (${repo})` : project.name }))),
      scopeOf: (project) => `github:${project.github_repo}`,
      read: (project) => readWithCredentials(credentialsFor(project, 'github', credentials),
        async (token, credential) => fetchRepoIssues(project.github_repo, {
          token, fetch, assignee: project.assigned_only ? (await identify('github', credential, fetch)).login : null
        }), { what: `GitHub ${project.github_repo}` }),
      now, partial, observe
    }),
    clickup: () => syncRemote(store, 'clickup', {
      projects: remote.filter((project) => project.clickup_targets?.length),
      // One scope per project: its lists, folders and spaces are read together, so a task in two of them counts once.
      scopeOf: (project) => `clickup:project:${project.id}`,
      read: async (project) => {
        const { targets, tasks } = await readWithCredentials(credentialsFor(project, 'clickup', credentials),
          async (token, credential) => fetchTargetTasks(project.clickup_targets, {
            token, fetch, assignee: project.assigned_only ? (await identify('clickup', credential, fetch)).id : null
          }), { what: `ClickUp for ${project.name}` });
        if (targets.some((target, index) => target.name !== project.clickup_targets[index]?.name || target.url !== project.clickup_targets[index]?.url)) {
          await store.updateProject(project.id, { clickup_targets: targets });
        }
        return tasks;
      },
      now, partial, observe
    }),
    jira: () => syncRemote(store, 'jira', {
      projects: remote.filter((project) => project.jira_targets?.length),
      scopeOf: (project) => `jira:project:${project.id}`,
      read: async (project) => {
        const { targets, tasks } = await readWithCredentials(credentialsFor(project, 'jira', credentials),
          (token) => fetchJiraIssues(project.jira_targets, { token, fetch, assignedToMe: project.assigned_only }), { what: `Jira for ${project.name}` });
        if (targets.some((target, index) => target.name !== project.jira_targets[index]?.name || target.url !== project.jira_targets[index]?.url)) {
          await store.updateProject(project.id, { jira_targets: targets });
        }
        return tasks;
      },
      now, partial, observe
    }),
    linear: async () => {
      // Best effort: a client's color follows its initiative's, but a failure to read it never fails the sync.
      if (!partial) {
        try {
          const linear = remote.length ? credentials.linear : (await loadCredentials(store, settings, { fetch })).linear;
          await refreshInitiativeColors(store, linear, { fetch });
        } catch { /* the colors stay as they were */ }
      }
      return syncRemote(store, 'linear', {
        projects: remote.filter((project) => project.linear_targets?.length),
        scopeOf: (project) => `linear:project:${project.id}`,
        read: async (project) => {
          const { targets, tasks } = await readWithCredentials(credentialsFor(project, 'linear', credentials),
            (token) => fetchLinearIssues(project.linear_targets, { token, fetch, assignedToMe: project.assigned_only }), { what: `Linear for ${project.name}` });
          if (targets.some((target, index) => target.name !== project.linear_targets[index]?.name || target.url !== project.linear_targets[index]?.url)) {
            await store.updateProject(project.id, { linear_targets: targets });
          }
          return tasks;
        },
        now, partial, observe
      });
    }
  };
  for (const source of sources) {
    if (!jobs[source]) continue;
    if (!partial) await store.syncStarted(source);
    const began = performance.now();
    requests.delete(source);
    try {
      const { count, message } = await jobs[source]();
      logTiming(source, { partial, count, requests: requests.get(source) || 0, began });
      if (!partial) await store.syncFinished(source, { ok: true, count, message, rate: rates.get(source) });
      results[source] = { ok: true, count, message };
    } catch (error) {
      logTiming(source, { partial, count: error.count || 0, requests: requests.get(source) || 0, began, failed: true });
      if (!partial) await store.syncFinished(source, { ok: false, count: error.count || 0, message: error.message, rate: rates.get(source) });
      results[source] = { ok: false, count: error.count || 0, message: error.message };
    }
  }
  // Pull requests that name a task go with it, whichever source each came from.
  await linkPullRequests(store).catch(() => {});
  return results;
}
