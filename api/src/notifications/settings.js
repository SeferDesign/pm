// Each person's notification choices: how they hear (push, email, both or neither), about what, the morning digest and quiet hours.
// Conservative until chosen: nothing is sent at all, and when it is, only what needs you.
import { canonicalTime, minutesOf, toMinutes } from '../planning/time.js';

export const channels = ['neither', 'push', 'email', 'both'];

/** What can be told, and what each is for. `kind` on a notification is one of these (a digest has its own switch). */
export const eventTypes = [
  { key: 'review_requested', label: 'Review requested', description: 'A pull request where you were asked to review' },
  { key: 'mention', label: 'Mentions', description: 'Someone @-mentioned you on GitHub, Linear or ClickUp' },
  { key: 'pr_update', label: 'Your pull requests', description: 'Checks pass or fail, a review comes in, new review comments' },
  { key: 'overdue', label: 'Overdue', description: 'A task you planned, or that was due, is now overdue, a follow-up you set is due, or a snooze has ended' },
  { key: 'assigned', label: 'Assigned to you', description: 'A task newly assigned to you at its source' },
  { key: 'agent', label: 'Agents', description: 'An agent pm started finished, or is waiting on you' },
  { key: 'source', label: 'Sources failing', description: 'A source keeps failing to sync, such as an expired token' },
  { key: 'retainer', label: 'Retainers', description: 'A client\'s retainer is heading for an overrun, or for using far less than it pays for, this period' },
  { key: 'plan', label: 'Plans made ahead', description: 'A plan pm made for you on a schedule is ready, or one you had was adjusted' }
];
export const eventKeys = eventTypes.map((type) => type.key);
// The ones that are about something in a project, so can be skipped for a single project (the rest, like a failing source, are not).
export const projectEventKeys = ['review_requested', 'mention', 'pr_update', 'overdue', 'assigned', 'agent'];

export const defaultNotificationSettings = {
  channel: 'neither',
  events: { review_requested: true, mention: true, pr_update: true, overdue: true, assigned: false, agent: true, source: true, retainer: true, plan: true },
  // Event types to skip for one project, by project id: { "12": ["mention"] }. Everything else about the project is still told.
  project_skips: {},
  digest: false,
  digest_time: '08:00',
  quiet_hours: true,
  quiet_start: '21:00',
  quiet_end: '07:00'
};

const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };

/**
 * The projects' skips with `input` laid over `current`: each project in `input` gets the list given (an empty list takes the project
 * off). A project that is not named keeps what it had.
 */
function normalizeProjectSkips(input, current = {}) {
  if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) fail('project_skips must be an object of project ids');
  const merged = { ...current };
  for (const [id, list] of Object.entries(input || {})) {
    if (!/^[1-9]\d{0,15}$/.test(id)) fail(`${id} is not a project id`);
    if (!Array.isArray(list)) fail('Each project in project_skips needs a list of event types');
    const bad = list.find((key) => !projectEventKeys.includes(key));
    if (bad !== undefined) fail(`${bad} cannot be skipped for a project (${projectEventKeys.join(', ')})`);
    if (list.length) merged[id] = projectEventKeys.filter((key) => list.includes(key));
    else delete merged[id];
  }
  return merged;
}

/** `current` with `input` laid over it, checked. Throws a 400 for anything that cannot work. */
export function normalizeNotificationSettings(input = {}, current = defaultNotificationSettings) {
  const merged = { ...defaultNotificationSettings, ...current, ...input };
  if (!channels.includes(merged.channel)) fail(`channel must be one of ${channels.join(', ')}`);
  if (input.events !== undefined && (typeof input.events !== 'object' || input.events === null || Array.isArray(input.events))) fail('events must be an object of event types');
  const unknown = Object.keys(input.events || {}).find((key) => !eventKeys.includes(key));
  if (unknown) fail(`${unknown} is not an event type (${eventKeys.join(', ')})`);
  const events = Object.fromEntries(eventKeys.map((key) => [key, Boolean({ ...defaultNotificationSettings.events, ...current.events, ...input.events }[key])]));
  const project_skips = normalizeProjectSkips(input.project_skips, current.project_skips);
  const time = (name, label) => {
    if (toMinutes(merged[name]) === null) fail(`${label} needs a time like 8am or 07:30`);
    return canonicalTime(merged[name]);
  };
  return {
    channel: merged.channel,
    events,
    project_skips,
    digest: Boolean(merged.digest),
    digest_time: time('digest_time', 'The digest time'),
    quiet_hours: Boolean(merged.quiet_hours),
    quiet_start: time('quiet_start', 'Quiet hours start'),
    quiet_end: time('quiet_end', 'Quiet hours end')
  };
}

/** Whether this person wants to hear of `item` (a notification with its `kind` and `project_id`): its event type is on, and not skipped for its project. */
export function wantsItem(settings, item) {
  if (item.kind === 'digest') return Boolean(settings.digest);
  if (item.kind === 'test') return true;
  if (!({ ...defaultNotificationSettings.events, ...settings.events })[item.kind]) return false;
  return !(item.project_id != null && settings.project_skips?.[item.project_id]?.includes(item.kind));
}

export const wantsPush = (settings) => settings.channel === 'push' || settings.channel === 'both';
export const wantsEmail = (settings) => settings.channel === 'email' || settings.channel === 'both';

/** Whether it is quiet hours at `now` in the zone. A window that crosses midnight (21:00 to 07:00) is fine. */
export function inQuietHours(settings, now, zone) {
  if (!settings.quiet_hours) return false;
  const start = toMinutes(settings.quiet_start);
  const end = toMinutes(settings.quiet_end);
  if (start === null || end === null || start === end) return false;
  const minutes = minutesOf(now, zone);
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}
