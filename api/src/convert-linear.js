// Moving a project's Linear tasks into pm (SDC-288, docs/decoupling-linear.md). `planConversion` is the dry run: nothing changes. `convertProject`
// turns the tasks pm holds for the project into tasks of pm (the store does it in one step, keeping each row, its id and its number), and the
// project stops following Linear. `undoProjectConversion` puts it all back. Only Linear's *reads* happen here (the highest number each team used,
// so the numbers pm hands out next are new); changing Linear is convert-linear-state.js's, after the conversion is saved.
import { credentialsFor, readWithCredentials } from './accounts.js';
import { externalKey } from './db/store.js';
import { removeCopiedComments } from './convert-linear-content.js';
import { restoreIssueStates } from './convert-linear-state.js';
import { deriveTaskKey, nativeSource, normalizeTaskKey, numberOfIdentifier } from './native.js';
import { linearQuery } from './sources/linear.js';
import { waitForSync } from './sync.js';
import { fail } from './routes/inputs.js';

export const linearScopeOf = (project) => `linear:project:${project.id}`;
export const pmScopeOf = (project) => `${nativeSource}:project:${project.id}`;
const prefixOf = (identifier) => String(identifier ?? '').toUpperCase().match(/^([A-Z][A-Z0-9]{1,9})-\d+$/)?.[1] ?? null;
const hasPicture = (task) => /uploads\.linear\.app/i.test(String(task.body ?? ''));

/** The keys of the teams a project's targets follow: a team by its key, a project by the teams it belongs to. */
async function teamKeysOf(targets, { token, fetch }) {
  const keys = new Set();
  for (const target of targets) {
    if (target.kind === 'team') keys.add(String(target.id).toUpperCase());
    else {
      const data = await linearQuery('query($id: String!) { projects(filter: { slugId: { eq: $id } }) { nodes { teams { nodes { key } } } } }', { id: String(target.id) }, { token, fetch, what: 'Linear' });
      for (const team of data.projects?.nodes?.[0]?.teams?.nodes ?? []) keys.add(String(team.key).toUpperCase());
    }
  }
  return [...keys];
}

/** The highest number Linear has handed out for each of these team keys (archived issues count): one small query per team. */
export async function linearHighestNumbers(keys, { token, fetch }) {
  const highest = {};
  for (const key of keys) {
    const data = await linearQuery('query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { key issues(first: 1, includeArchived: true, orderBy: createdAt) { nodes { number } } } } }', { key }, { token, fetch, what: 'Linear' });
    const team = data.teams?.nodes?.[0];
    if (team) highest[key] = Number(team.issues?.nodes?.[0]?.number ?? 0);
  }
  return highest;
}

/**
 * The dry run: what converting the project would do, and what stops it. `ready` is false while anything does (the project follows no Linear
 * teams, Linear cannot be asked what numbers it used, or a task of pm already has the identifier of one that would move in).
 */
export async function planConversion(store, project, { credentials, fetch }) {
  const problems = [];
  const targets = project.linear_targets ?? [];
  if (!targets.length) fail(409, `${project.name} does not follow Linear, so there is nothing to move to pm`);
  const tasks = [...(await store.scopeTasks(linearScopeOf(project))).values()].filter((task) => task.source === 'linear');
  const held = new Map();
  for (const task of tasks) {
    const prefix = prefixOf(task.external_id);
    if (prefix) held.set(prefix, Math.max(held.get(prefix) ?? 0, numberOfIdentifier(prefix, task.external_id)));
  }

  let linear = {};
  let linearError = null;
  try {
    linear = await readWithCredentials(credentialsFor(project, 'linear', credentials), async (token) => {
      const keys = [...new Set([...await teamKeysOf(targets, { token, fetch }), ...held.keys()])];
      return linearHighestNumbers(keys, { token, fetch });
    }, { what: 'Linear' });
  } catch (error) {
    linearError = error.message;
    problems.push(`Linear could not be asked which numbers it has used (${error.message}). Numbers could repeat, so nothing moves until it answers.`);
  }

  const teams = [...new Set([...Object.keys(linear), ...held.keys()])].sort().map((key) => ({ key, highest: Math.max(linear[key] ?? 0, held.get(key) ?? 0), linear: linear[key] ?? null, held: held.get(key) ?? 0 }));
  const dominant = [...held.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? teams[0]?.key ?? null;
  const current = normalizeTaskKey(project.task_key);
  const taskKey = current ?? dominant ?? deriveTaskKey(project.name);

  const clashes = [...await store.heldExternalIds(nativeSource, tasks.map((task) => task.external_id))];
  if (clashes.length) problems.push(`pm already has tasks with the identifiers ${clashes.slice(0, 5).join(', ')}${clashes.length > 5 ? '…' : ''}, so they cannot move in. Delete or renumber them first.`);

  const links = await store.taskLinksTo(tasks.map((task) => externalKey('linear', task.external_id)));
  return {
    project: { id: project.id, name: project.name, slug: project.slug },
    following: targets,
    tasks: {
      total: tasks.length,
      open: tasks.filter((task) => task.state !== 'done').length,
      done: tasks.filter((task) => task.state === 'done').length,
      with_comments: tasks.filter((task) => task.last_comment_at).length,
      with_pictures: tasks.filter(hasPicture).length
    },
    teams,
    task_key: { current, next: taskKey },
    relinked: { subtasks: links.filter((link) => link.parent_key).length, pull_requests: links.filter((link) => link.closes_key).length },
    linear: { checked: !linearError, error: linearError },
    problems,
    ready: problems.length === 0 && tasks.length > 0,
    empty: tasks.length === 0
  };
}

/** Converts the project (see the file's note). The record it returns is what the project's page offers to undo. */
export async function convertProject(store, project, { credentials, fetch }) {
  await waitForSync();
  const plan = await planConversion(store, project, { credentials, fetch });
  if (plan.empty) fail(409, `pm holds no Linear tasks for ${project.name}. Sync it first, then try again`);
  if (!plan.ready) fail(409, plan.problems[0]);
  const counters = Object.fromEntries(plan.teams.map((team) => [team.key, team.highest]));
  // Linear was read slowly above: a sync that began meanwhile would read the project while it still follows Linear, so it is waited for once more just before the commit.
  await waitForSync();
  // New tasks of the project are numbered with its key; a key that is not a team's own still starts above the highest of that name.
  counters[plan.task_key.next] = Math.max(counters[plan.task_key.next] ?? 0, 0);
  return store.convertProjectToPm(project.id, {
    fromScope: linearScopeOf(project),
    toScope: pmScopeOf(project),
    taskKey: plan.task_key.next,
    counters,
    previous: { linear_targets: project.linear_targets ?? [], linear_account_id: project.linear_account_id ?? null, task_key: project.task_key ?? null },
    summary: { tasks: plan.tasks, teams: plan.teams, relinked: plan.relinked }
  });
}

/**
 * Puts a conversion back as it was. Only the newest conversion of a project can be undone, and only once. Issues moved to "Moved to pm" go back
 * to the state they were in; one Linear will not take back does not stop the undo, and is listed in `restore_failed`.
 */
export async function undoProjectConversion(store, project, { credentials, fetch }) {
  const latest = await store.latestConversion(project.id);
  if (!latest || latest.status !== 'converted') fail(409, `${project.name} has no conversion to undo`);
  const restoreFailed = await restoreIssueStates(store, project, latest, { credentials, fetch });
  await removeCopiedComments(store, latest);
  return { ...(await store.undoConversion(latest.id)), restore_failed: restoreFailed };
}
