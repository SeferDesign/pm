'use client';

import Link from 'next/link';
import { CalendarDays, Clock, MapPin, NotebookPen, Users, Video } from 'lucide-react';
import { eventPlace, formatDate, linkTarget } from '../lib/format.js';
import { meetingNoteHref, wantsMeetingNote } from '../lib/meeting-events.js';
import { eventTime } from './EventList.js';
import { useClock } from './LocaleProvider.js';
import Markdown from './LazyMarkdown.js';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './ui/sheet.js';

/** The days an event covers, as text: "Dec 12, 2026", or "Dec 12, 2026 – Dec 14, 2026" for an all-day event that runs on (the day it is listed under for any other). */
function eventDates(event, day) {
  const [first, last] = [event.start_local.slice(0, 10), event.end_local.slice(0, 10)];
  return event.all_day && last > first ? `${formatDate(first)} – ${formatDate(last)}` : formatDate(day);
}

function Detail({ icon: Icon, label, children }) {
  return (
    <div className="flex items-start gap-3 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label={label} />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

/**
 * What a calendar event holds, opened from its row: a pane down the right-hand side on a wide screen, a sheet from the bottom on a
 * narrow one. `day` is the day it was opened under. Events are read from your calendar and pm does not change them, so this only reads.
 */
export default function EventDetails({ event, day, open, onOpenChange }) {
  const clock = useClock();
  if (!event) return null;
  const place = eventPlace(event.location);
  const guests = event.attendees || [];
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby={undefined} data-event-details={event.key}>
        <div className="grid gap-5">
          <div className="grid gap-1">
            <SheetTitle>{event.title}</SheetTitle>
            {event.calendar ? (
              <SheetDescription className="inline-flex items-center gap-2">
                <span className="size-2.5 rounded-full border-2" style={{ borderColor: event.color || 'currentColor' }} aria-hidden="true" />
                <span>{event.calendar}{event.account ? <span className="text-muted-foreground"> · {event.account}</span> : null}</span>
              </SheetDescription>
            ) : null}
          </div>
          <div className="grid gap-3">
            <Detail icon={CalendarDays} label="Date">{eventDates(event, day)}</Detail>
            <Detail icon={Clock} label="Time">
              {eventTime(event, day, clock)}
              {event.free ? <span className="ml-2 rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground">Free</span> : null}
            </Detail>
            {place ? <Detail icon={MapPin} label="Location">{place}</Detail> : null}
            {guests.length ? (
              <Detail icon={Users} label="Guests">
                <ul className="grid gap-0.5">
                  {guests.map((guest) => (
                    <li key={guest.email}>{guest.name ? <>{guest.name} <span className="text-muted-foreground">{guest.email}</span></> : guest.email}</li>
                  ))}
                </ul>
              </Detail>
            ) : null}
          </div>
          {event.video_url || wantsMeetingNote(event) ? (
            <div className="flex flex-wrap items-center gap-2">
              {event.video_url ? (
                <a href={event.video_url} {...linkTarget(event.video_url)} className="inline-flex h-9 w-fit items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                  <Video className="size-4" aria-hidden="true" />Join
                </a>
              ) : null}
              {wantsMeetingNote(event) ? (
                <Link href={meetingNoteHref(event, day)} className="inline-flex h-9 w-fit items-center gap-2 rounded-md border border-border px-3 text-sm font-medium hover:bg-accent" title={event.place?.reason ? `${event.place.reason}. Starts a note for it, tied to that client, with the guests listed.` : 'Starts a note for it, with the guests listed'}>
                  <NotebookPen className="size-4" aria-hidden="true" />Make a note
                </Link>
              ) : null}
            </div>
          ) : null}
          {event.description ? (
            <section className="grid gap-2 border-t border-border pt-4" aria-label="Description">
              <Markdown taskChips={false}>{event.description.replace(/\n/g, '  \n')}</Markdown>
            </section>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
