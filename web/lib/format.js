export const emptyValue = '—';

// Where tasks come from: every source the Sources page shows.
export const sourceLabels = { github: 'GitHub', clickup: 'ClickUp', linear: 'Linear', jira: 'Jira', bitbucket: 'Bitbucket', pm: 'pm' };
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

// Making an Intl formatter is the costly part of formatting, and a list formats several dates per row: make each one once.
const once = (make) => { let value; return () => (value ??= make()); };
const zone = () => process.env.NEXT_PUBLIC_TIMEZONE || undefined;
const longDate = (timeZone) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone });
const dayFormat = once(() => longDate('UTC'));
const momentFormat = once(() => longDate(zone()));
const timeFormat = once(() => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone() }));
const timeYearFormat = once(() => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone() }));
const weekdayTimeFormat = once(() => new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: zone() }));
const yearFormat = once(() => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: zone() }));
const todayFormat = once(() => new Intl.DateTimeFormat('en-CA', { timeZone: zone() }));

/** "Dec 8, 2026". A plain day ("2026-12-08") is shown as is; a moment is shown as its day in your timezone. */
export function formatDate(value) {
  if (!value) return emptyValue;
  const text = String(value);
  const moment = text.length > 10;
  const date = new Date(moment ? text : `${text}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return emptyValue;
  return (moment ? momentFormat() : dayFormat()).format(date);
}

/** "Dec 10", or "Dec 10, 2025" when it is not this year. */
export function shortDay(value) {
  const text = formatDate(value);
  return text.endsWith(`, ${today().slice(0, 4)}`) ? text.slice(0, -6) : text;
}

/** "Thu, Dec 17, 3:42 PM" (with the year when it is not this one): a moment as the clock showed it in your timezone. */
export function formatMoment(value, now = new Date()) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return emptyValue;
  return (yearFormat().format(date) === yearFormat().format(now) ? timeFormat() : timeYearFormat()).format(date);
}

/** Today as "YYYY-MM-DD" in your timezone. */
export const today = () => todayFormat().format(new Date());
/** The day (YYYY-MM-DD) a moment falls on, where you are. */
export const dayIn = (value) => todayFormat().format(new Date(value));

/** From this hour (local time) a day that has passed is late. */
const overdueHour = 6;

/** The first day that is not late yet: days before it are overdue. Today, or yesterday until 6am. */
export function lateBefore(now = new Date()) {
  const day = dayIn(now);
  if (Number(nowLocal(now).slice(11, 13)) >= overdueHour) return day;
  return new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

const nowFormat = once(() => new Intl.DateTimeFormat('sv-SE', { timeZone: zone(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));

/** The moment as local text in your timezone, "2026-12-14T09:30", the way events give their times (so the two compare as text). */
export const nowLocal = (now = new Date()) => nowFormat().format(now).replace(' ', 'T');

/** Whether pm can start, finish, reopen or close the task at its source. Bitbucket tasks (pull requests and issues) are read only. */
export const canChangeStatus = (task) => task.source !== 'bitbucket';

/** Snoozed and still asleep: set aside in pm until a day that has not come (SDC-196). */
export const asleep = (task, now = today(), moment = Date.now()) => Boolean(task.snoozed) && task.state !== 'done' && Boolean(task.follow_up_on) && (task.snoozed_until ? Date.parse(task.snoozed_until) > moment : task.follow_up_on > now);

/** Soonest to wake first: by the day it wakes, then by the time of day (a snooze made without a time wakes as the day starts). */
export const byWaking = (a, b) => String(a.follow_up_on ?? '').localeCompare(String(b.follow_up_on ?? '')) || (a.snoozed_until ? Date.parse(a.snoozed_until) : 0) - (b.snoozed_until ? Date.parse(b.snoozed_until) : 0);

/** Whether pm can change the task's due date at its source: ClickUp, Linear and Jira tasks (GitHub issues have none of their own), and tasks made in pm. */
export const canChangeDueDate = (task) => ['clickup', 'linear', 'jira', 'pm'].includes(task.source) && task.kind !== 'pr';

/** Whether pm can change the task's priority at its source: ClickUp, Linear and Jira tasks (GitHub has none, and Bitbucket is read only). */
export const canChangePriority = (task) => ['clickup', 'linear', 'jira', 'pm'].includes(task.source) && task.kind !== 'pr';

/** Whether pm can change the task's title at its source: every source it reads from. */
export const canEditTitle = (task) => ['github', 'clickup', 'linear', 'jira', 'pm'].includes(task.source);
/** A typed title with its line breaks and runs of spaces made single spaces (a title is one line). */
export const cleanTitle = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** Whether pm can change the task's description at its source: GitHub, ClickUp and Linear (Jira keeps its own document format). */
export const canEditDescription = (task) => ['github', 'clickup', 'linear', 'pm'].includes(task.source);
/** Whether pm can read a task's comments and add one at its source: GitHub, ClickUp and Linear (Jira keeps its own document format). */
export const canComment = (task) => ['github', 'clickup', 'linear', 'pm'].includes(task.source) && Boolean(task.external_id);
/** Whether a task has anything that could hold artifacts (screenshots, links): an agent thread or a pull request. */
export const mayHaveArtifacts = (task) => Boolean(task.source === 'clickup' || task.thread_states?.length || task.pull_requests?.length || task.kind === 'pr');
/** Whether pm can move the task to another project (at its source): Linear issues, and tasks made in pm. */
export const canMoveProject = (task) => ['linear', 'pm'].includes(task.source) && task.kind !== 'pr';

/** A subtask can be made under a task, and a task made a subtask of another, at GitHub (sub-issues), ClickUp and Linear. Jira keeps subtasks as an issue type of their own. */
export const canHaveSubtasks = (task) => ['github', 'clickup', 'linear', 'pm'].includes(task.source) && task.kind !== 'pr' && Boolean(task.project_id);

/** A task can be deleted from pm when its source can take it (or, GitHub, close it): not pull requests, not notes. */
export const canDeleteTask = (task) => ['github', 'clickup', 'linear', 'jira', 'pm'].includes(task.source) && task.kind !== 'pr';

/** Whether a task's labels, who has it and what blocks it are pm's to change: the tasks that live in pm (the other sources keep their own). */
export const canEditDetails = (task) => task.source === 'pm' && task.kind !== 'pr';

/** The labels typed in a comma separated box: trimmed, without blanks or repeats (case aside). */
export const labelsOf = (text) => {
  const seen = new Set();
  return String(text || '').split(',').map((label) => label.trim()).filter((label) => label && !seen.has(label.toLowerCase()) && seen.add(label.toLowerCase()));
};

/** What deleting says before it happens: where it goes and that it cannot be undone. GitHub cannot delete issues, so it closes them. */
export function deleteWarning(task) {
  const name = `${task.external_id} “${task.title}”`;
  if (task.source === 'github') return `GitHub cannot delete issues, so ${name} will be closed as not planned instead. Continue?`;
  if (task.source === 'pm') return `Delete ${name}? Its comments go with it, and that cannot be undone.`;
  return `Delete ${name} in ${sourceLabels[task.source] || task.source}? It is removed there as well as from pm, and that cannot be undone.`;
}

/** What a task's pill says when someone else put it on your list: "Assigned by Dana", or "Assigned to you" when the source does not say who. Null otherwise. */
export function assignedLabel(task) {
  if (!task?.assigned_at || task.state === 'done') return null;
  return task.assigned_by ? `Assigned by ${task.assigned_by}` : 'Assigned to you';
}

/**
 * A task's dates as shown everywhere: its start date ("Starts" ahead, "Started" since) or else its created date, and
 * its due date ("Overdue" once past, unless done).
 */
export function taskDates(task) {
  const dates = [];
  const now = today();
  const late = lateBefore();
  if (task.start_date) dates.push({ kind: 'start', text: `${task.start_date > now ? 'Starts' : 'Started'} ${shortDay(task.start_date)}` });
  else if (task.source_created_at) dates.push({ kind: 'created', text: `Created ${shortDay(task.source_created_at)}` });
  // A waiting task is with someone else: its dates are not late.
  const waiting = task.hold === 'waiting';
  if (task.due_date) {
    const overdue = task.state !== 'done' && !waiting && task.due_date < late;
    // Late is said by the red date alone.
    dates.push({ kind: overdue ? 'overdue' : 'due', day: task.due_date, text: overdue ? shortDay(task.due_date) : `Due ${shortDay(task.due_date)}` });
  }
  // The day you planned it for (pm's own); one that has passed without the task being done is flagged.
  if (task.planned_for) {
    const missed = task.state !== 'done' && !waiting && task.planned_for < late;
    // A missed plan is a red date too; when the task is already late, its due date says so.
    if (!(missed && dates.some((date) => date.kind === 'overdue'))) dates.push({ kind: missed ? 'missed' : 'planned', day: task.planned_for, text: missed ? shortDay(task.planned_for) : `Planned ${shortDay(task.planned_for)}` });
  }
  // Listed as stale: how long since anything happened to it.
  if (task.idle_days != null) dates.push({ kind: 'idle', text: `No activity for ${plural(task.idle_days, 'day')}` });
  return dates;
}

/** A day in the words you would use: "today", "tomorrow", "yesterday", or "Dec 14" (with the year when it is not this year). */
export function dayWord(day, now = today()) {
  if (!day) return '';
  const step = (days) => new Date(Date.parse(`${now}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  if (day === now) return 'today';
  if (day === step(1)) return 'tomorrow';
  if (day === step(-1)) return 'yesterday';
  const text = formatDate(day);
  return text.endsWith(`, ${now.slice(0, 4)}`) ? text.slice(0, -6) : text;
}

/** "#150" for a pull request's address, or "Pull request" when it has no number to read. */
export function pullRequestLabel(url) {
  const match = String(url || '').match(/\/pull\/(\d+)/);
  return match ? `#${match[1]}` : 'Pull request';
}

/** How long a task has been held (waiting or in review), as "3 days", or null when pm does not know (the source moved it) or it is today. */
export function heldFor(task, now = Date.now()) {
  const days = task.hold_since ? Math.floor((now - Date.parse(task.hold_since)) / 86_400_000) : 0;
  return days > 0 ? plural(days, 'day') : null;
}

/** When a coming meeting is: "Tue 11:00 AM" within the week, else with its date. */
export function meetingTime(start, now = new Date()) {
  const date = new Date(start);
  if (date.getTime() - now.getTime() < 6 * 86_400_000) return weekdayTimeFormat().format(date).replace(',', '');
  return formatMoment(date, now);
}

export function plural(count, word, many = `${word}s`) {
  return `${count} ${count === 1 ? word : many}`;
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
// eslint-disable-next-line brand/no-color-literals -- the colors a client without one is given (data, not the app's look)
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
/** An event's location, unless it is only a link (Join opens that, so the link itself is not printed): the place, or null. */
export function eventPlace(location) {
  const text = String(location || '').trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (['http:', 'https:'].includes(url.protocol) && !/\s/.test(text)) return null;
  } catch { /* not a link: it is a place */ }
  return text;
}

export function durationText(minutes) {
  const total = Math.max(Math.round(minutes), 0);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** A time to the nearest half hour, in hours: 257 -> "4.5h", 600 -> "10h", 10 -> "0h". For places with little room, such as the retainer ring. */
export function halfHourText(minutes) {
  const halves = Math.round(Math.max(Number(minutes) || 0, 0) / 30);
  return `${halves / 2}h`;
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
