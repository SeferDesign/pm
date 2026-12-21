// Ties a pull request to the task it is for, so a task shows its PR and the PR is not listed as a second task.
//
// Branch names and the agent prompt put the task's reference in the PR (CU-86bd8kgme, ENG-123, or "Fixes #12"), so
// matching is by text: the PR's title and description, against the open tasks of the same client.

const clickupPattern = /\bCU-([a-z0-9]+)\b/gi;
const linearPattern = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g;
const githubPattern = /(?:^|[^\w/])#(\d+)\b/g;

/** The references in a text, by source: ClickUp ids, Linear identifiers, GitHub issue numbers. */
export function referencesIn(text) {
  const found = { clickup: new Set(), linear: new Set(), github: new Set() };
  for (const match of String(text || '').matchAll(clickupPattern)) found.clickup.add(match[1].toLowerCase());
  for (const match of String(text || '').matchAll(linearPattern)) found.linear.add(match[1].toUpperCase());
  for (const match of String(text || '').matchAll(githubPattern)) found.github.add(match[1]);
  return found;
}

/**
 * For each open pull request, the external_key of the task it names (or null). `tasks` are open tasks, pull requests
 * among them. ClickUp and Linear references win over a GitHub issue number, since an issue number is the weakest hint.
 */
export function matchPullRequests(tasks) {
  const open = tasks.filter((task) => task.state !== 'done');
  const clickup = new Map();
  const linear = new Map();
  const issues = new Map();
  for (const task of open.filter((item) => item.kind !== 'pr')) {
    const scope = `${task.client_id}:`;
    if (task.source === 'clickup') clickup.set(scope + String(task.external_id).toLowerCase(), task);
    else if (task.source === 'linear' || task.source === 'jira' || task.source === 'pm') linear.set(scope + String(task.external_id).toUpperCase(), task);
    else if (task.source === 'github') issues.set(scope + task.external_id, task);
  }
  const matches = new Map();
  for (const pr of open.filter((item) => item.kind === 'pr')) {
    const scope = `${pr.client_id}:`;
    const references = referencesIn(`${pr.title}\n${pr.body || ''}`);
    const repo = String(pr.external_id).split('#')[0];
    const target = [...references.clickup].map((id) => clickup.get(scope + id)).find(Boolean)
      || [...references.linear].map((id) => linear.get(scope + id)).find(Boolean)
      || [...references.github].map((number) => issues.get(`${scope}${repo}#${number}`)).find(Boolean);
    matches.set(pr.id, target?.external_key || null);
  }
  return matches;
}

/** Reads the open tasks, matches pull requests to the tasks they name, and saves what changed. */
export async function linkPullRequests(store) {
  const tasks = await store.linkableTasks();
  const matches = matchPullRequests(tasks);
  return store.setClosesKeys(matches, new Map(tasks.map((task) => [task.id, task.closes_key])));
}
