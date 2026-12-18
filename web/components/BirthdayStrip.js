'use client';

import { Cake, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { birthdayContactQuery, birthdayMessageUrl } from '../lib/birthday.js';
import { formatDate } from '../lib/format.js';
import { listedDay } from '../lib/schedule.js';

/**
 * Birthdays (see `isBirthday`) as a small strip above a list, not rows in it: a cake and the name, quiet. Pointing at one (or
 * tabbing to it) shows **Message**, which opens Messages with "Happy birthday, Jane!" filled in; where there is no pointer to hover
 * with, it is always there. The number is found in your Google contacts (the event names its contact); when it cannot be, Messages
 * still opens with the text and you choose the person. Given `today` (a list of several days), each says which day it is on.
 */
/** Opens Messages to the person, once their number has been looked up (it never waits long: without one, Messages opens with no one chosen). */
async function message(event) {
  let phone = '';
  try {
    const response = await fetch(`/api/calendar/birthday-contact?${birthdayContactQuery(event)}`);
    const found = response.ok ? await response.json() : null;
    phone = found?.phone || '';
    if (found?.reconnect) toast('Reconnect Google (Accounts) to message them directly', { description: 'This account was connected before pm could read contacts.' });
    else if (found?.problem) toast.error('Could not read your contacts', { description: found.problem });
  } catch {
    // Messages opens without a recipient.
  }
  window.location.href = birthdayMessageUrl(event.title, phone);
}

export default function BirthdayStrip({ events, today }) {
  if (!events?.length) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Birthdays">
      {events.map((event) => (
        <li key={event.key} className="group inline-flex h-6 items-center rounded-full border border-border bg-muted/40 pl-2 pr-1 text-xs text-muted-foreground has-[a:focus-visible]:ring-[3px] has-[a:focus-visible]:ring-ring/50">
          <Cake className="mr-1.5 size-3.5 shrink-0" style={{ color: event.color || undefined }} aria-hidden="true" />
          <span className="max-w-64 truncate">{event.title}</span>
          {today ? <span className="ml-1.5 shrink-0 text-muted-foreground/70">{formatDate(listedDay(event, today))}</span> : null}
          <a href={birthdayMessageUrl(event.title)} onClick={(click) => { click.preventDefault(); message(event); }} aria-label={`Message about ${event.title}`}
            className="inline-flex h-4 max-w-0 items-center gap-1 overflow-hidden whitespace-nowrap rounded-full px-0 text-xs text-foreground opacity-0 outline-none transition-[max-width,opacity,padding,margin] hover:bg-accent focus-visible:ml-1.5 focus-visible:max-w-24 focus-visible:px-1.5 focus-visible:opacity-100 group-hover:ml-1.5 group-hover:max-w-24 group-hover:px-1.5 group-hover:opacity-100 [@media(hover:none)]:ml-1.5 [@media(hover:none)]:max-w-24 [@media(hover:none)]:px-1.5 [@media(hover:none)]:opacity-100">
            <MessageSquare className="size-3" aria-hidden="true" />Message
          </a>
        </li>
      ))}
    </ul>
  );
}
