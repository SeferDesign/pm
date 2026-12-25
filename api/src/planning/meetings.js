// Reads beside the plan: meetings starting soon, who has been at a client's, and what was finished when.
import { gatherEvents } from './service.js';
import { loadPlanning, planningZone } from './settings.js';
import { addDays, dayOf, formatLocal, instantAt } from './time.js';
import { placeFor } from '../meeting-place.js';
import { meetingAttendees } from '../workflows/follow-up.js';

const MINUTE = 60_000;

/**
 * The meetings with a video call that are on now or start within `ahead` minutes, for the Mac app to suggest recording. Only
 * ones you are going to: not declined, not all-day, not events pm made. Each carries what is needed to guess which client or
 * project it is for (the invitation's title, text and guests).
 */
export async function upcomingMeetings(deps, { now = Date.now(), ahead = 180, behind = 15 } = {}) {
  const settings = await loadPlanning(deps.store, deps.userId);
  const { events, problems } = await gatherEvents(deps, { from: now - behind * MINUTE, to: now + ahead * MINUTE, settings });
  const meetings = events
    .filter((event) => event.video && !event.all_day && !event.pm && !event.declined && event.end > now && event.start <= now + ahead * MINUTE)
    .map((event) => ({
      key: event.key, title: event.title, start: new Date(event.start).toISOString(), end: new Date(event.end).toISOString(),
      start_local: formatLocal(event.start, planningZone(settings)), video_url: event.video.url, provider: event.video.provider,
      attendees: event.attendees, description: event.description, calendar: event.calendar_name
    }));
  return { meetings, problems };
}

/** Who has been at a client's meetings: the attendees of its meeting notes, and the guests of past and near invitations that look like it. Most often first. */
export async function pastAttendees(deps, client) {
  const { store } = deps;
  const people = new Map();
  const add = (name, email) => {
    const key = (email || name || '').toLowerCase();
    if (!key) return;
    const found = people.get(key) || { name: null, email: email || null, times: 0 };
    found.name ||= name || null;
    found.times += 1;
    people.set(key, found);
  };
  for (const note of await store.listPmNotes({ clientId: client.id, full: true })) {
    for (const name of meetingAttendees(note.content)) add(name.replace(/\s*<[^>]*>/, '').trim(), name.match(/[\w.+-]+@[\w.-]+/)?.[0]);
  }
  const zone = planningZone(await loadPlanning(store, deps.userId));
  const today = dayOf(Date.now(), zone);
  const projects = await store.listProjects({ clientId: client.id, status: 'all' });
  const { events } = await gatherEvents(deps, { from: instantAt(addDays(today, -60), 0, zone).getTime(), to: instantAt(addDays(today, 14), 0, zone).getTime(), staleOk: true }).catch(() => ({ events: [] }));
  const clients = await store.listClients({ status: 'all' });
  for (const event of events) {
    if (event.all_day || event.declined || !event.attendees?.length || placeFor(event, clients, projects)?.client !== client.slug) continue;
    for (const guest of event.attendees) add(guest.name, guest.email);
  }
  return [...people.values()].sort((a, b) => b.times - a.times).slice(0, 50).map(({ name, email }) => ({ name, email }));
}

/**
 * The tasks finished on each day from `from` to `to` (inclusive, "YYYY-MM-DD", the day in your planning time zone), for the days that
 * are past on the Upcoming calendar: { days: { "2026-12-10": [task, …] } }, the latest first. Tasks closed as not planned and pull
 * requests are not counted: this is what you got done.
 */
export async function completedTasks(deps, { from, to }) {
  const zone = planningZone(await loadPlanning(deps.store, deps.userId));
  const found = await deps.store.listTasks({ state: 'done', finishedSince: instantAt(from, 0, zone).toISOString(), limit: 2000 });
  const days = {};
  for (const task of found) {
    if (task.kind === 'pr' || task.outcome === 'not_planned' || !task.completed_at) continue;
    const day = dayOf(Date.parse(task.completed_at), zone);
    if (day >= from && day <= to) (days[day] ||= []).push(task);
  }
  return { days, zone };
}
