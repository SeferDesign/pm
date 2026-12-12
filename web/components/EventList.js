'use client';

import { CalendarDays, Video } from 'lucide-react';
import { formatDate, linkTarget } from '../lib/format.js';
import { listedDay } from '../lib/schedule.js';
import { useClock } from './LocaleProvider.js';

/** When an event is, on the day it is listed under: "9:00 AM – 9:30 AM", "From 11:00 PM", "Until 2:00 AM" or "All day". */
export function eventTime(event, day, clock) {
  const [startDay, endDay] = [event.start_local.slice(0, 10), event.end_local.slice(0, 10)];
  if (event.all_day) return endDay > startDay ? `All day, through ${formatDate(endDay)}` : 'All day';
  if (startDay === day && endDay === day) return `${clock(event.start_local)} – ${clock(event.end_local)}`;
  if (startDay === day) return `From ${clock(event.start_local)}`;
  if (endDay === day) return `Until ${clock(event.end_local)}`;
  return 'All day';
}

/** One calendar event, as a row in the same list as tasks (events are read from your calendar: pm shows them, it does not change them). */
export function EventRow({ event, day }) {
  const clock = useClock();
  return (
    <li className="task-row" data-event={event.key}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="pt-0.5"><CalendarDays className="size-4 shrink-0" style={{ color: event.color || undefined }} aria-label="Event" /></div>
        <div className="min-w-0">
          <span className="task-title">{event.title}</span>
          <div className="task-meta">
            <span className="text-foreground">{eventTime(event, day, clock)}</span>
            {event.calendar ? <span>{event.calendar}</span> : null}
            {event.location ? <span>{event.location}</span> : null}
            {event.free ? <span>Free</span> : null}
          </div>
        </div>
      </div>
      {event.video_url ? (
        <div className="task-actions">
          <a href={event.video_url} {...linkTarget(event.video_url)} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><Video className="size-3.5" aria-hidden="true" />Join</a>
        </div>
      ) : null}
    </li>
  );
}

/** Events on a day (`day`), or a few days (each under the day `listedDay` gives, as of `today`), as a list. */
export default function EventList({ events, day, today, empty = null }) {
  if (!events?.length) return empty ? <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p> : null;
  return (
    <ul className="task-list">
      {events.map((event) => {
        const shown = day ?? listedDay(event, today);
        return <EventRow key={`${event.key}-${shown}`} event={event} day={shown} />;
      })}
    </ul>
  );
}
