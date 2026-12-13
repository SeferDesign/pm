/**
 * What the search palette offers besides search results: obvious actions, the app's pages once you type a name, and, before
 * you type, what needs you now (the Mac launcher's lists, from the same data).
 */
import { bucketTasks } from './schedule.js';

export const pages = [
  ['Today', '/'], ['In Progress', '/in-progress'], ['Plan', '/plan'], ['Upcoming', '/upcoming'], ['Review', '/review'], ['Wrap up', '/wrapup'], ['Tasks', '/tasks'], ['Projects', '/projects'],
  ['Clients', '/clients'], ['Notes', '/notes'], ['Sources', '/sources'], ['Linear', '/linear'], ['Workflows', '/workflows'], ['Onboarding', '/workflows/onboarding'], ['Meeting', '/workflows/meeting'], ['Accounts', '/accounts'], ['Agents', '/agents'], ['Usage', '/usage']
];

// Commands are found by what they do as well as by name (`calendar` finds Plan my day), as in the launcher.
const commands = [
  { key: 'sync', label: 'Sync all sources', hint: 'GitHub, ClickUp, Linear, Jira, Bitbucket', action: 'sync', words: 'refresh update pull fetch' },
  { key: 'plan-day', label: 'Plan my day', hint: 'From your calendar and tasks', href: '/plan', words: 'agenda calendar schedule today' },
  { key: 'waiting', label: 'Waiting on others', hint: 'Tasks with the client or someone else', href: '/tasks?state=waiting', words: 'client follow up with hold blocked' },
  { key: 'wrapup', label: 'Wrap up my day', hint: 'What got done, and carry the rest to tomorrow', href: '/wrapup', words: 'end evening close carry over tomorrow shutdown done' },
  { key: 'review', label: 'Weekly review', hint: 'What got done and what slipped', href: '/review', words: 'week summary slipped done last' },
  { key: 'new-note', label: 'Notes', hint: 'Write or open a note', href: '/notes', words: 'new note write meeting' },
  { key: 'settings', label: 'Settings', hint: 'Your account and preferences', href: '/settings/account', words: 'preferences account password security api keys notifications' }
];

/** "New task" and the commands are listed as soon as the palette opens; the pages only match what you type. */
export function paletteCommands(query) {
  const text = String(query || '').trim().toLowerCase();
  const create = [{ key: 'new-task', label: 'New task', hint: 'At GitHub, ClickUp or Linear', action: 'new-task' }];
  const goTo = pages.map(([label, href]) => ({ key: `page${href}`, label, hint: '', href }));
  if (!text) return { Create: create, Commands: commands, 'Go to': [] };
  const match = (item) => `${item.label} ${item.hint} ${item.words || ''}`.toLowerCase().includes(text);
  return { Create: create.filter(match), Commands: commands.filter(match), 'Go to': goTo.filter((item) => item.label.toLowerCase().includes(text)) };
}

const taskItem = (prefix) => (task) => ({
  key: `${prefix}${task.id}`,
  label: task.title,
  hint: [task.client_name, task.project_name].filter(Boolean).join(' · '),
  href: `/tasks/${task.id}`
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
