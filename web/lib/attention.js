// Needs Me's filters (SDC-281): what to show of the sections the API answered, narrowed by why it is there, its client, its project or its source.

/** The filters a page asked for, from its query string: only the ones that have a value. */
export const attentionFilters = (params = {}) => Object.fromEntries(['reason', 'client', 'project', 'source'].map((key) => [key, String(params[key] || '')]).filter(([, value]) => value));

/** Where an item comes from: a task's source, a review request's (GitHub), a mention's. Email has none. */
const sourceOf = (item) => item.task?.source ?? (item.request ? 'github' : item.mention?.source ?? null);

/** Whether an item passes the client, project and source filters. A review request, mention or email belongs to no client or project, so those two filters leave it out. */
function matches(item, { client, project, source }) {
  if (client && item.task?.client_slug !== client) return false;
  if (project && String(item.task?.project_id ?? '') !== project) return false;
  if (source && sourceOf(item) !== source) return false;
  return true;
}

/** The tasks the AI is working on that pass the same filters. A "why it needs you" filter leaves them all out: nothing is asked of you. */
export const filterWorking = (working = [], filters = {}) => (filters.reason ? [] : working.filter((item) => matches(item, filters)));

/** The sections with only the items that pass, and a section left with none dropped. `reason` is a section's key. */
export function filterAttention(sections, filters = {}) {
  return sections
    .filter((section) => !filters.reason || section.key === filters.reason)
    .map((section) => ({ ...section, items: section.items.filter((item) => matches(item, filters)) }))
    .filter((section) => section.items.length);
}

/**
 * What the filters can offer, from what is on the page now (a client with nothing waiting is not a choice): reasons (the sections), clients,
 * projects and sources, each `{ value, label, color? }` with the number of items. The first of each kind is in the order it is met.
 */
export function attentionChoices(sections) {
  const reasons = [];
  const clients = new Map();
  const projects = new Map();
  const sources = new Map();
  const count = (map, value, label, color) => {
    const found = map.get(value) || { value, label, color, count: 0 };
    found.count += 1;
    map.set(value, found);
  };
  for (const section of sections) {
    reasons.push({ value: section.key, label: section.title, count: section.items.length });
    for (const item of section.items) {
      const task = item.task;
      if (task?.client_slug) count(clients, task.client_slug, task.client_name || task.client_slug, task.client_color);
      if (task?.project_id) count(projects, String(task.project_id), task.project_name || `Project ${task.project_id}`, task.client_color);
      const source = sourceOf(item);
      if (source) count(sources, source, source);
    }
  }
  const byLabel = (left, right) => left.label.localeCompare(right.label);
  return { reasons, clients: [...clients.values()].sort(byLabel), projects: [...projects.values()].sort(byLabel), sources: [...sources.values()].sort(byLabel) };
}
