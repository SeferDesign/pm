'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, Clock, Video } from 'lucide-react';
import { Badge, ColorDot } from '@seferdesign/ui';
import { eventPlace, formatDate, linkTarget, nowLocal } from '../lib/format.js';
import { eventEnded, listedDay } from '../lib/schedule.js';
import { isBirthday } from '../lib/birthday.js';
import BirthdayStrip from './BirthdayStrip.js';
import EventDetails from './EventDetails.js';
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

/** The time now as local text, kept current each minute; null until the page is in the browser (the server's clock is not yours). */
export function useNowLocal() {
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(nowLocal());
    const timer = setInterval(() => setNow(nowLocal()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** One calendar event, as a row in the same list as tasks (events are read from your calendar: pm shows them, it does not change them). */
export function EventRow({ event, day }) {
  const clock = useClock();
  const [open, setOpen] = useState(false);
  // An event that has already happened today is shown quieter: greyed, and said to be over for a screen reader.
  const ended = eventEnded(event, day, useNowLocal());
  return (
    <>
      <li className="task-row event-row relative" data-event={event.key} data-ended={ended || undefined}>
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className={`pt-0.5 ${ended ? 'opacity-50' : ''}`}><CalendarDays className="size-4 shrink-0" style={{ color: event.color || undefined }} aria-label="Event" /></div>
          <div className="min-w-0">
            {/* The title is the button; its ::after covers the whole row, so the row opens the event's details (Join sits above it). */}
            <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog"
              className={`task-title cursor-pointer text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-inset focus-visible:after:ring-ring/50 ${ended ? 'text-muted-foreground' : ''}`}>
              {ended ? <span className="sr-only">Ended: </span> : null}{event.title}
            </button>
            <div className="task-meta">
              {eventPlace(event.location) ? <span>{eventPlace(event.location)}</span> : null}
              {event.free ? <span>Free</span> : null}
            </div>
          </div>
        </div>
        <div className="task-actions">
          {event.calendar ? <Badge variant="outline" className="gap-1.5 px-1.5 py-0 text-[11px] font-normal text-muted-foreground">{event.color ? <ColorDot color={event.color} className="size-2" /> : null}{event.calendar}</Badge> : null}
          <span className={`inline-flex items-center gap-1 text-xs font-medium ${ended ? 'text-muted-foreground' : 'text-foreground'}`}><Clock className="size-3" aria-hidden="true" />{eventTime(event, day, clock)}</span>
          {event.video_url ? (
            <a href={event.video_url} {...linkTarget(event.video_url)} className="relative z-10 inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"><Video className="size-3.5" aria-hidden="true" />Join</a>
          ) : null}
        </div>
      </li>
      {open ? <EventDetails event={event} day={day} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}

/** Events on a day (`day`), or a few days (each under the day `listedDay` gives, as of `today`), as a list; birthdays are a small strip above it. */
export default function EventList({ events, day, today, empty = null }) {
  if (!events?.length) return empty ? <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p> : null;
  const birthdays = events.filter(isBirthday);
  const listed = events.filter((event) => !isBirthday(event));
  return (
    <>
      <BirthdayStrip events={birthdays} today={day ? undefined : today} />
      {listed.length ? (
        <ul className="task-list">
          {listed.map((event) => {
            const shown = day ?? listedDay(event, today);
            return <EventRow key={`${event.key}-${shown}`} event={event} day={shown} />;
          })}
        </ul>
      ) : null}
    </>
  );
}
