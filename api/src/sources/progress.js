// How far along a task is by what it is made of, as each source counts it: sub-issues (GitHub, Linear), checklist items (ClickUp) or
// subtasks (Jira). pm keeps the source's own count, `children_done` of `children_total`, and only where the source's answer is complete:
// a count it could not finish (more children than one read holds) is left out rather than shown wrong.

/** `{ children_done, children_total }` for these counts, or nulls when there is nothing to count. */
export function childProgress(done, total) {
  const all = Number(total);
  if (!Number.isFinite(all) || all <= 0) return { children_done: null, children_total: null };
  return { children_done: Math.min(Math.max(Number(done) || 0, 0), all), children_total: all };
}

/** GitHub's REST `sub_issues_summary: { total, completed }`. */
export const githubProgress = (issue) => childProgress(issue?.sub_issues_summary?.completed, issue?.sub_issues_summary?.total);

/** Linear's `children(first: N) { nodes { state { type } } pageInfo { hasNextPage } }`: complete only when the first page held them all. */
export function linearProgress(issue) {
  const children = issue?.children;
  if (!children || children.pageInfo?.hasNextPage) return childProgress(0, 0);
  const nodes = children.nodes || [];
  return childProgress(nodes.filter((node) => ['completed', 'canceled'].includes(node.state?.type)).length, nodes.length);
}

/** ClickUp's `checklists: [{ items: [{ resolved }] }]`: every item of every checklist; nothing when the answer carries no items. */
export function clickupProgress(task) {
  const items = (Array.isArray(task?.checklists) ? task.checklists : []).flatMap((list) => (Array.isArray(list?.items) ? list.items : []));
  return childProgress(items.filter((item) => item.resolved).length, items.length);
}

/** Jira's `subtasks: [{ fields: { status: { statusCategory: { key } } } }]`: every subtask, done ones included. */
export function jiraProgress(fields) {
  const subtasks = Array.isArray(fields?.subtasks) ? fields.subtasks : [];
  return childProgress(subtasks.filter((item) => item.fields?.status?.statusCategory?.key === 'done').length, subtasks.length);
}
