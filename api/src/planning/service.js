// Planning, end to end: read the calendars, work out the free time, propose a plan, check it, and on approval write it to
// the calendar. Everything that talks to Google goes through `deps.google` (the real one in the app, a stand-in in tests).
import * as realGoogle from '../google.js';
import { freeSlotsByDay, isLunch } from './availability.js';
import { blockClient, groupByProject, projectLabel, projectUnits, rankCandidates } from './candidates.js';
import { parsePlanOutput, planningRequest } from './claude.js';
import { proposeBlocks } from './rules.js';
import { googleUse } from '../preferences.js';
import { calendarsFor, loadPlanning, planningZone } from './settings.js';
import { describeRules } from './rule-list.js';
import { addDays, dayOf, formatLocal, instantAt, localizeTimes, mondayOf, toMinutes, weekdayOf } from './time.js';
import { daysAway } from './days-off.js';
import { adjustmentNote } from './adjustments.js';
import { validateBlocks } from './validate.js';
import { fail } from '../http-error.js';
import { placeFor } from '../meeting-place.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Each calendar's events are kept for a window of days around what was asked for (a fortnight at least: three days back, eleven
// ahead), so stepping from day to day, and the plan and the events list asking for the same day, read Google once.
const eventCache = new Map();
const inflight = new Map();
const CACHE_MS = 120_000;
// How long what was read can still be shown at once (while it is read again) by a page that only displays events.
const STALE_MS = 30 * MINUTE;
const WINDOW_BEHIND = 3 * DAY;
const WINDOW_AHEAD = 11 * DAY;
let generation = 0;

/** Forgets every calendar's events (after a sync, a change of which calendars count, or booking): the next read goes to Google. */
export function clearEventCache() {
  generation += 1;
  eventCache.clear();
  inflight.clear();
}

/** Starts reading a calendar's window from Google (or joins the read under way when it covers the range). */
function readCalendar({ google, credential, calendar, fetch }, { from, to }) {
  const id = calendar.id;
  const under = inflight.get(id);
  if (under && under.from <= from && under.to >= to) return under.promise;
  const window = { from: from - WINDOW_BEHIND, to: Math.max(to + 3 * DAY, from + WINDOW_AHEAD) };
  const started = generation;
  const promise = (async () => {
    const events = await google.listEvents(credential.token, calendar, { ...window, fetch });
    if (started === generation) eventCache.set(id, { ...window, events, expires: Date.now() + CACHE_MS, stale: Date.now() + STALE_MS });
    return events;
  })().finally(() => { if (inflight.get(id)?.promise === promise) inflight.delete(id); });
  inflight.set(id, { ...window, promise });
  return promise;
}

/**
 * One calendar's events overlapping `from` to `to` (ms): from what is kept when that covers the range and is fresh, from the read
 * already under way when one covers it (so two requests for the same days share one trip to Google), else from Google, for the
 * wider window. With `staleOk` (a page that only shows them), what is kept and no longer fresh is still answered at once, and read
 * again in the background for the next time. A failed read is reported, not kept.
 */
async function calendarEventsIn(read, { from, to }, { staleOk = false } = {}) {
  const kept = eventCache.get(read.calendar.id);
  if (kept && kept.from <= from && kept.to >= to) {
    if (kept.expires > Date.now()) return kept.events;
    if (staleOk && kept.stale > Date.now()) {
      readCalendar(read, { from, to }).catch(() => {});
      return kept.events;
    }
  }
  return readCalendar(read, { from, to });
}


// -------------------------------------------------------------------------------------------------------- calendars

const googleCredentials = (credentials) => credentials.google.filter((credential) => credential.accountId && credential.token);

/** Reads each Google account's calendar list into pm. Calendars it already knows keep their include choice. */
export async function syncCalendars(deps) {
  const { store, credentials, fetch } = deps;
  const google = deps.google || realGoogle;
  const problems = [];
  for (const credential of googleCredentials(credentials)) {
    try {
      await store.syncCalendars(credential.accountId, await google.listCalendarList(credential.token, { fetch }));
    } catch (error) {
      problems.push(`${credential.label}: ${error.message}`);
    }
  }
  for (const credential of credentials.google.filter((item) => item.accountId && !item.token)) problems.push(credential.problem || `${credential.label} needs connecting again`);
  clearEventCache();
  return { calendars: await store.listCalendars(), problems };
}

/** What names an event across calendars (the same invitation on two of them is one), and what a plan remembers when you ignore it. */
export const eventKey = (event) => `${event.ical_uid}@${event.start}`;

/**
 * Every event on the calendars counted as busy, between two instants (ms), once each (the same invitation on two of your
 * calendars is one event). Calendars that fail to load are reported, not fatal.
 */
export async function gatherEvents(deps, { from, to, settings = null, staleOk = false }) {
  const { store, credentials, fetch } = deps;
  const google = deps.google || realGoogle;
  // The calendars this person counts (their own choice, else the shared one on the calendar).
  const calendars = (await calendarsFor(store, settings || await loadPlanning(store, deps.userId), deps.userId)).filter((calendar) => calendar.include_busy);
  const problems = [];
  const seen = new Map();
  // Every calendar is read at once (Google answers each in a few hundred milliseconds, so one after another they add up).
  const reads = await Promise.all(calendars.map(async (calendar) => {
    const credential = googleCredentials(credentials).find((item) => item.accountId === calendar.account_id);
    if (!credential) return { calendar, problem: `${calendar.account_login || 'A Google account'} is not connected right now, so ${calendar.name} is not counted` };
    try {
      return { calendar, events: (await calendarEventsIn({ google, credential, calendar, fetch }, { from, to }, { staleOk })).filter((event) => event.end > from && event.start < to) };
    } catch (error) {
      return { calendar, problem: `${calendar.name}: ${error.message}` };
    }
  }));
  for (const { calendar, events = [], problem } of reads) {
    if (problem) problems.push(problem);
    for (const event of events) {
      const identity = eventKey(event);
      // The same invitation on several calendars is one event, shown under the calendar's own account (the one that owns it, not one it is shared with),
      // and a copy that blocks time beats one that does not.
      const rank = (copy, owned) => [copy.busy ? 1 : 0, owned ? 1 : 0];
      const mine = rank(event, calendar.access_role === 'owner');
      const kept = seen.get(identity);
      if (!kept || mine[0] > kept.rank[0] || (mine[0] === kept.rank[0] && mine[1] > kept.rank[1])) seen.set(identity, { ...event, key: identity, account_id: calendar.account_id, account_login: calendar.account_login || null, rank: mine });
    }
  }
  return { events: [...seen.values()].sort((a, b) => a.start - b.start), problems };
}

/**
 * The days from `from` to `to` (inclusive) that are not worked: { "2026-12-25": "Christmas Day" }, from the all-day public holidays of
 * the holiday calendars Google lists (counted as busy or not: a holiday is not a meeting) and all-day out-of-office events, and timed
 * out of office on your own calendar that covers the whole working day. A calendar that cannot be read says nothing, so planning goes on.
 */
export async function daysOff(deps, { from, to }) {
  const { store, credentials, fetch } = deps;
  const google = deps.google || realGoogle;
  const settings = await loadPlanning(store, deps.userId);
  const zone = planningZone(settings);
  const range = { from: instantAt(from, 0, zone).getTime() - DAY, to: instantAt(addDays(to, 1), 0, zone).getTime() + DAY };
  const calendars = (await calendarsFor(store, settings, deps.userId)).filter((calendar) => calendar.include_busy || /#holiday@/.test(calendar.google_id));
  const days = {};
  const away = [];
  await Promise.all(calendars.map(async (calendar) => {
    const credential = googleCredentials(credentials).find((item) => item.accountId === calendar.account_id);
    if (!credential) return;
    const events = await calendarEventsIn({ google, credential, calendar, fetch }, range, { staleOk: true }).catch(() => []);
    for (const event of events) {
      // Someone else's calendar being counted as busy does not give you their days off.
      if (!event.day_off && event.out_of_office && !event.all_day && calendar.access_role === 'owner') away.push(event);
      if (!event.day_off) continue;
      // An all-day event is a date: its end is the day after the last one.
      const last = addDays(new Date(event.end).toISOString().slice(0, 10), -1);
      for (let day = new Date(event.start).toISOString().slice(0, 10); day <= last; day = addDays(day, 1)) {
        if (day >= from && day <= to) days[day] ||= event.title;
      }
    }
  }));
  for (const [day, title] of Object.entries(daysAway(away, { from, to, settings, zone }))) days[day] ||= title;
  return days;
}

/** A location that is itself a link (a ClickUp or Notion page, say, which is not a video service) is still something to open: the link, or null. */
const linkOf = (location) => {
  const text = String(location || '').trim();
  return /^https?:\/\/[^\s<>"']+$/.test(text) ? text : null;
};

/**
 * The events on the calendars you count, for the days `from` to `to` (inclusive, "YYYY-MM-DD", in your planning time zone), for the
 * Upcoming page. Each lists the `days` it falls on within the range (a multi-day or all-day event more than one). Declined events and the
 * ones pm booked itself (they are the plan's tasks, already shown as tasks) are left out; events marked Free stay, with `free: true`.
 */
export async function calendarEvents(deps, { from, to }) {
  const settings = await loadPlanning(deps.store, deps.userId);
  const zone = planningZone(settings);
  const { events, problems } = await gatherEvents(deps, { from: instantAt(from, 0, zone).getTime(), to: instantAt(addDays(to, 1), 0, zone).getTime(), settings, staleOk: true });
  // Which client an event with guests is probably for, so a note or recording for it can start there. Never worth failing the list over.
  const withGuests = events.some((event) => !event.declined && !event.pm && !event.all_day && event.attendees?.length);
  const [clients, projects] = withGuests
    ? await Promise.all([deps.store.listClients({ status: 'all' }), deps.store.listProjects({ status: 'all' })]).catch(() => [[], []])
    : [[], []];
  const list = events.filter((event) => !event.declined && !event.pm).map((event) => {
    // An all-day event is a date (its end is the day after the last one), not a moment, so it reads the same in every zone.
    const first = event.all_day ? new Date(event.start).toISOString().slice(0, 10) : dayOf(event.start, zone);
    const last = event.all_day ? addDays(new Date(event.end).toISOString().slice(0, 10), -1) : dayOf(Math.max(event.start, event.end - 1), zone);
    const days = [];
    for (let day = first < from ? from : first; day <= last && day <= to; day = addDays(day, 1)) days.push(day);
    return {
      key: event.key, title: event.title, all_day: event.all_day, free: Boolean(event.free), days, location: event.location,
      start: new Date(event.start).toISOString(), end: new Date(event.end).toISOString(),
      start_local: event.all_day ? first : formatLocal(event.start, zone), end_local: event.all_day ? last : formatLocal(event.end, zone),
      calendar: event.calendar_name, account: event.account_login || null, color: event.color || null, video_url: event.video?.url || linkOf(event.location),
      // What the event's details pane shows: the invitation's text, and the guests (not you).
      description: event.description || null, attendees: event.attendees || [],
      place: !event.all_day && event.attendees?.length ? placeFor(event, clients, projects) : null,
      // A birthday on Google's Birthdays calendar names its contact, which is how `birthdayContact` finds the number to message.
      ...(event.birthday_contact && { birthday_contact: event.birthday_contact })
    };
  }).filter((event) => event.days.length);
  return { events: list, problems, zone };
}

// ----------------------------------------------------------------------------------------------------------- context

/** The days a plan covers: just the day, or the working days of its week from today on. */
export function planDays(kind, date, settings, today, off = {}) {
  if (kind === 'day') return [date];
  const monday = mondayOf(date);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index)).filter((day) => day >= today && settings.workdays.includes(weekdayOf(day)) && !off[day]);
}

/**
 * The events, free time and ranked tasks a plan is made from, as of `now` (ms). `own` ({ days, tasks }) is what the person planned
 * themselves, for planning ahead: those days have no free time and those tasks are not planned again.
 */
export async function buildContext(deps, { kind, date, by = null, now = Date.now(), ignored = [], pinned = [], own = null }) {
  const { store } = deps;
  const settings = await loadPlanning(store, deps.userId);
  const zone = planningZone(settings);
  const today = dayOf(now, zone);
  const off = kind === 'week' ? await daysOff(deps, { from: mondayOf(date), to: addDays(mondayOf(date), 6) }) : {};
  const dayList = planDays(kind, date, settings, today, off);
  const unit = by || settings.plan_by;
  if (!dayList.length) return { settings, zone, days: [], candidates: [], problems: [], today, now, by: unit, tasks: [] };
  const from = instantAt(dayList[0], 0, zone).getTime();
  const to = instantAt(addDays(dayList.at(-1), 1), 0, zone).getTime();
  const gathered = await gatherEvents(deps, { from, to, settings });
  const { problems } = gathered;
  // Events you told this plan to ignore stay on the timeline, but their time is free.
  const skip = new Set(ignored);
  const events = gathered.events.map((event) => (skip.has(event.key) ? { ...event, busy: false, ignored: true } : event));
  const eventsOn = (day) => events.filter((event) => event.end > instantAt(day, 0, zone).getTime() && event.start < instantAt(addDays(day, 1), 0, zone).getTime());
  // A day with lunch of its own (an event, free or busy, named "lunch" in the lunch window, or a break named so) keeps none clear.
  const hasLunch = (day) => {
    const from = instantAt(day, toMinutes(settings.lunch_start), zone).getTime();
    const to = instantAt(day, toMinutes(settings.lunch_end), zone).getTime();
    return settings.breaks.some((item) => isLunch(item.label) && toMinutes(item.start) < toMinutes(settings.lunch_end) && toMinutes(item.end) > toMinutes(settings.lunch_start))
      || eventsOn(day).some((event) => !event.pm && !event.ignored && !event.declined && !event.all_day && isLunch(event.title) && event.start < to && event.end > from);
  };
  // Blocks you locked stay where they are, so their time is not free (with the usual gap around them) and counts toward the day's most.
  const slots = freeSlotsByDay(dayList, settings, [...events.filter((event) => event.busy), ...pinned.map((block) => ({ start: block.start, end: block.end }))], zone, { now, hasLunch });
  const days = slots.map(({ day, slots: free, lunch }) => {
    const locked = pinned.filter((block) => dayOf(block.start, zone) === day);
    return { day, slots: own?.days.includes(day) ? [] : free, lunch, events: eventsOn(day), locked, used: Math.round(locked.reduce((sum, block) => sum + (block.end - block.start), 0) / MINUTE) };
  });
  // A paused client's work is not planned (Hand off / pause a client).
  const taken = new Set(own?.tasks);
  const tasks = (await store.listTasks({ state: 'open', limit: 2000, activeClients: true, hidden: true }))
    // A task of a series that is not showing yet is planned only by a plan that reaches its day to show.
    .filter((task) => !taken.has(task.id) && !(task.show_on && task.show_on > dayList.at(-1)));
  // A client's rhythm (the weekdays its work is planned on) goes with each of its tasks.
  const rhythms = new Map((await store.listClients({ status: 'all' })).filter((client) => client.rhythm?.length).map((client) => [client.id, client.rhythm]));
  const ranked = rankCandidates(tasks, { days: dayList, today }).map((task) => ({ ...task, rhythm: rhythms.get(task.client_id) ?? null }));
  const grouped = unit === 'project' ? groupByProject(ranked, { defaultMinutes: settings.default_task_minutes, maxMinutes: settings.max_block_minutes * 2 }) : ranked;
  const candidates = pinned.length ? afterPinned(grouped, pinned, settings.min_block_minutes) : grouped;
  return { settings, zone, days, candidates, problems, today, now, by: unit, tasks };
}

/** What is left to plan of each candidate once the time locked for it counts: a task or project with no estimate is done with, one with an estimate keeps the rest (if a block's worth is left). */
function afterPinned(candidates, pinned, minBlock) {
  return candidates.flatMap((candidate) => {
    const ids = new Set([candidate.id, ...(candidate.tasks || []).map((task) => task.id)]);
    const mine = pinned.filter((block) => ids.has(block.task_id) || (block.tasks || []).some((task) => ids.has(task.id)));
    if (!mine.length) return [candidate];
    const left = candidate.estimate == null ? 0 : candidate.estimate - Math.round(mine.reduce((sum, block) => sum + (block.end - block.start), 0) / MINUTE);
    return left >= minBlock ? [{ ...candidate, estimate: left, estimated: false, flexible: false }] : [];
  });
}

/** The blocks of a plan that are locked: they keep their time through a re-run or a revision. */
const pinnedOf = (plan) => plan.blocks.filter((block) => block.pinned && !block.removed);

// ------------------------------------------------------------------------------------------------------------ plans

// A plan waiting for the AI for longer than this gives up and keeps the rule-based one.
export const draftingTimeoutMs = 3 * 60_000;

/** A plan that has waited too long for the AI is settled as the rule-based plan, so nobody waits forever. */
export async function settleDrafting(store, plan) {
  if (plan.status === 'drafting' && Date.now() - Date.parse(`${plan.updated_at || plan.created_at || new Date().toISOString()}`.replace(' ', 'T').replace(/Z?$/, 'Z')) > draftingTimeoutMs) {
    return store.updatePlan(plan.id, { status: 'proposed', request: null, note: 'The AI did not answer in time, so this is the rule-based plan.' });
  }
  return plan;
}

/** A task as a plan by `by` sees it: its own title, or "Client - project" with the task listed under it. */
const unitOf = (task, by) => (by === 'project'
  ? { title: projectLabel({ client: task.client_name, project: task.project_name }), tasks: [{ id: task.id, title: task.title, url: task.url || null }] }
  : { title: task.title, tasks: undefined });

/** Gives every block an id, keeping the ones it has (a locked block's id stays what it was, and no new id repeats one). */
const withIds = (blocks) => {
  const taken = new Set(blocks.map((block) => block.id).filter(Boolean));
  let next = 0;
  return blocks.map((block) => {
    if (block.id) return block;
    do next += 1; while (taken.has(`b${next}`));
    taken.add(`b${next}`);
    return { ...block, id: `b${next}` };
  });
};

function summaryOf(blocks, deferred, days) {
  if (!blocks.length) return days.some((day) => day.slots.length) ? 'Nothing needs planning right now.' : 'There is no free time in this range.';
  const minutes = Math.round(blocks.reduce((sum, block) => sum + (block.end - block.start), 0) / MINUTE);
  const hours = `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
  return `${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'}, ${hours} of work${deferred.length ? `; ${deferred.length} did not fit` : ''}.`;
}

/**
 * A new plan for a day or a week. The rule-based plan is made at once, so there is always something to look at; when Claude
 * is wanted and the agent is running it is asked for a better one, and the plan stays "drafting" until that comes back.
 */
export async function createPlan(deps, { kind, date, by = null, instruction = null, claude = true, device = false, origin = null, own = null, now = Date.now() }) {
  const { store } = deps;
  const context = await buildContext(deps, { kind, date, by, now, own });
  // Nothing is planned in the past: a day before today, or a week that is over (a week that has begun is planned from today on).
  if ((kind === 'week' ? addDays(mondayOf(date), 6) : date) < context.today) fail(409, `Plans cannot be made for ${kind === 'week' ? 'a week' : 'a day'} before today`);
  if (!context.days.length) fail(409, kind === 'week' ? 'There are no working days left in that week' : 'That is not a day pm can plan');
  const drafted = await draftPlan(deps, context, { instruction, claude, device, now });
  // Kept for when the AI answers, so its blocks are held to the same days and tasks.
  if (own?.days.length && drafted.request) drafted.request.own = own;
  const days = context.days.map((item) => item.day);
  const plan = await store.createPlan({ user_id: deps.userId ?? null, kind, plan_by: context.by, origin, start_date: days[0], end_date: days.at(-1), instruction, ...drafted });
  if (drafted.status === 'drafting' && !device) await store.createLaunch({ action: 'plan', title: `Plan ${plan.start_date}`, options: { plan_id: plan.id } });
  return plan;
}

/**
 * The rule-based plan for a context, plus the request for the AI's when it is wanted and something can answer it: `pm agent`
 * (running Claude) when it is online, or, with `device`, the Apple app that asked, which answers with the model on its own device
 * and so needs no agent. A device request is kept on the plan (`via: 'device'`) for that app to take.
 */
async function draftPlan(deps, context, { instruction, claude, device = false, now, pinned = [] }) {
  const proposed = proposeBlocks({ days: context.days, candidates: context.candidates, settings: context.settings, zone: context.zone });
  const { deferred } = proposed;
  // Locked blocks are kept as they are; the rest is planned around them.
  const ready = withIds([...pinned, ...proposed.blocks].sort((a, b) => a.start - b.start));
  let note = null;
  let request = null;
  let status = 'proposed';
  if (claude && context.settings.use_claude) {
    if (device || await deps.agentOnline()) {
      request = planningRequest({ days: context.days, candidates: context.candidates, settings: context.settings, zone: context.zone, now, instruction, by: context.by });
      if (device) request.via = 'device';
      status = 'drafting';
    } else {
      note = 'Mac helper offline, so this is the rule-based plan. Start it with `pm agent install` to have AI plan.';
    }
  }
  return { status, source: 'rules', summary: summaryOf(ready, deferred, context.days), note, blocks: ready, deferred, considered: [...context.candidates.map((task) => task.id), ...pinned.map((block) => block.task_id)], request };
}

/**
 * Sets which calendar events this plan ignores (their keys). That frees their time at once, so the plan shows it, but the
 * blocks stay as they are, except any that now sit on an event you stopped ignoring: those go to "did not fit". To plan the
 * day again with the changes, use `rerunPlan`. A booked plan has to be unbooked first, since its blocks are on your calendar.
 */
export async function ignoreEvents(deps, plan, ignored, { now = Date.now() } = {}) {
  const { store } = deps;
  if (plan.status === 'locked') fail(409, 'Unbook the plan first: its blocks are on your calendar');
  const keys = [...new Set(ignored.map(String))];
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: keys });
  const events = context.days.flatMap((day) => day.events);
  if (keys.some((key) => !events.some((event) => event.key === key))) fail(400, 'One of those events is not in this plan any more');
  // Only an event you stopped ignoring can newly clash: a block you put over a meeting yourself stays.
  const unignored = new Set((plan.ignored_events || []).filter((key) => !keys.includes(key)));
  const busy = events.filter((event) => event.busy && !event.all_day && unignored.has(event.key));
  const kept = [];
  const deferred = [...plan.deferred];
  for (const block of plan.blocks.filter((item) => !item.removed)) {
    const clash = busy.find((event) => block.start < event.end && block.end > event.start);
    if (clash) deferred.push({ task_id: block.task_id, title: block.title, reason: `it overlaps ${clash.title}, which the planner counts again` });
    else kept.push(block);
  }
  return store.updatePlan(plan.id, { ignored_events: keys, blocks: kept, deferred, summary: summaryOf(kept, deferred, context.days), revision: plan.revision + 1 });
}

/**
 * Plans the day or week again from scratch: the same request (your instruction, if you gave one), the same settings, and
 * the events you ignored counted as free. Claude is asked again when it is on and the agent is running; the rules plan
 * comes first either way. Blocks you edited by hand are replaced, except the ones you locked: those stay as they are and the rest is
 * planned around them. A booked plan has to be unbooked first.
 */
export async function rerunPlan(deps, plan, { claude = true, device = false, now = Date.now() } = {}) {
  const { store } = deps;
  if (plan.status === 'locked') fail(409, 'Unbook the plan first: its blocks are on your calendar');
  const pinned = pinnedOf(plan);
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events, pinned });
  if (plan.end_date < context.today) fail(409, 'That plan is for days before today, so it cannot be planned again');
  const drafted = await draftPlan(deps, context, { instruction: plan.instruction, claude, device, now, pinned });
  const updated = await store.updatePlan(plan.id, { ...drafted, revision: plan.revision + 1 });
  if (drafted.status === 'drafting' && !device) await store.createLaunch({ action: 'plan', title: `Re-run plan ${plan.start_date}`, options: { plan_id: plan.id } });
  return updated;
}

/** What `pm agent` brings back from Claude. Valid blocks replace the rule-based ones; the rest is dropped with a note. */
export async function applyProposal(deps, plan, { output, error }) {
  const { store } = deps;
  const settled = (changes) => store.updatePlan(plan.id, { status: 'proposed', request: null, ...changes });
  if (error) return settled({ note: `The AI could not plan this (${String(error).slice(0, 200)}), so this is the rule-based plan.` });
  const pinned = pinnedOf(plan);
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, ignored: plan.ignored_events, pinned, own: plan.request?.own });
  const titles = new Map(context.candidates.map((task) => [task.id, task.title]));
  const parsed = parsePlanOutput(output, { zone: context.zone, titles });
  if (!parsed.ok) return settled({ note: `The AI's answer could not be read (${parsed.error}), so this is the rule-based plan.` });
  const { valid, problems } = validateBlocks(parsed.blocks, { slotsByDay: context.days, taskIds: new Set(titles.keys()), minMinutes: 10 });
  if (!valid.length && context.candidates.length && context.days.some((day) => day.slots.length)) {
    return settled({ note: 'None of the blocks the AI proposed fit your free time, so this is the rule-based plan.' });
  }
  // Said in words the person knows: the task's title and when the AI put it, never its id.
  const notes = [...parsed.dropped, ...problems.map((item) => `${item.block.title || 'A block'} at ${formatLocal(item.block.start, context.zone).slice(11)} was dropped: ${item.reason}`)];
  return settled({
    source: plan.request?.via === 'device' ? 'device' : 'claude',
    blocks: withIds([...pinned, ...valid.map((block) => ({ ...block, tasks: context.candidates.find((task) => task.id === block.task_id)?.tasks, id: undefined }))].sort((a, b) => a.start - b.start)), deferred: parsed.deferred,
    considered: [...context.candidates.map((task) => task.id), ...pinned.map((block) => block.task_id)], summary: parsed.summary || summaryOf([...pinned, ...valid], parsed.deferred, context.days), note: notes.length ? `The AI's plan was adjusted: ${notes.slice(0, 3).join('; ')}${notes.length > 3 ? `; and ${notes.length - 3} more` : ''}.` : null,
    revision: plan.revision + 1
  });
}

/** Asks the AI to change the plan the way you said. Needs the agent, unless an Apple app answers with the model on its device. */
export async function revisePlan(deps, plan, instruction, { device = false, now = Date.now() } = {}) {
  const { store } = deps;
  const pinned = pinnedOf(plan);
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events, pinned });
  if (plan.end_date < context.today) fail(409, 'That plan is for days before today, so it cannot be revised');
  if (!context.settings.use_claude) fail(409, 'AI is switched off in the planning settings');
  if (!device && !(await deps.agentOnline())) fail(409, 'Mac helper offline. Start it with `pm agent install`');
  const request = planningRequest({
    days: context.days, candidates: context.candidates, settings: context.settings, zone: context.zone, now, instruction, by: context.by,
    previous: { blocks: plan.blocks.filter((block) => !block.removed && !block.pinned) }
  });
  if (device) request.via = 'device';
  const updated = await store.updatePlan(plan.id, { status: 'drafting', request, instruction, note: null });
  if (!device) await store.createLaunch({ action: 'plan', title: `Revise plan ${plan.start_date}`, options: { plan_id: plan.id } });
  return updated;
}

/**
 * Saves blocks you edited by hand. They have to be possible (free time, no overlaps); otherwise nothing is saved. Blocks
 * that were already on the calendar and are now gone are kept, marked removed, until the next booking deletes their events.
 */
export async function editBlocks(deps, plan, edited, { now = Date.now(), extra = {}, units = null } = {}) {
  const { store } = deps;
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events });
  const known = new Map(plan.blocks.filter((block) => !block.removed).map((block) => [block.id, block]));
  // What each id stands for: a task, or in a plan by project, a project and its tasks.
  const tasks = new Map(context.candidates.map((task) => [task.id, { title: task.title, tasks: task.tasks }]));
  for (const block of known.values()) tasks.set(block.task_id, { title: block.title, tasks: block.tasks });
  // A project put in by hand comes with the tasks it is time for.
  for (const [id, unit] of units || []) tasks.set(id, unit);
  const added = [];
  for (const item of edited) if (!tasks.has(Number(item.task_id))) added.push(Number(item.task_id));
  for (const id of added) {
    const task = await store.getTask(id);
    if (!task || task.state === 'done') fail(400, `Task ${id} cannot be planned`);
    tasks.set(id, unitOf(task, plan.plan_by));
  }
  const candidate = edited.map((item) => ({
    id: item.id || null, task_id: Number(item.task_id), title: tasks.get(Number(item.task_id))?.title, tasks: tasks.get(Number(item.task_id))?.tasks, start: Number(item.start), end: Number(item.end),
    reason: String(item.reason || '').slice(0, 200), event: known.get(item.id)?.event,
    // A client that does not say keeps the lock a block already had, and a block that is on the calendar is locked until you say otherwise.
    pinned: (item.pinned ?? known.get(item.id)?.pinned ?? Boolean(known.get(item.id)?.event)) ? true : undefined
  }));
  // Where a block goes is up to you: over a meeting, outside working hours or on another block is allowed (the screen warns), but it has to be on a day the plan covers.
  const planDayList = context.days.map((day) => day.day);
  const offPlan = candidate.find((block) => Number.isFinite(block.start) && Number.isFinite(block.end) && block.end > block.start && !(planDayList.includes(dayOf(block.start, context.zone)) && planDayList.includes(dayOf(block.end - 1, context.zone))));
  if (offPlan) fail(400, `Not saved: ${offPlan.title || `task ${offPlan.task_id}`} is not on a day this plan covers`);
  const { valid, problems } = validateBlocks(candidate, { slotsByDay: context.days, taskIds: new Set(tasks.keys()), minMinutes: 5, freeTime: false, overlap: true });
  if (problems.length) fail(400, `Not saved: ${problems.slice(0, 2).map((item) => `${item.block.title || `task ${item.block.task_id}`} ${item.reason}`).join('; ')}`);
  const blocks = withIds(valid.map((block) => ({ ...block, id: block.id || `n${Math.random().toString(36).slice(2, 7)}` })));
  const kept = new Set(blocks.map((block) => block.id));
  const orphans = [...known.values()].filter((block) => block.event && !kept.has(block.id)).map((block) => ({ ...block, removed: true }));
  const leftover = plan.blocks.filter((block) => block.removed && block.event);
  return store.updatePlan(plan.id, {
    blocks: [...blocks, ...orphans, ...leftover.filter((block) => !orphans.some((orphan) => orphan.id === block.id))],
    status: plan.status === 'locked' ? 'proposed' : plan.status, source: plan.source === 'claude' ? 'claude' : plan.source,
    summary: summaryOf(blocks, extra.deferred ?? plan.deferred, context.days), revision: plan.revision + 1, ...extra
  });
}

/** Free time a plan's own blocks have not used, by day, with the minutes the blocks already take (they count against the day's most). */
function leftoverSlots(context, live) {
  return context.days.map((day) => ({
    day: day.day,
    used: Math.round(live.filter((block) => dayOf(block.start, context.zone) === day.day).reduce((sum, block) => sum + (block.end - block.start), 0) / MINUTE),
    slots: day.slots.flatMap((slot) => {
      const inside = live.filter((block) => block.start < slot.end && block.end > slot.start).sort((a, b) => a.start - b.start);
      const pieces = [];
      let cursor = slot.start;
      for (const block of inside) {
        if (block.start > cursor) pieces.push({ start: cursor, end: block.start });
        cursor = Math.max(cursor, block.end + context.settings.buffer_minutes * MINUTE);
      }
      if (cursor < slot.end) pieces.push({ start: cursor, end: slot.end });
      return pieces.filter((piece) => piece.end - piece.start >= context.settings.min_block_minutes * MINUTE);
    })
  }));
}

/** Puts one unit (a task, or a project with its tasks) in the first free time the plan has left, `minutes` long (capped at the longest block). */
async function placeUnit(deps, plan, context, unit, minutes, now) {
  const live = plan.blocks.filter((block) => !block.removed);
  const { blocks } = proposeBlocks({
    days: leftoverSlots(context, live), settings: { ...context.settings, max_focus_minutes: 1440 },
    candidates: [{ id: unit.id, title: unit.title, tasks: unit.tasks, estimate: Math.min(minutes, context.settings.max_block_minutes), due: null, planned: null, why: ['added by you'] }]
  });
  if (!blocks.length) fail(409, 'There is no free time left for that');
  return editBlocks(deps, plan, [...live, ...blocks.map((block) => ({ ...block, id: null }))], { now, units: new Map([[unit.id, { title: unit.title, tasks: unit.tasks }]]) });
}

/** Adds one task to a plan, in the first free time it fits (or `minutes` long). */
export async function addTaskToPlan(deps, plan, taskId, { minutes = null, now = Date.now() } = {}) {
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events });
  const task = await deps.store.getTask(taskId);
  if (!task || task.state === 'done') fail(400, 'That task cannot be planned');
  return placeUnit(deps, plan, context, { id: task.id, ...unitOf(task, plan.plan_by) }, minutes || task.estimate_minutes || task.source_estimate_minutes || context.settings.default_task_minutes, now);
}

/** The projects with work to plan that the plan has no block for yet (a plan by project; a client's own work stands in for a task with no project). */
function projectsOf(context, plan) {
  const planned = new Set(plan.blocks.filter((block) => !block.removed).flatMap((block) => [block.task_id, ...(block.tasks || []).map((task) => task.id)]));
  const units = projectUnits(context.tasks, { defaultMinutes: context.settings.default_task_minutes, maxMinutes: context.settings.max_block_minutes * 2 });
  return units.map((unit) => ({ unit, absent: !unit.task_ids.some((id) => planned.has(id)) }));
}

/**
 * Adds a project to a plan by project, whether or not it ranked: a block of time on it, with the tasks it is time for, in the first free
 * time left. `projectId` names it, or `clientId` for a client's work that has no project. A project the plan already has a block for is refused.
 */
export async function addProjectToPlan(deps, plan, { projectId = null, clientId = null }, { minutes = null, now = Date.now() } = {}) {
  if (plan.plan_by !== 'project') fail(409, 'This plan is by task: add a task');
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events });
  const found = projectsOf(context, plan).find(({ unit: item }) => (projectId ? item.project_id === projectId : !item.project_id && item.client_id === clientId));
  if (!found) fail(400, 'That project has nothing to plan');
  if (!found.absent) fail(409, 'That project is already in the plan');
  return placeUnit(deps, plan, context, found.unit, minutes || found.unit.estimate, now);
}


/**
 * Brings a plan that already exists up to date, for planning ahead: what still works stays where it is (booked or not), what no longer
 * works goes (the task is done, waiting or blocked, or a meeting now sits on its time), and what is new since the plan was made
 * (tasks it never weighed) or no longer fits is placed in the time that is left. It never starts over, so nothing you moved or
 * took out by hand comes back. Returns `{ plan, changes }`, `changes` being null when nothing needed to change. A booked plan whose
 * blocks change is a proposal again (as after any edit): its events stay on the calendar until it is booked again. On the days of `own`
 * (planned by the person themselves) its blocks are left exactly as they are and nothing is added.
 */
export async function adjustPlan(deps, plan, { now = Date.now(), own = null } = {}) {
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events, own });
  if (plan.end_date < context.today) fail(409, 'That plan is for days before today, so it cannot be adjusted');
  const wanted = new Map(context.candidates.map((task) => [task.id, task]));
  // Planned by project, a block is named after the project's best task; when that one is finished the project's next best is its name.
  const leadOf = new Map(context.candidates.flatMap((task) => (task.tasks || []).map((item) => [item.id, task.id])));
  const renamed = new Set();
  const all = plan.blocks.filter((block) => !block.removed);
  const aside = all.filter((block) => own?.days.includes(dayOf(block.start, context.zone)));
  const live = all.filter((block) => !aside.includes(block)).map((block) => {
    const lead = wanted.has(block.task_id) ? null : (block.tasks || []).map((item) => leadOf.get(item.id)).find(Boolean);
    if (lead) renamed.add(lead);
    return lead ? { ...block, task_id: lead } : block;
  });
  const { valid, problems } = validateBlocks(live, { slotsByDay: context.days, taskIds: new Set(wanted.keys()), minMinutes: 5 });
  const weighed = new Set([...(plan.considered ?? [...all.map((block) => block.task_id), ...plan.deferred.map((item) => item.task_id)]), ...renamed]);
  const kept = new Set([...aside, ...valid].map((block) => block.task_id));
  // What is lost: blocks that no longer work. Still wanted ones are placed again; the rest are gone.
  const lost = problems.map((item) => item.block);
  const gone = lost.filter((block) => !wanted.has(block.task_id));
  const displaced = [...new Set(lost.filter((block) => wanted.has(block.task_id)).map((block) => block.task_id))].map((id) => {
    const minutes = Math.round(lost.filter((block) => block.task_id === id).reduce((sum, block) => sum + (block.end - block.start), 0) / MINUTE);
    return { ...wanted.get(id), estimate: minutes, estimated: false, flexible: false };
  });
  const fresh = context.candidates.filter((task) => !weighed.has(task.id) && !kept.has(task.id) && !displaced.some((item) => item.id === task.id));
  const { blocks: placed, deferred: unplaced } = proposeBlocks({
    days: leftoverSlots(context, valid), candidates: [...displaced, ...fresh], settings: context.settings, zone: context.zone
  });
  const week = plan.kind === 'week';
  const placedFor = (id) => placed.filter((block) => block.task_id === id);
  const changes = {
    added: fresh.filter((task) => placedFor(task.id).length).map((task) => ({ title: task.title, start: placedFor(task.id)[0].start })),
    moved: displaced.filter((task) => placedFor(task.id).length).map((task) => ({ title: task.title, start: placedFor(task.id)[0].start })),
    removed: [
      ...gone.map((block) => ({ title: block.title, reason: own?.tasks.includes(block.task_id) ? 'it is in your own plan' : 'it is done, waiting or no longer needs planning' })),
      ...displaced.filter((task) => !placedFor(task.id).length).map((task) => ({ title: task.title, reason: 'it no longer fits (a meeting or a change to your free time)' }))
    ],
    unplaced: fresh.filter((task) => !placedFor(task.id).length).map((task) => ({ title: task.title }))
  };
  const none = !Object.values(changes).some((list) => list.length);
  if (none) return { plan, changes: null };
  const deferred = [
    ...plan.deferred.filter((item) => wanted.has(item.task_id) && !placedFor(item.task_id).length),
    ...unplaced.filter((item) => !displaced.some((task) => task.id === item.task_id) || !placedFor(item.task_id).length).map((item) => ({ task_id: item.task_id, reason: item.reason }))
  ].filter((item, index, all) => all.findIndex((other) => other.task_id === item.task_id) === index);
  const note = adjustmentNote(changes, { zone: context.zone, week });
  const updated = await editBlocks(deps, plan, [...aside, ...valid, ...placed.map((block) => ({ ...block, id: null }))], {
    now, extra: { deferred, considered: context.candidates.map((task) => task.id), note }
  });
  return { plan: updated, changes: { ...changes, zone: context.zone, week } };
}

// -------------------------------------------------------------------------------------------------------------- lock

/**
 * The calendar booked plans are written to: the one you chose in the planning settings, else the main calendar of the first
 * connected account that can write to one. pm never makes a calendar of its own.
 */
async function targetCalendar(deps, settings) {
  const { store, credentials } = deps;
  const use = deps.userId ? await googleUse(store, deps.userId) : () => ({ calendar: true });
  // Events are never added to a Google account this person switched off for calendars.
  const calendars = (await store.listCalendars()).filter((calendar) => use(calendar.account_id).calendar);
  const tokenFor = (accountId) => googleCredentials(credentials).find((item) => item.accountId === accountId)?.token;
  const writable = (calendar) => ['owner', 'writer'].includes(calendar.access_role);
  if (settings.target_calendar) {
    const chosen = calendars.find((item) => item.account_id === settings.target_calendar.account_id && item.google_id === settings.target_calendar.calendar_id);
    if (!chosen) fail(409, 'The calendar you chose for planned events is not in your calendar list any more, or its Google account is switched off for calendars (Accounts). Pick another in the planning settings');
    if (!writable(chosen)) fail(409, `You can only read ${chosen.name}, so events cannot be added to it. Pick another in the planning settings`);
    const token = tokenFor(chosen.account_id);
    if (!token) fail(409, `${chosen.account_login} is not connected right now`);
    return { calendar: chosen, token };
  }
  if (!googleCredentials(credentials).length) fail(409, 'Connect a Google account under Accounts first');
  const main = calendars.find((item) => item.is_primary && writable(item) && tokenFor(item.account_id));
  if (!main) fail(409, 'Choose which calendar to add planned events to in the planning settings');
  return { calendar: main, token: tokenFor(main.account_id) };
}

/** Planned by project, an event is only two links to the project in pm (in the app, and on the web): the detail lives there. Otherwise, the task and why. */
function eventDescription(task, block, listed = [], { links, locale, zone } = {}) {
  // Every description ends with a blank line and when pm added the event, in the planning time zone by its plain name ("Central",
  // not "CST"; the long name without "Standard Time" or "Daylight Time", which a zone with no name of its own keeps as "GMT+11").
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone || 'UTC', timeZoneName: 'long', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).formatToParts(Date.now()).map((part) => [part.type, part.value]));
  const name = parts.timeZoneName.replace(/\s+(Standard|Daylight|Summer)?\s*Time$/, '').replace('Coordinated Universal', 'UTC');
  const added = `Added by pm on ${parts.weekday}, ${parts.month} ${parts.day} @ ${parts.hour}:${parts.minute} ${parts.dayPeriod} ${name}`;
  // Google Calendar reads a few HTML tags in a description, so each link is an anchor and a line break separates them.
  if (links) {
    const anchor = (url) => { const safe = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); return `<a href="${safe}">${safe}</a>`; };
    return `${[links.app ? `App: ${anchor(links.app)}` : null, `Web: ${anchor(links.web)}`].filter(Boolean).join('<br>')}<br><br>${added}`;
  }
  return [
    [task?.client_name, task?.project_name].filter(Boolean).join(', '), block.reason ? `Why now: ${localizeTimes(block.reason, locale)}` : null,
    listed.length ? `Tasks:\n${listed.map((item) => `- ${item.title}${item.url ? ` ${item.url}` : ''}`).join('\n')}` : task?.url ? `Task: ${task.url}` : null,
  ].filter(Boolean).join('\n') + `\n\n${added}`;
}

/** A project's page in pm: on the web by its id, and one that opens the Apple app (null when its slugs are unknown). */
async function projectLinks(store, task, base) {
  const project = await store.getProject(task.project_id).catch(() => null);
  const clientSlug = project?.client_slug || task.client_slug;
  // The app's own link. Some calendars only make https addresses clickable; pm's /open page (web/app/open) is the https way in if this one is not.
  const app = project?.slug && clientSlug ? `seferpm://project/${clientSlug}/${project.slug}` : null;
  return { web: `${base}/projects/${task.project_id}`, app };
}

/** Whether an address can be opened from a calendar on another device: not localhost, not a bare or .loc/.local name. */
const reachable = (address) => {
  try {
    const { hostname } = new URL(address);
    return hostname.includes('.') && !/\.(loc|local|localhost|internal)$/.test(hostname) && !/^(127\.|10\.|192\.168\.)/.test(hostname);
  } catch { return false; }
};

/**
 * Where pm's web app is, for links in calendar events: the setting, else the first address a calendar can reach (the one you book
 * from, then PUBLIC_APP_URL, then PM_WEB_URLS), so booking from the local stack or an app that sends no address still links to the
 * real domain, else whatever address is known, else the local stack.
 */
export const appBase = (settings, origin, env = process.env) => {
  const own = /^https?:\/\/[^\s/]+$/.test(origin || '') ? [origin] : [];
  const known = [env.PUBLIC_APP_URL, ...String(env.PM_WEB_URLS || '').split(',')].map((item) => String(item || '').trim().replace(/\/+$/, '')).filter(Boolean);
  const all = [...own, ...known];
  return settings.app_url || all.find(reachable) || all[0] || 'http://localhost:9102';
};

/** Writes the plan to the calendar: one event per block, updating the ones already there and deleting the ones you removed. */
export async function lockPlan(deps, plan, { origin } = {}) {
  const { store, fetch } = deps;
  const google = deps.google || realGoogle;
  const settings = await loadPlanning(store, deps.userId);
  const zone = planningZone(settings);
  const live = plan.blocks.filter((block) => !block.removed);
  if (!live.length) fail(409, 'There is nothing in this plan to book');
  const { calendar, token } = await targetCalendar(deps, settings);
  // A newer plan for the same days replaces the older one.
  for (const other of await store.listPlans({ from: plan.start_date, to: plan.end_date, status: 'locked' })) {
    if (other.id !== plan.id) await unlockPlan(deps, other, { status: 'discarded' });
  }
  const done = [];
  for (const block of live) {
    const task = await store.getTask(block.task_id);
    const body = google.eventBody(block, { plan, timeZone: zone, description: eventDescription(task, block, block.tasks || [], { links: plan.plan_by === 'project' && task?.project_id ? await projectLinks(store, task, appBase(settings, origin)) : null, locale: deps.locale, zone }), prefix: settings.event_prefix });
    let event = block.event;
    if (event && event.account_id === calendar.account_id && event.calendar_id === calendar.google_id) {
      try {
        await google.patchEvent(token, event.calendar_id, event.id, body, { fetch });
      } catch (error) {
        if (![404, 410].includes(error.status)) throw error;
        event = null; // deleted from the calendar meanwhile: make it again
      }
    } else if (event) {
      await removeBlockEvent(deps, event);
      event = null;
    }
    if (!event) {
      const created = await google.insertEvent(token, calendar.google_id, body, { fetch });
      event = { account_id: calendar.account_id, calendar_id: calendar.google_id, id: created.id };
    }
    done.push({ ...block, event });
  }
  for (const block of plan.blocks.filter((item) => item.removed && item.event)) await removeBlockEvent(deps, block.event);
  // What was planned is remembered: a day for tasks without one, and how long it took to plan for ones without an estimate.
  // A block for a project says nothing about how long each of its tasks takes, so those only get the day.
  const byProject = plan.plan_by === 'project';
  const byTask = new Map();
  for (const block of done) {
    for (const taskId of byProject ? (block.tasks || [{ id: block.task_id }]).map((item) => item.id) : [block.task_id]) byTask.set(taskId, [...(byTask.get(taskId) || []), block]);
  }
  for (const [taskId, taskBlocks] of byTask) {
    const task = await store.getTask(taskId);
    if (!task) continue;
    const changes = {};
    if (!task.planned_for) changes.planned_for = dayOf(Math.min(...taskBlocks.map((block) => block.start)), zone);
    if (!byProject && !task.estimate_minutes && !task.source_estimate_minutes) changes.estimate_minutes = Math.round(taskBlocks.reduce((sum, block) => sum + (block.end - block.start), 0) / MINUTE);
    if (Object.keys(changes).length) await store.updateTask(taskId, changes);
  }
  clearEventCache();
  return store.updatePlan(plan.id, { status: 'locked', blocks: done, locked_at: new Date().toISOString().slice(0, 19).replace('T', ' '), request: null });
}

async function removeBlockEvent(deps, event) {
  const credential = googleCredentials(deps.credentials).find((item) => item.accountId === event.account_id);
  if (!credential) return false;
  await (deps.google || realGoogle).removeEvent(credential.token, event.calendar_id, event.id, { fetch: deps.fetch });
  return true;
}

/** Takes the plan's events off the calendar; the plan stays so you can book it again. */
export async function unlockPlan(deps, plan, { status = 'proposed' } = {}) {
  for (const block of plan.blocks) if (block.event) await removeBlockEvent(deps, block.event);
  clearEventCache();
  // What was booked stays put when it is booked again: a re-run plans around it until you unlock a block yourself.
  return deps.store.updatePlan(plan.id, { status, blocks: plan.blocks.filter((block) => !block.removed).map(({ event: _event, ...block }) => ({ ...block, pinned: true })), locked_at: null });
}

// ------------------------------------------------------------------------------------------------------ for the app

const iso = (ms) => new Date(ms).toISOString();
const when = (ms, zone, name) => ({ [name]: iso(ms), [`${name}_local`]: formatLocal(ms, zone) });

/** A plan as the web app and CLI see it: instants as ISO text, with the day's events and free time beside the blocks. */
export async function describePlan(deps, plan, { now = Date.now() } = {}) {
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events });
  const live = plan.blocks.filter((block) => !block.removed);
  return {
    id: plan.id, kind: plan.kind, by: plan.plan_by || 'task', origin: plan.origin || null, start_date: plan.start_date, end_date: plan.end_date, status: plan.status, source: plan.source, summary: localizeTimes(plan.summary, deps.locale),
    note: localizeTimes(plan.note, deps.locale), device_request: plan.status === 'drafting' && plan.request?.via === 'device' ? { system: plan.request.system, prompt: plan.request.prompt } : null, instruction: plan.instruction, revision: plan.revision, locked_at: plan.locked_at, zone: context.zone,
    settings: { work_start: context.settings.work_start, work_end: context.settings.work_end },
    rules: describeRules(context.settings, deps.locale),
    blocks: live.map((block) => ({ id: block.id, task_id: block.task_id, title: block.title, ...blockClient(context.tasks, block.task_id), tasks: (block.tasks || []).map(({ id, title }) => ({ id, title })), ...when(block.start, context.zone, 'start'), ...when(block.end, context.zone, 'end'), minutes: Math.round((block.end - block.start) / MINUTE), reason: localizeTimes(block.reason, deps.locale), on_calendar: Boolean(block.event), pinned: Boolean(block.pinned) })),
    deferred: plan.deferred.map((item) => ({ ...item, reason: localizeTimes(item.reason, deps.locale), title: item.title || context.candidates.find((task) => task.id === item.task_id)?.title || null })),
    days: context.days.map((day) => ({
      day: day.day,
      events: day.events.map((event) => ({ id: event.id, key: event.key, ignored: Boolean(event.ignored), title: event.title, ...when(event.start, context.zone, 'start'), ...when(event.end, context.zone, 'end'), busy: event.busy, free: Boolean(event.free), all_day: event.all_day, calendar: event.calendar_name, color: event.color, pm: event.pm })),
      lunch: day.lunch ? { ...when(day.lunch.start, context.zone, 'start'), ...when(day.lunch.end, context.zone, 'end') } : null,
      free: day.slots.map((slot) => ({ ...when(slot.start, context.zone, 'start'), ...when(slot.end, context.zone, 'end') }))
    })),
    candidates: context.candidates.map(({ id, title, client, project, client_color: clientColor, why, estimate, due, tasks }) => ({ id, title, client, project, client_color: clientColor ?? null, why, estimate, due, tasks: tasks?.map(({ id: taskId, title: taskTitle }) => ({ id: taskId, title: taskTitle })) })),
    // Every project with work to plan that has no block yet, ranked or not: what "Add a project" offers (empty in a plan by task).
    projects: plan.plan_by === 'project' ? projectsOf(context, plan).filter(({ absent }) => absent).map(({ unit }) => ({ key: unit.project_id ? `p${unit.project_id}` : `c${unit.client_id ?? 0}`, project_id: unit.project_id ?? null, client_id: unit.client_id ?? null, title: unit.title, client: unit.client, project: unit.project, client_color: unit.client_color ?? null, open: unit.task_ids.length })) : [],
    problems: context.problems
  };
}

/**
 * The phone number to message for a birthday (the Message button): `account` is the Google account the event is on (the event's `account`),
 * `contact` its `birthday_contact`, `name` whose birthday it is. `{ phone }` is null when there is none to find; `reconnect` says the account
 * was connected before contacts were asked for, and `problem` that Google refused. Nothing of the contact is kept.
 */
export async function birthdayContact(deps, { account, contact, name }) {
  const google = deps.google || realGoogle;
  const credential = googleCredentials(deps.credentials).find((item) => item.label === account);
  if (!credential) return { phone: null, problem: `${account || 'That Google account'} is not connected right now` };
  if (!realGoogle.hasContactsScope(credential.scopes)) return { phone: null, reconnect: true };
  try {
    return { phone: await google.findContactPhone(credential.token, { contact, name, fetch: deps.fetch }) };
  } catch (error) {
    return { phone: null, problem: error.message };
  }
}
