/**
 * What the search palette offers besides search results: obvious actions, the app's pages once you type a name, and, before
 * you type, what needs you now (the Mac launcher's lists, from the same data).
 */
import { bucketTasks } from './schedule.js';
import { workflowItems } from './workflows.js';

export const pages = [
  ['Today', '/'], ['Needs Me', '/attention'], ['In Progress', '/in-progress'], ['Upcoming', '/upcoming'], ['Plan', '/plan'], ['Week', '/week'], ['Tasks', '/tasks'], ['Views', '/tasks/views'], ['Projects', '/projects'],
  ['Clients', '/clients'], ['Notes', '/notes'], ['Agent Runs', '/agents'], ['Usage', '/usage'],
  ['Sources', '/connections/sources']
];

// Commands are found by what they do as well as by name (`calendar` finds Plan my day), as in the launcher.
const commands = [
  { key: 'sync', label: 'Sync all sources', action: 'sync', words: 'refresh update pull fetch' },
  { key: 'plan-day', label: 'Plan my day', href: '/plan', words: 'agenda calendar schedule today' },
  { key: 'decide', label: 'Decide what Needs Me', href: '/attention?decide', words: 'decision mode needs me attention triage inbox snooze done' },
  { key: 'waiting', label: 'Waiting on Others', href: '/tasks?state=waiting', words: 'client follow up with hold blocked' },
  { key: 'wrapup', label: 'End of Day', href: '/#end-of-day', words: 'end evening close carry over tomorrow shutdown done' },
  { key: 'week', label: 'Week', href: '/week', words: 'start of week review weekly monday kickoff week ahead overbooked retainer follow up due summary slipped done last' },
  { key: 'new-note', label: 'Notes', href: '/notes', words: 'new note write meeting' },
  { key: 'settings', label: 'Settings', href: '/settings/account', words: 'preferences account password security api keys notifications' }
];

// The settings topics, so Settings opens the one you typed rather than the one seen last.
const settingsTopics = [
  ['Profile', '/settings/account/profile', 'name email account'],
  ['Security', '/settings/account/security', 'sessions two-factor passkey'],
  ['Password', '/settings/account/password', ''],
  ['Notifications', '/settings/account/notifications', 'alerts badge'],
  ['Appearance', '/settings/account/appearance', 'theme dark light preview'],
  ['API Keys', '/settings/account/api-keys', 'token mcp'],
  ['Mac helper', '/settings/account/mac-helper', 'agent offline terminal editor apps'],
  ['Planning', '/plan/settings', 'calendar google working hours lunch breaks']
].map(([name, href, words]) => ({ key: `page${href}`, label: `Settings: ${name}`, href, words }));

/** The actions are listed as soon as the palette opens; the pages only match what you type. */
export function paletteCommands(query) {
  const text = String(query || '').trim().toLowerCase();
  const actions = [{ key: 'new-task', label: 'New task', words: 'add create github clickup linear', action: 'new-task' }, ...workflowItems('Actions'), ...commands];
  const goTo = pages.map(([label, href]) => ({ key: `page${href}`, label, href }));
  if (!text) return { Actions: actions, 'Go to': [] };
  const match = (item) => `${item.label} ${item.words || ''}`.toLowerCase().includes(text);
  const topics = settingsTopics.filter(match);
  return {
    Actions: actions.filter((item) => match(item) && !(item.key === 'settings' && topics.length && !item.label.toLowerCase().includes(text))),
    'Go to': [...goTo.filter((item) => item.label.toLowerCase().includes(text)), ...topics]
  };
}

/**
 * The saved Tasks views (Tasks → Save view) as commands that open the page that way: all of them before you type, and the ones whose name
 * (or "saved view", "tasks", "filter") matches what you type.
 */
export function viewCommands(views, query) {
  const text = String(query || '').trim().toLowerCase();
  return (views || [])
    .map((view) => ({ key: `view-${view.id}`, label: view.name, href: `/tasks/views/${view.id}` }))
    .filter((item) => !text || `${item.label} saved view of tasks filter`.toLowerCase().includes(text));
}

/** A task's line. `agent` is what ⌘↩ starts an agent with. */
export const taskItem = (prefix) => (task) => ({
  key: `${prefix}${task.id}`,
  label: task.title,
  hint: [task.client_name, task.project_name].filter(Boolean).join(', '),
  href: `/tasks/${task.id}`,
  task,
  agent: { taskId: task.id, repos: task.project_repos, hasThread: Boolean(task.thread_status) }
});

/**
 * The lists shown before you type: `needs_you` (agent threads waiting on you), `focus`, `due` (overdue and today) and
 * `active` (in progress), from the overview and today's scheduled tasks. A task shows once, in the first list it fits, and each
 * list is short (five), as in the launcher.
 */
export function attentionLists({ overview, scheduled, today, limit = 5 }) {
  const seen = new Set();
  const take = (prefix, tasks) => (tasks || []).filter((task) => !seen.has(task.id) && seen.add(task.id)).slice(0, limit).map(taskItem(prefix));
  const buckets = bucketTasks(scheduled || [], today);
  return [
    ['Needs you', take('n', (overview?.agents || []).filter((task) => task.thread_status === 'needs_you'))],
    ['Focus', take('f', overview?.focus)],
    ['Due or planned', take('d', [...buckets.overdue, ...buckets.today])],
    ['In progress', take('a', overview?.active)]
  ].filter(([, items]) => items.length);
}
