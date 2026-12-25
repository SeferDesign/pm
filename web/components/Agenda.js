'use client';

import { useMemo } from 'react';
import { isBirthday } from '../lib/birthday.js';
import BirthdayStrip from './BirthdayStrip.js';
import { EventRow } from './EventList.js';
import { useListSelection } from './BulkBar.js';
import { TaskRow } from './TaskList.js';
import { useLeaving } from './useLeaving.js';
import { useShowMore } from './ShowMore.js';
import { Empty, EmptyDescription } from '@seferdesign/ui';

/**
 * A day's tasks and calendar events as one list (see `dayAgenda`): `rows` are its entries, `day` the day it is for. Late and
 * important tasks are marked, and a task with a time in the day's plan sits among the events around it, without showing the time.
 */
export default function Agenda({ rows: all, day, links, empty = null, limit = 0 }) {
  // Birthdays are a small strip above the list, not rows in it.
  const birthdays = all.filter((row) => row.kind === 'event' && isBirthday(row.event)).map((row) => row.event);
  // Kept from render to render: useLeaving takes a new list as a change.
  const rows = useMemo(() => all.filter((row) => !(row.kind === 'event' && isBirthday(row.event))), [all]);
  const { selecting, pick, lead, startButton, bar, shared, barAtPage } = useListSelection(rows.filter((row) => row.kind !== 'event').map((row) => row.task));
  const shown = useLeaving(rows, { key: (row) => (row.kind === 'event' ? `event-${row.event.key}` : row.task.id), tasks: (row) => (row.kind === 'event' ? [] : [row.task.id]) });
  const [listed, more] = useShowMore(shown, limit);
  if (!shown.length && !birthdays.length) return empty ? <Empty className="flex-none border px-4 py-6 md:px-4 md:py-6"><EmptyDescription>{empty}</EmptyDescription></Empty> : null;
  return (
    <div className="grid gap-2">
      <BirthdayStrip events={birthdays} />
      {shown.length ? (
        <>
          {shared ? null : startButton}
          <ul className="task-list">
            {listed.map(({ item: row, leaving }) => row.kind === 'event'
              ? <EventRow key={`event-${row.event.key}`} event={row.event} day={day} />
              : <TaskRow key={`${row.task.id}-${row.task.updated_at}`} task={row.task} links={links} highlight day={day} selecting={selecting} lead={lead(row.task)} leaving={leaving} onPick={pick} />)}
          </ul>
          {more}
        </>
      ) : null}
      {barAtPage ? null : bar}
    </div>
  );
}
