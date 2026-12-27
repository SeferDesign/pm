// What the Tasks page filters and sorts open tasks by besides client, source, state and text (SDC-229), and the saved views that keep a
// choice of them under a name. One place, so the database, the in-memory test store and the saved-view check say the same thing.

/** When a task is due: `overdue` (before today), `today`, `week` (today to the end of the week, Sunday), or `none` (no due date). */
export const dueFilters = ['overdue', 'today', 'week', 'none'];
/** How important a task is. `medium` takes ClickUp's "normal"; `none` is a task with no priority (or one pm does not know). */
export const priorityFilters = ['urgent', 'high', 'medium', 'low', 'none'];
/** What the list can be put in order by: soonest due, most recently updated at its source, most important, or by title. */
export const taskSorts = ['due', 'updated', 'priority', 'title'];

const day = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (value, count) => new Date(Date.parse(`${value}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
/** The Sunday that ends the week (Monday first) a day is in. */
export const endOfWeek = (value) => addDays(value, 6 - ((new Date(`${value}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The levels in order, most important first, with what each source calls it. */
const levels = { urgent: ['urgent'], high: ['high'], medium: ['medium', 'normal'], low: ['low'] };
const known = Object.values(levels).flat();

/** The level a task's priority is at: `urgent`, `high`, `medium`, `low` or `none`. */
export function priorityLevelOf(priority) {
  const text = String(priority ?? '').toLowerCase();
  return Object.keys(levels).find((level) => levels[level].includes(text)) ?? 'none';
}
/** 0 urgent … 3 low, 4 none: the order the priority sort uses. */
export const priorityRank = (priority) => ['urgent', 'high', 'medium', 'low', 'none'].indexOf(priorityLevelOf(priority));

/** Whether a day (`YYYY-MM-DD`) is one this can use. */
export const isDay = (value) => day.test(String(value ?? ''));

/** The SQL a due filter adds (to `where`/`values`). `today` is a day; days before `lateBefore` are overdue (see planning/time.js). */
export function dueSql(due, today, lateBefore = today) {
  if (due === 'none') return { sql: 't.due_date IS NULL', values: [] };
  if (due === 'overdue') return { sql: 't.due_date < ?', values: [lateBefore] };
  if (due === 'today') return { sql: 't.due_date >= ? AND t.due_date <= ?', values: [lateBefore, today] };
  return { sql: 't.due_date >= ? AND t.due_date <= ?', values: [lateBefore, endOfWeek(today)] };
}
/** Whether a presented task passes a due filter (the in-memory store's version of `dueSql`). */
export function dueMatches(task, due, today, lateBefore = today) {
  const at = task.due_date ? String(task.due_date).slice(0, 10) : null;
  if (due === 'none') return !at;
  if (!at) return false;
  return due === 'overdue' ? at < lateBefore : at >= lateBefore && at <= (due === 'today' ? today : endOfWeek(today));
}

/** The SQL a priority filter adds. */
export function prioritySql(level) {
  if (level === 'none') return { sql: `(t.priority IS NULL OR LOWER(t.priority) NOT IN (${known.map(() => '?').join(', ')}))`, values: known };
  return { sql: `LOWER(t.priority) IN (${levels[level].map(() => '?').join(', ')})`, values: levels[level] };
}

const priorityOrder = "CASE LOWER(t.priority) WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'normal' THEN 2 WHEN 'low' THEN 3 ELSE 4 END";
/** The ORDER BY for a sort (ties fall back to the newest). `activity` is the SQL for when a task last saw activity. */
export function sortSql(sort, activity) {
  const newest = `${activity} DESC, t.id DESC`;
  if (sort === 'due') return `ORDER BY t.due_date IS NULL, t.due_date, ${newest}`;
  if (sort === 'updated') return `ORDER BY ${newest}`;
  if (sort === 'priority') return `ORDER BY ${priorityOrder}, t.due_date IS NULL, t.due_date, ${newest}`;
  return `ORDER BY t.title, t.id`;
}
/** The in-memory store's version of `sortSql`. */
export function sortTasks(tasks, sort) {
  const when = (task) => Date.parse(task.source_updated_at ?? task.source_created_at ?? task.created_at ?? '') || 0;
  const due = (a, b) => (a.due_date ? 0 : 1) - (b.due_date ? 0 : 1) || String(a.due_date ?? '').localeCompare(String(b.due_date ?? ''));
  const newest = (a, b) => when(b) - when(a) || b.id - a.id;
  const by = { due: (a, b) => due(a, b) || newest(a, b), updated: newest, priority: (a, b) => priorityRank(a.priority) - priorityRank(b.priority) || due(a, b) || newest(a, b), title: (a, b) => String(a.title).localeCompare(String(b.title)) || a.id - b.id }[sort];
  return by ? [...tasks].sort(by) : tasks;
}

// ----------------------------------------------------------------------------------------------------- saved views

/** What a saved view keeps of a Tasks page: the same names as the page's own query, all text. */
export const viewFilterKeys = ['q', 'client', 'project', 'source', 'state', 'focus', 'stale', 'due', 'priority', 'assignee', 'unplanned', 'sort'];
export const maxSavedViews = 50;
export const maxViewName = 60;

/** The filters of a view as they are kept: known keys only, each a short non-empty text. */
export function cleanViewFilters(filters) {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) return null;
  return Object.fromEntries(viewFilterKeys.map((key) => [key, typeof filters[key] === 'string' ? filters[key].trim().slice(0, 200) : '']).filter(([, value]) => value));
}

/**
 * The saved views a person sent (a list of `{ id?, name, filters, hide_when_empty? }`), checked and cleaned: each has a name, an id (made
 * here when it has none) and its filters; names are unique, ignoring case. `hide_when_empty` leaves a view out of the sidebar while it lists
 * no task, and is kept only when true. Returns the list, or a message saying what is wrong.
 */
export function cleanSavedViews(list, makeId) {
  if (!Array.isArray(list)) return { error: 'saved_views must be a list of views, each with a name and filters' };
  if (list.length > maxSavedViews) return { error: `Keep to ${maxSavedViews} saved views` };
  const views = [];
  for (const item of list) {
    const name = typeof item?.name === 'string' ? item.name.trim().replace(/\s+/g, ' ') : '';
    const filters = cleanViewFilters(item?.filters);
    if (!name || name.length > maxViewName || !filters) return { error: `Each saved view needs a name of up to ${maxViewName} characters and filters` };
    if (filters.due && !dueFilters.includes(filters.due)) return { error: `due must be one of ${dueFilters.join(', ')}` };
    if (filters.priority && !priorityFilters.includes(filters.priority)) return { error: `priority must be one of ${priorityFilters.join(', ')}` };
    if (filters.sort && !taskSorts.includes(filters.sort)) return { error: `sort must be one of ${taskSorts.join(', ')}` };
    if (views.some((view) => view.name.toLowerCase() === name.toLowerCase())) return { error: `There is already a view called ${name}` };
    const id = typeof item.id === 'string' && /^[a-z0-9-]{1,40}$/i.test(item.id) && !views.some((view) => view.id === item.id) ? item.id : makeId();
    if (item.hide_when_empty !== undefined && typeof item.hide_when_empty !== 'boolean') return { error: 'hide_when_empty must be true or false' };
    views.push({ id, name, filters, ...(item.hide_when_empty && { hide_when_empty: true }) });
  }
  return { views };
}
