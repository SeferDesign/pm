'use client';

import { EventRow } from './EventList.js';
import { useTaskSelection } from './BulkBar.js';
import { TaskRow } from './TaskList.js';

/**
 * A day's tasks and calendar events as one list (see `dayAgenda`): `rows` are its entries, `day` the day it is for. Late and
 * important tasks are marked, and a task with a time in the day's plan sits among the events around it, without showing the time.
 */
export default function Agenda({ rows, day, links, empty = null }) {
  const { selecting, lead, startButton, bar } = useTaskSelection(rows.filter((row) => row.kind !== 'event').map((row) => row.task));
  if (!rows.length) return empty ? <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p> : null;
  return (
    <div className="grid gap-2">
      {startButton}
      <ul className="task-list">
        {rows.map((row) => row.kind === 'event'
          ? <EventRow key={`event-${row.event.key}`} event={row.event} day={day} />
          : <TaskRow key={`${row.task.id}-${row.task.updated_at}`} task={row.task} links={links} highlight selecting={selecting} lead={lead(row.task)} />)}
      </ul>
      {bar}
    </div>
  );
}
