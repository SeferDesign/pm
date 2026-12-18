// How planning behaves, kept as one setting you can change on the Plan settings page. Nothing here is fixed in code:
// the 8:30 to 4:30 day is only the starting value. Every signed-in person has their own copy (work hours, calendars, the AI's
// instructions and the rest); until they save one they plan with the shared values, which a credential with no person behind
// it (the development token) reads and writes.
import { googleUse } from '../preferences.js';
import { canonicalTime, toMinutes } from './time.js';
import { badRequest as fail } from '../http-error.js';

export const defaultPlanning = {
  work_start: '08:30',
  work_end: '16:30',
  workdays: [1, 2, 3, 4, 5],
  // Fixed gaps in every working day: [{ label, start: '12:00', end: '12:30' }]. None until you add some.
  breaks: [],
  // Lunch: when no event with "lunch" in its name falls between lunch_start and lunch_end, this many minutes are kept
  // clear in that window (0 turns it off).
  lunch_minutes: 30,
  lunch_start: '10:00',
  lunch_end: '14:00',
  // Today's combined view fills in the stretches of the working day with nothing scheduled (a display choice; the planner does not read it).
  show_free_time: true,
  // Room kept around meetings and between blocks.
  buffer_minutes: 10,
  // What a task with no estimate and no subtasks is given: 60 minutes, stretched to fit a gap as long as 90 or squeezed into
  // one as short as 30 when that is the time there is. (A task with subtasks takes the 60 as it is.) Then the shortest block
  // worth making, and the longest one.
  default_task_minutes: 60,
  task_minutes_min: 30,
  task_minutes_max: 90,
  min_block_minutes: 25,
  max_block_minutes: 120,
  // The most task time to put in one day.
  max_focus_minutes: 360,
  // What a plan is made of: 'project' (a calendar block is time on "Client - project") or 'task' (a block per task).
  plan_by: 'project',
  use_claude: true,
  claude_model: null,
  // Your own words, given to Claude with every request ("No meetings on Fridays. Keep mornings for deep work.").
  preferences: '',
  timezone: null,
  // Where booked plans become events: { account_id, calendar_id }. Empty: the main calendar of the first connected account. pm never makes a calendar of its own.
  target_calendar: null,
  // Which calendars count as busy time, by pm's calendar id: { "3": false }. A calendar not named here follows the shared
  // choice on the calendar itself (the one `include_busy` holds), which is on unless it was switched off.
  calendar_use: {},
  event_prefix: '',
  // Where pm's web app is reached from your calendar (events link back to it). Empty: the address you book the plan from.
  app_url: '',
  // Planning ahead on a schedule (see auto.js): on the weekdays in `auto_day_days` (0 is Sunday) at `auto_day_time`, plan the next
  // working day; on `auto_week_day` at `auto_week_time`, plan next week. Off until you switch it on.
  auto_day: false,
  auto_day_days: [0, 1, 2, 3, 4],
  auto_day_time: '17:00',
  auto_week: false,
  auto_week_day: 5,
  auto_week_time: '15:00'
};


/** Fills in what is missing and checks what is there. Throws a 400 for anything that cannot work. */
export function normalizePlanning(input = {}, { strict = true } = {}) {
  const merged = { ...defaultPlanning, ...input };
  const settings = { ...merged };
  const start = toMinutes(merged.work_start);
  const end = toMinutes(merged.work_end);
  if (start === null || end === null) fail('Work hours need to be times like 8:30am');
  if (end <= start) fail('The working day has to end after it starts');
  settings.work_start = canonicalTime(merged.work_start);
  settings.work_end = canonicalTime(merged.work_end);
  settings.workdays = [...new Set((Array.isArray(merged.workdays) ? merged.workdays : []).map(Number))].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort();
  if (strict && !settings.workdays.length) fail('Pick at least one working day');
  settings.breaks = (Array.isArray(merged.breaks) ? merged.breaks : []).map((item) => {
    const from = toMinutes(item?.start);
    const to = toMinutes(item?.end);
    if (from === null || to === null || to <= from) fail('Each break needs a start and a later end, like 12pm to 12:30pm');
    return { label: String(item.label || 'Break').slice(0, 40), start: canonicalTime(item.start), end: canonicalTime(item.end) };
  });
  const lunchFrom = toMinutes(merged.lunch_start);
  const lunchTo = toMinutes(merged.lunch_end);
  if (lunchFrom === null || lunchTo === null) fail('The lunch window needs times like 10am');
  settings.lunch_start = canonicalTime(merged.lunch_start);
  settings.lunch_end = canonicalTime(merged.lunch_end);
  const lunchMinutes = Number(merged.lunch_minutes);
  if (!Number.isFinite(lunchMinutes) || lunchMinutes < 0 || lunchMinutes > 180) fail('lunch minutes has to be between 0 and 180 (0 turns it off)');
  settings.lunch_minutes = Math.round(lunchMinutes);
  if (settings.lunch_minutes && lunchTo - lunchFrom < settings.lunch_minutes) fail('The lunch window has to be at least as long as lunch');
  for (const [name, min, max] of [['buffer_minutes', 0, 120], ['default_task_minutes', 5, 480], ['task_minutes_min', 5, 480], ['task_minutes_max', 5, 480], ['min_block_minutes', 5, 240], ['max_block_minutes', 15, 480], ['max_focus_minutes', 30, 1440]]) {
    const value = Number(merged[name]);
    if (!Number.isFinite(value) || value < min || value > max) fail(`${name.replace(/_/g, ' ')} has to be between ${min} and ${max}`);
    settings[name] = Math.round(value);
  }
  if (settings.task_minutes_min > settings.default_task_minutes || settings.default_task_minutes > settings.task_minutes_max) fail('A task without an estimate has to be between its shortest and longest time, and its usual time in between');
  if (settings.min_block_minutes > settings.max_block_minutes) fail('The shortest block cannot be longer than the longest');
  if (!['project', 'task'].includes(merged.plan_by)) fail('plan_by has to be project or task');
  settings.show_free_time = Boolean(merged.show_free_time ?? true);
  settings.use_claude = Boolean(merged.use_claude);
  settings.claude_model = String(merged.claude_model || '').trim() || null;
  settings.preferences = String(merged.preferences || '').slice(0, 4000);
  settings.event_prefix = String(merged.event_prefix || '').slice(0, 20);
  settings.app_url = String(merged.app_url || '').trim().replace(/\/+$/, '');
  if (settings.app_url && !/^https?:\/\/[^\s/]+/.test(settings.app_url)) fail('The pm address has to start with http:// or https://');
  settings.timezone = String(merged.timezone || '').trim() || null;
  if (settings.timezone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: settings.timezone });
    } catch {
      fail(`${settings.timezone} is not a time zone`);
    }
  }
  settings.auto_day = Boolean(merged.auto_day);
  settings.auto_week = Boolean(merged.auto_week);
  settings.auto_day_days = [...new Set((Array.isArray(merged.auto_day_days) ? merged.auto_day_days : []).map(Number))].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort();
  if (strict && settings.auto_day && !settings.auto_day_days.length) fail('Pick at least one day to plan the next day on');
  for (const [name, label] of [['auto_day_time', 'The time to plan the next day'], ['auto_week_time', 'The time to plan next week']]) {
    if (toMinutes(merged[name]) === null) fail(`${label} needs a time like 5pm`);
    settings[name] = canonicalTime(merged[name]);
  }
  settings.auto_week_day = Number(merged.auto_week_day);
  if (!Number.isInteger(settings.auto_week_day) || settings.auto_week_day < 0 || settings.auto_week_day > 6) fail('Pick a day of the week to plan next week on');
  const target = merged.target_calendar;
  const use = merged.calendar_use && typeof merged.calendar_use === 'object' && !Array.isArray(merged.calendar_use) ? merged.calendar_use : {};
  settings.calendar_use = Object.fromEntries(Object.entries(use).filter(([id]) => /^\d+$/.test(id)).map(([id, value]) => [id, Boolean(value)]));
  settings.target_calendar = target?.account_id && target?.calendar_id ? { account_id: Number(target.account_id), calendar_id: String(target.calendar_id) } : null;
  return settings;
}

/** The planning time zone: the setting, else TZ, else UTC. */
export const planningZone = (settings, env = process.env) => settings.timezone || env.TZ || 'UTC';

const settingName = (userId) => (userId ? `planning_user_${Number(userId)}` : 'planning');

async function readSaved(store, name) {
  const text = await store.getSetting(name);
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** The planning settings for a person (`userId`), or the shared ones: theirs once saved, the shared values until then. */
export async function loadPlanning(store, userId = null) {
  const saved = (userId && await readSaved(store, settingName(userId))) || await readSaved(store, 'planning') || {};
  // Saved before 30 to 90 minutes existed, with the old 45-minute default untouched: it moves to the new default.
  if (!('task_minutes_min' in saved) && saved.default_task_minutes === 45) delete saved.default_task_minutes;
  return normalizePlanning(saved, { strict: false });
}

// Saving reads, changes and writes one setting, and a page can change several calendars at once: one save at a time per setting.
const saving = new Map();

export function savePlanning(store, userId, changes) {
  const name = settingName(userId);
  const run = (saving.get(name) || Promise.resolve()).catch(() => {}).then(async () => {
    const merged = normalizePlanning({ ...(await loadPlanning(store, userId)), ...changes });
    await store.setSetting(name, JSON.stringify(merged));
    return merged;
  });
  saving.set(name, run);
  return run;
}

/**
 * Every Google calendar, with `include_busy` as this person's settings say (their own choice, else the shared one). With `userId`, a calendar of a
 * Google account this person switched off for calendars (Accounts) never counts: `include_busy` is false and `account_off` says why.
 */
export async function calendarsFor(store, settings, userId = null) {
  const use = userId ? await googleUse(store, userId) : null;
  return (await store.listCalendars()).map((calendar) => {
    const off = use ? !use(calendar.account_id).calendar : false;
    return { ...calendar, include_busy: !off && (settings.calendar_use[calendar.id] ?? calendar.include_busy), account_off: off };
  });
}
