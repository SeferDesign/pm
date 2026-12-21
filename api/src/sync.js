// Reads every source and brings the tasks table up to date. Each source (and each repository or list within one) is
// refreshed on its own: a failure keeps that part's previous tasks and is reported, and never wipes anything.
import { fetchRepoIssues } from './sources/github.js';
import { fetchTargetTasks } from './sources/clickup.js';
import { fetchLinearIssues } from './sources/linear.js';
import { listLinearInitiatives } from './directory.js';
import { fetchJiraIssues } from './sources/jira.js';
import { fetchBitbucketRepo } from './sources/bitbucket.js';
import { limiter } from './sources/limits.js';
import { markMine } from './sources/comments.js';
import { sqlTime } from './db/store.js';
import { linkPullRequests } from './links.js';
import { observeTask } from './notifications/observe.js';
import { isOwnPullRequest } from './notifications/detect.js';
import { arrivedOnYourList, findAssigner } from './assignments.js';
import { watchRateLimits } from './sync-health.js';
import { credentialsFor, identify, loadCredentials, readWithCredentials } from './accounts.js';

// What a sync can refresh: where tasks come from.
export const sourceNames = ['github', 'clickup', 'linear', 'jira', 'bitbucket'];
/** Where a task can be from: a source that is read, or pm itself (native.js), which nothing reads. */
export const taskSources = [...sourceNames, 'pm'];

/**
 * What to refresh after a write to one task: its source, and only the project it is in (and any it moved to), since the write has
 * already changed pm's own row. Reading the whole source would re-read every repository and list to confirm one task.
 */
export const refreshOf = (task, ...moreProjectIds) => ({
  sources: [task.source],
  projectIds: task.project_id ? [task.project_id, ...moreProjectIds] : null
});

export function syncSettings(env = process.env) {
  return {
    githubToken: env.GITHUB_TOKEN || null,
    clickupToken: env.CLICKUP_API_TOKEN || null,
    linearToken: env.LINEAR_API_KEY || null,
    tokenKey: env.TOKEN_ENCRYPTION_KEY || null
  };
}

/** Who the account reading a source is, to tell your own comments from others'. Trouble asking leaves it unknown (every comment is then someone else's). */
const whoIs = (provider, credential, fetch) => identify(provider, credential, fetch).catch(() => null);

// How many projects of one source are read at once. The reads are what takes the time; the answers are saved one project at a time, in order.
const readsAtOnce = { github: 4, clickup: 2, linear: 3, jira: 3, bitbucket: 3 };

/** A source may rename or re-link what a project follows (a list, a team); the names and links pm shows are brought up to date, and nothing is written when they already match. */
async function keepTargetsFresh(store, project, field, targets) {
  const held = project[field] || [];
  if (targets.some((target, index) => target.name !== held[index]?.name || target.url !== held[index]?.url)) {
    await store.updateProject(project.id, { [field]: targets });
  }
}

async function syncRemote(store, source, { projects, read, scopeOf, now, partial = false, observe = null }) {
  const seenAt = sqlTime(now);
  const errors = [];
  const liveScopes = [];
  let count = 0;
  const wanted = projects.map((project) => ({ project, scope: scopeOf(project) })).filter(({ scope }) => scope);
  // Every project's read starts at once (a few at a time), so the slow ones overlap; a failure is kept with its project, not thrown.
  const gate = limiter(readsAtOnce[source] || 3);
  const reads = wanted.map(({ project }) => gate(() => read(project)).then((tasks) => ({ tasks }), (error) => ({ error })));
  for (const [index, { project, scope }] of wanted.entries()) {
    liveScopes.push(scope);
    try {
      const { tasks, error: readError } = await reads[index];
      if (readError) throw readError;
      // What the source says about the project's timeline (a milestone, a target date) is kept with the scope it was read from.
      if (tasks.timeline) await store.replaceSourceMarks(project.id, source, scope, tasks.timeline);
      // A project's first read is not news: its tasks are not "new", they are just new to pm.
      // What the scope holds is read once, so a task that has not changed is neither looked up nor written on its own.
      const known = await store.scopeTasks(scope);
      const quiet = known.size === 0;
      const unchanged = [];
      for (const task of tasks) {
        const full = { ...task, client_id: project.client_id, project_id: project.id, source, scope, seen_at: seenAt };
        const change = await store.upsertTask(full, { quiet, known });
        if (change?.unchanged) unchanged.push(change.id);
        // What this change to the task means for someone (checks, a review, a new assignment). Telling them never fails the sync.
        if (!quiet && change && observe) await observe({ task: full, change, project }).catch(() => {});
      }
      // The ones left alone were seen too: said once, before what was not seen is retired.
      await store.touchTasks(unchanged, seenAt);
      // What left the list stays as done for a month, so "what did I finish" has an answer.
      await store.retireStaleTasks(scope, seenAt);
      count += tasks.length;
      // A read that worked but could not get everything (a note) is kept with the scope, so Sources can say what is missing.
      await store.syncScopeResult(scope, { source, projectId: project.id, name: project.name, ok: true, count: tasks.length, message: tasks.note || null });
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
  const tied = (await store.listClients({ status: 'all' })).filter((client) => client.linear_initiative?.id);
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

/** Resolves when no refresh is in progress (a conversion to pm waits for it, so a refresh that has already read Linear cannot bring a task back). */
export const waitForSync = () => (running ? running.catch(() => {}) : Promise.resolve());

/** Refreshes the named sources (all by default). Concurrent calls share one run. */
export function runSync(store, options = {}) {
  // Tasks that live in pm (native.js) have nothing to read: a refresh that names only them has nothing to do.
  if (Array.isArray(options.sources) && !options.sources.some((source) => sourceNames.includes(source))) return Promise.resolve({});
  // A refresh of chosen projects (from a webhook) waits for the run in progress rather than being lost to it.
  if (running && !options.projectIds) return running;
  const started = running ? running.catch(() => {}).then(() => runSyncNow(store, options)) : runSyncNow(store, options);
  const tracked = started.finally(() => { if (running === tracked) running = null; });
  running = tracked;
  return tracked;
}

/** `sync github: 41 tasks, 7 requests, 2.4 s` for each source read, when SYNC_TIMING=1: the numbers to look at before making a sync cheaper. */
function logTiming(source, { partial, count, requests, unchanged = 0, began, failed = false }) {
  if (process.env.SYNC_TIMING !== '1') return;
  console.info(`sync ${source}${partial ? ' (some projects)' : ''}: ${count} tasks, ${requests} requests${unchanged ? ` (${unchanged} not modified)` : ''}, ${((performance.now() - began) / 1000).toFixed(1)} s${failed ? ', failed' : ''}`);
}

async function runSyncNow(store, { sources = sourceNames, projectIds = null, settings = syncSettings(), fetch: baseFetch = globalThis.fetch, now = new Date() } = {}) {
  const results = {};
  const partial = Array.isArray(projectIds);
  // The API allowance each source reports while it is read, noted for the sources page.
  const rates = new Map();
  // How many requests each source took this sync, for the timing line (SYNC_TIMING=1).
  const requests = new Map();
  // And how many of them a source answered "nothing changed" (304), which sends nothing and is not counted against GitHub's allowance.
  const notModified = new Map();
  const fetch = watchRateLimits(baseFetch, rates, requests, notModified);
  const remote = (await store.projectsWithRemoteSources()).filter((project) => !partial || projectIds.includes(project.id));
  const credentials = remote.length ? await loadCredentials(store, settings, { fetch }) : { github: [], clickup: [], linear: [], jira: [], bitbucket: [] };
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
    github: () => syncRemote(store, 'github', {
      // One read per repository, filed under the project (its name says which repository when it has several).
      projects: remote.flatMap((project) => (project.github_repos || []).map((repo) => ({ ...project, github_repo: repo, name: project.github_repos.length > 1 ? `${project.name} (${repo})` : project.name }))),
      scopeOf: (project) => `github:${project.github_repo}`,
      read: (project) => readWithCredentials(credentialsFor(project, 'github', credentials),
        async (token, credential) => markMine(await fetchRepoIssues(project.github_repo, {
          token, fetch, assignee: project.assigned_only ? (await identify('github', credential, fetch)).login : null
        }), () => whoIs('github', credential, fetch)), { what: `GitHub ${project.github_repo}` }),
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
        await keepTargetsFresh(store, project, 'clickup_targets', targets);
        return tasks;
      },
      now, partial, observe
    }),
    jira: () => syncRemote(store, 'jira', {
      projects: remote.filter((project) => project.jira_targets?.length),
      scopeOf: (project) => `jira:project:${project.id}`,
      read: async (project) => {
        const { targets, tasks } = await readWithCredentials(credentialsFor(project, 'jira', credentials),
          async (token, credential) => {
            const found = await fetchJiraIssues(project.jira_targets, { token, fetch, assignedToMe: project.assigned_only });
            await markMine(found.tasks, () => whoIs('jira', credential, fetch));
            return found;
          }, { what: `Jira for ${project.name}` });
        await keepTargetsFresh(store, project, 'jira_targets', targets);
        return tasks;
      },
      now, partial, observe
    }),
    bitbucket: () => syncRemote(store, 'bitbucket', {
      // One read per repository, like GitHub: pull requests and issues together.
      projects: remote.flatMap((project) => (project.bitbucket_repos || []).map((repo) => ({ ...project, bitbucket_repo: repo, name: project.bitbucket_repos.length > 1 ? `${project.name} (${repo})` : project.name }))),
      scopeOf: (project) => `bitbucket:${project.bitbucket_repo}`,
      read: (project) => readWithCredentials(credentialsFor(project, 'bitbucket', credentials),
        async (token, credential) => fetchBitbucketRepo(project.bitbucket_repo, {
          token, fetch, me: project.assigned_only ? await identify('bitbucket', credential, fetch) : null
        }), { what: `Bitbucket ${project.bitbucket_repo}` }),
      now, partial, observe
    }),
    linear: async () => {
      // Best effort: a client's color follows its initiative's, but a failure to read it never fails the sync. It is read alongside the issues.
      const colors = partial ? null : (async () => {
        try {
          const linear = remote.length ? credentials.linear : (await loadCredentials(store, settings, { fetch })).linear;
          await refreshInitiativeColors(store, linear, { fetch });
        } catch { /* the colors stay as they were */ }
      })();
      try {
        return await syncRemote(store, 'linear', {
          projects: remote.filter((project) => project.linear_targets?.length),
          scopeOf: (project) => `linear:project:${project.id}`,
          read: async (project) => {
            const { targets, tasks, timeline } = await readWithCredentials(credentialsFor(project, 'linear', credentials),
              async (token, credential) => {
                const found = await fetchLinearIssues(project.linear_targets, { token, fetch, assignedToMe: project.assigned_only });
                await markMine(found.tasks, () => whoIs('linear', credential, fetch));
                return found;
              }, { what: `Linear for ${project.name}` });
            await keepTargetsFresh(store, project, 'linear_targets', targets);
            tasks.timeline = timeline;
            return tasks;
          },
          now, partial, observe
        });
      } finally {
        await colors;
      }
    }
  };
  // The sources are different services, so they are read at the same time; the results keep the order they were asked in.
  const names = sources.filter((source) => jobs[source]);
  for (const source of names) results[source] = null;
  await Promise.all(names.map(async (source) => {
    if (!partial) await store.syncStarted(source);
    const began = performance.now();
    try {
      const { count, message } = await jobs[source]();
      logTiming(source, { partial, count, requests: requests.get(source) || 0, unchanged: notModified.get(source) || 0, began });
      if (!partial) await store.syncFinished(source, { ok: true, count, message, rate: rates.get(source) });
      results[source] = { ok: true, count, message };
    } catch (error) {
      logTiming(source, { partial, count: error.count || 0, requests: requests.get(source) || 0, unchanged: notModified.get(source) || 0, began, failed: true });
      if (!partial) await store.syncFinished(source, { ok: false, count: error.count || 0, message: error.message, rate: rates.get(source) });
      results[source] = { ok: false, count: error.count || 0, message: error.message };
    }
  }));
  // Pull requests that name a task go with it, whichever source each came from.
  await linkPullRequests(store).catch(() => {});
  return results;
}
