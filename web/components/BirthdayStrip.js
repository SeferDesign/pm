'use client';

import { Cake, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { birthdayContactQuery, birthdayMessageUrl } from '../lib/birthday.js';
import { formatDate } from '../lib/format.js';
import { listedDay } from '../lib/schedule.js';
import { Chip, GroupStrip } from '@seferdesign/ui';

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
    if (found?.reconnect) toast('Reconnect Google in Accounts to message them', { description: 'This account was connected before pm could read contacts.' });
    else if (found?.problem) toast.error('Could not read your contacts', { description: found.problem });
  } catch {
    // Messages opens without a recipient.
  }
  window.location.href = birthdayMessageUrl(event.title, phone);
}

export default function BirthdayStrip({ events, today }) {
  if (!events?.length) return null;
  return (
    <GroupStrip label="Birthdays">
      {events.map((event) => (
        <Chip key={event.key} icon={<Cake />} tint={event.color || undefined} detail={today ? formatDate(listedDay(event, today)) : null}
          action={{
            label: `Message about ${event.title}`,
            text: 'Message',
            icon: <MessageSquare />,
            reveal: 'hover',
            href: birthdayMessageUrl(event.title),
            onClick: (click) => { click.preventDefault(); message(event); },
          }}>
          {event.title}
        </Chip>
      ))}
    </GroupStrip>
  );
}
