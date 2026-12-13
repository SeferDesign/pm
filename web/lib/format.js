export const emptyValue = '—';

// Where tasks come from, and (with Notes) every source the Sources page shows. Notes make no tasks: they are for reading.
export const taskSourceLabels = { github: 'GitHub', clickup: 'ClickUp', linear: 'Linear', jira: 'Jira' };
export const sourceLabels = { markdown: 'Notes', ...taskSourceLabels };
export const statusLabels = { open: 'Open', in_progress: 'In progress', done: 'Done', dropped: 'Dropped' };
/** How a task is shown: its state, except that a finished task closed without doing it is `dropped` ("Not planned"). */
export const shownState = (task) => (task?.state === 'done' && task.outcome === 'not_planned' ? 'dropped' : task?.state);
export const stateLabels = { open: 'Open', active: 'In progress', done: 'Done', dropped: 'Not planned' };

/** "3 minutes ago", "2 days ago": for sync times and activity. */
export function timeAgo(value, now = Date.now()) {
  if (!value) return 'never';
  const seconds = Math.round((now - Date.parse(value)) / 1000);
  if (!Number.isFinite(seconds)) return 'never';
  if (seconds < 45) return 'just now';
  const units = [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60]];
  const [unit, size] = units.find(([, length]) => seconds >= length) || ['minute', 60];
  return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.round(seconds / size), unit);
}

/** "4,812 of 5,000 requests left, resetting in 40 minutes": what a source's API allowance is, or null when none was seen. */
export function rateLimitText(run, now = Date.now()) {
  if (run?.rate_remaining === null || run?.rate_remaining === undefined) return null;
  const left = Number(run.rate_remaining).toLocaleString('en');
  const of = run.rate_limit ? ` of ${Number(run.rate_limit).toLocaleString('en')}` : '';
  const seconds = run.rate_resets_at ? Math.round((Date.parse(run.rate_resets_at) - now) / 1000) : null;
  const reset = seconds !== null && seconds > 0 ? `, resetting in ${seconds >= 3600 ? `${Math.round(seconds / 3600)} h` : `${Math.max(Math.round(seconds / 60), 1)} min`}` : '';
  return `${left}${of} requests left${reset}`;
}

/** True when a source is nearly out of API allowance (under a tenth, or under 50 requests). */
export const rateLimitLow = (run) => run?.rate_remaining !== null && run?.rate_remaining !== undefined && (run.rate_remaining < 50 || (run.rate_limit && run.rate_remaining / run.rate_limit < 0.1));

/** "Dec 8, 2026". A plain day ("2026-12-08") is shown as is; a moment is shown as its day in your timezone. */
export function formatDate(value) {
  if (!value) return emptyValue;
  const text = String(value);
  const moment = text.length > 10;
  const date = new Date(moment ? text : `${text}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return emptyValue;
  const timeZone = moment ? process.env.NEXT_PUBLIC_TIMEZONE || undefined : 'UTC';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone }).format(date);
}

/** Today as "YYYY-MM-DD" in your timezone. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: process.env.NEXT_PUBLIC_TIMEZONE || undefined });

/**
 * A task's dates as shown everywhere: its start date ("Starts" ahead, "Started" since) or else its created date, and
 * its due date ("Overdue" once past, unless done).
 */
/** Whether pm can change the task's due date at its source: ClickUp, Linear and Jira tasks (GitHub issues have none of their own). */
export const canChangeDueDate = (task) => ['clickup', 'linear', 'jira'].includes(task.source) && task.kind !== 'pr';

/** Whether pm can change the task's description at its source: GitHub, ClickUp and Linear (Jira keeps its own document format). */
export const canEditDescription = (task) => ['github', 'clickup', 'linear'].includes(task.source);
/** Whether pm can move the task to another project (at its source): Linear issues. */
export const canMoveProject = (task) => task.source === 'linear' && task.kind !== 'pr';

/** A task can be deleted from pm when its source can take it (or, GitHub, close it): not pull requests, not notes. */
export const canDeleteTask = (task) => ['github', 'clickup', 'linear', 'jira'].includes(task.source) && task.kind !== 'pr';

/** What deleting says before it happens: where it goes and that it cannot be undone. GitHub cannot delete issues, so it closes them. */
export function deleteWarning(task) {
  const name = `${task.external_id} “${task.title}”`;
  if (task.source === 'github') return `GitHub cannot delete issues, so ${name} will be closed as not planned instead. Continue?`;
  return `Delete ${name} in ${sourceLabels[task.source] || task.source}? It is removed there as well as from pm, and that cannot be undone.`;
}

/** What a task's pill says when someone else put it on your list: "Assigned by Dana", or "Assigned to you" when the source does not say who. Null otherwise. */
export function assignedLabel(task) {
  if (!task?.assigned_at || task.state === 'done') return null;
  return task.assigned_by ? `Assigned by ${task.assigned_by}` : 'Assigned to you';
}

export function taskDates(task) {
  const dates = [];
  if (task.start_date) dates.push({ kind: 'start', text: `${task.start_date > today() ? 'Starts' : 'Started'} ${formatDate(task.start_date)}` });
  else if (task.source_created_at) dates.push({ kind: 'created', text: `Created ${formatDate(task.source_created_at)}` });
  // A waiting task is with someone else: its dates are not late.
  const waiting = task.hold === 'waiting';
  if (task.due_date) {
    const overdue = task.state !== 'done' && !waiting && task.due_date < today();
    dates.push({ kind: overdue ? 'overdue' : 'due', text: `${overdue ? 'Overdue' : 'Due'} ${formatDate(task.due_date)}` });
  }
  // The day you planned it for (pm's own); one that has passed without the task being done is flagged.
  if (task.planned_for) {
    const missed = task.state !== 'done' && !waiting && task.planned_for < today();
    dates.push({ kind: missed ? 'missed' : 'planned', text: `Planned ${formatDate(task.planned_for)}` });
  }
  // Listed as stale: how long since anything happened to it.
  if (task.idle_days != null) dates.push({ kind: 'idle', text: `No activity for ${plural(task.idle_days, 'day')}` });
  return dates;
}

/** How long a task has been held (waiting or in review), as "3 days", or null when pm does not know (the source moved it) or it is today. */
export function heldFor(task, now = Date.now()) {
  const days = task.hold_since ? Math.floor((now - Date.parse(task.hold_since)) / 86_400_000) : 0;
  return days > 0 ? plural(days, 'day') : null;
}

export function plural(count, word, many = `${word}s`) {
  return `${count} ${count === 1 ? word : many}`;
}

export const notesAppLabels = { obsidian: 'Obsidian', zed: 'Zed', vscode: 'VS Code', cursor: 'Cursor' };

/**
 * A link that opens a notes file (relative to the notes folder) in the app chosen on the Sources page. Obsidian opens
 * the vault that holds the file; the editors also jump to the line.
 */
export function notesFileUrl(links, file, line) {
  if (!links?.notesRoot || !file) return null;
  const path = `${links.notesRoot.replace(/\/+$/, '')}/${file}`;
  const app = links.notesApp || 'obsidian';
  if (app === 'obsidian') return `obsidian://open?path=${encodeURIComponent(path)}`;
  return `${app}://file${encodeURI(path)}${line ? `:${line}` : ''}`;
}

/**
 * A task's link at its source. ClickUp and Linear links open in their desktop apps when that is chosen on the Sources
 * page: each app loads whatever follows its scheme, so clickup://app.clickup.com/t/<id> and
 * linear://linear.app/<workspace>/issue/<id> are the same pages as their https links.
 */
export function sourceUrl(task, links) {
  if (!task.url) return null;
  if (task.source === 'clickup' && (links?.clickupLinks || 'app') === 'app') return task.url.replace(/^https?:\/\//, 'clickup://');
  if (task.source === 'linear' && (links?.linearLinks || 'app') === 'app') return task.url.replace(/^https?:\/\//, 'linear://');
  return task.url;
}

/** Links into a desktop app open in place; web links open in a new tab. */
export const linkTarget = (url) => (/^https?:/.test(url || '') ? { target: '_blank', rel: 'noreferrer' } : {});

// A steady color per client when none is set, so the same client always looks the same.
const palette = ['#d18b58', '#419f95', '#547fa8', '#c4a044', '#aa76ac', '#479b68', '#c95d61', '#397b7a'];
export function clientColor(client) {
  if (client?.color || client?.client_color) return client.color || client.client_color;
  const key = String(client?.slug || client?.client_slug || '');
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

const targetKindLabels = { list: 'List', folder: 'Folder', space: 'Space', team: 'Team', project: 'Project' };
/** A ClickUp or Linear target: "Space: Client Work", "Team: Engineering" (or "Space 9012" before the first sync has fetched its name). */
export function targetLabel(target) {
  if (typeof target === 'string') return target;
  const kind = targetKindLabels[target.kind] || target.kind;
  return target.name ? `${kind}: ${target.name}` : `${kind} ${target.id}`;
}

/** A T3 thread's web link as the t3code:// link that opens it in the T3 Code desktop app; other links unchanged. */
export function appLink(url) {
  const match = String(url || '').match(/\/threads\/([^/?#]+)\/([^/?#]+)\/?(?:[?#].*)?$/);
  return match ? `t3code://threads/${match[1]}/${match[2]}` : url;
}

const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A client's rhythm in words: "Tuesdays and Thursday mornings". Empty for none. */
export function rhythmText(rhythm) {
  if (!rhythm?.length) return '';
  const phrases = rhythm.map((item) => `${weekdayNames[item.day]}${item.part ? ` ${item.part}s` : 's'}`);
  return phrases.length > 1 ? `${phrases.slice(0, -1).join(', ')} and ${phrases.at(-1)}` : phrases[0];
}

/** Minutes as "8h", "6h 30m" or "45m". */
export function durationText(minutes) {
  const total = Math.max(Math.round(minutes), 0);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** 1234 -> "1.2k", 3400000 -> "3.4M": a count of tokens. */
export function tokensText(count) {
  const value = Math.max(Number(count) || 0, 0);
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${Math.round(value / 1e3)}k`;
  return String(Math.round(value));
}

/** An estimated cost: "$12.40", "<$0.01", or "unknown" when none of the tokens had a price. */
export function costText(totals) {
  const tokens = totals?.total_tokens || 0;
  if (tokens > 0 && totals.unpriced_tokens >= tokens) return 'unknown';
  const cost = totals?.cost_usd || 0;
  if (cost > 0 && cost < 0.01) return '<$0.01';
  return `$${cost.toFixed(2)}`;
}
