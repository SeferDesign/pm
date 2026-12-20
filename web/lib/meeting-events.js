// When a calendar event is worth a note or a recording, and where to start one from it. The Apple app has the same rule.

const DAY = 24 * 60 * 60 * 1000;

/** How far from now (ahead or back) a meeting is still offered a note: two days. */
export const meetingWindow = 2 * DAY;

/** The names of an event's guests (not you), as the note's Attendees line would have them: the name, else the address. */
export function guestNames(event) {
  return (event.attendees || []).map((guest) => guest.name || guest.email).filter(Boolean);
}

/** Whether the event involves other people (it has guests, and is not an all-day one) and is on now, soon or lately. */
export function wantsMeetingNote(event, now = Date.now()) {
  if (event.all_day || !(event.attendees || []).length) return false;
  const [start, end] = [Date.parse(event.start), Date.parse(event.end)];
  if (Number.isNaN(start) || Number.isNaN(end)) return false;
  return end >= now - meetingWindow && start <= now + meetingWindow;
}

/** New Meeting, with the client (and project) pm thinks the event is for, its title, the day and its guests filled in to change. */
export function meetingNoteHref(event, day) {
  const query = new URLSearchParams();
  if (event.place?.client) query.set('client', event.place.client);
  if (event.place?.project) query.set('project', String(event.place.project));
  if (event.place?.reason) query.set('why', event.place.reason);
  if (event.title) query.set('title', event.title);
  if (day) query.set('date', day);
  const names = guestNames(event);
  if (names.length) query.set('attendees', names.join(', '));
  return `/workflows/meeting?${query}`;
}
