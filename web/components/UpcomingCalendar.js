'use client';

import { useState } from 'react';
import Link from 'next/link';
import { clientColor, formatDate } from '../lib/format.js';
import { monthWeeks, tasksByDay } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import TaskList from './TaskList.js';

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const CHIPS = 3;

const longDay = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/**
 * A month of scheduled tasks, a day to a cell (the day you planned it for, else its due date), weeks starting on Monday.
 * A wide screen lists the first few tasks in each cell; a narrow one shows a dot for each. Choosing a day lists that day's tasks
 * below, with everything the list view lets you do to them.
 */
export default function UpcomingCalendar({ month, today, tasks, links }) {
  const byDay = tasksByDay(tasks);
  const weeks = monthWeeks(month);
  const firstBusy = weeks.flat().find((day) => day.startsWith(month) && byDay[day]);
  const [selected, setSelected] = useState(today.startsWith(month) ? today : firstBusy || `${month}-01`);
  const chosen = byDay[selected] || [];
  const empty = !weeks.flat().some((day) => day.startsWith(month) && byDay[day]);

  return (
    <div className="grid gap-4">
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="grid grid-cols-7 border-b border-border bg-muted/40 text-center text-xs font-medium text-muted-foreground">
          {weekdays.map((name) => <div key={name} className="px-1 py-1.5">{name}</div>)}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} className="grid grid-cols-7 border-b border-border last:border-b-0">
            {week.map((day) => {
              const list = byDay[day] || [];
              const inMonth = day.startsWith(month);
              const overdue = day < today;
              return (
                <div key={day} data-day={day} onClick={() => setSelected(day)}
                  className={cn('min-h-16 cursor-pointer border-r border-border p-1 last:border-r-0 md:min-h-28', !inMonth && 'bg-muted/30', day === selected && 'bg-accent/60')}>
                  <button type="button" onClick={() => setSelected(day)} aria-pressed={day === selected} aria-label={`${longDay(day)}, ${list.length} ${list.length === 1 ? 'task' : 'tasks'}`}
                    className={cn('flex size-6 items-center justify-center rounded-full text-xs', !inMonth && 'text-muted-foreground/60', day === today && 'bg-primary font-semibold text-primary-foreground')}>
                    {Number(day.slice(8))}
                  </button>
                  <div className="mt-1 hidden gap-0.5 md:grid">
                    {list.slice(0, CHIPS).map((task) => (
                      <Link key={task.id} href={`/tasks/${task.id}`} onClick={(event) => event.stopPropagation()} title={task.title}
                        className={cn('block truncate rounded-sm border-l-2 bg-muted px-1.5 py-0.5 text-xs leading-tight hover:bg-accent', overdue && 'text-danger')}
                        style={{ borderLeftColor: clientColor(task) }}>
                        {task.title}
                      </Link>
                    ))}
                    {list.length > CHIPS ? <span className="px-1.5 text-xs text-muted-foreground">+{list.length - CHIPS} more</span> : null}
                  </div>
                  {list.length ? (
                    <div className="mt-1 flex flex-wrap gap-0.5 px-0.5 md:hidden" aria-hidden="true">
                      {list.slice(0, 4).map((task) => <span key={task.id} className="size-1.5 rounded-full" style={{ background: clientColor(task) }} />)}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {empty ? <p className="text-sm text-muted-foreground">Nothing is scheduled this month. Plan a task from its row, or give it a due date at its source.</p> : null}
      <section className="grid gap-3" aria-live="polite">
        <div className="section-heading">
          <h2 className={selected < today ? 'text-danger' : undefined}>{longDay(selected)}{selected === today ? ' (today)' : ''}</h2>
          <span className="section-note">{chosen.length}</span>
        </div>
        <TaskList tasks={chosen} links={links} empty={`Nothing is scheduled for ${formatDate(selected)}.`} />
      </section>
    </div>
  );
}
