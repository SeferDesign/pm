'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Flag } from 'lucide-react';
import { clientColor, formatDate, lateBefore, plural } from '../lib/format.js';
import { eventsByDay, monthWeeks, tasksByDay } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import EventDetails from './EventDetails.js';
import EventList from './EventList.js';
import ProjectTargets from './ProjectTargets.js';
import TaskList from './TaskList.js';

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CHIPS = 3;

const longDay = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/**
 * A month of scheduled tasks and calendar events (what `show` lets through), a day to a cell (the day you planned a task for, else its
 * due date), weeks starting on Sunday. A wide screen lists the first few in each cell; a narrow one shows a dot for each, events in their
 * calendar's color and tasks in their client's. Choosing a day lists that day's events and tasks below, with everything the list view
 * lets you do to them. A day that is past is a little greyed, and says how many tasks were finished on it (`completed`, by day) in a
 * treatment of its own; choosing it lists those tasks too.
 */
export default function UpcomingCalendar({ month, today, tasks, events = [], targets = [], completed = {}, links, show = 'all' }) {
  const taskDays = tasksByDay(tasks);
  const eventDays = eventsByDay(events);
  // The projects due on a day (their target date): after the events, before the tasks.
  const targetDays = {};
  for (const project of targets) (targetDays[project.target_date] ||= []).push(project);
  // A day's entries: its events (first, as an agenda reads), then the projects due, then its tasks.
  const byDay = {};
  for (const day of new Set([...Object.keys(taskDays), ...Object.keys(eventDays), ...Object.keys(targetDays)])) {
    byDay[day] = [...(eventDays[day] || []).map((event) => ({ event })), ...(targetDays[day] || []).map((project) => ({ project })), ...(taskDays[day] || []).map((task) => ({ task }))];
  }
  const weeks = monthWeeks(month);
  const firstBusy = weeks.flat().find((day) => day.startsWith(month) && byDay[day]);
  const [selected, setSelected] = useState(today.startsWith(month) ? today : firstBusy || `${month}-01`);
  // The event whose details are open (from a chip in the grid; the rows below open their own).
  const [opened, setOpened] = useState(null);
  const chosenTasks = taskDays[selected] || [];
  const chosenEvents = eventDays[selected] || [];
  const chosenTargets = targetDays[selected] || [];
  const chosenDone = selected < today ? completed[selected] || [] : [];
  const empty = !weeks.flat().some((day) => day.startsWith(month) && byDay[day]);
  const noun = { all: ['item', 'items'], tasks: ['task', 'tasks'], events: ['event', 'events'] }[show];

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
              const done = overdue ? completed[day]?.length || 0 : 0;
              const late = day < lateBefore();
              return (
                <div key={day} data-day={day} role="presentation" onClick={() => setSelected(day)}
                  className={cn('min-h-16 cursor-pointer border-r border-border p-1 last:border-r-0 md:min-h-28', !inMonth && 'bg-muted/30', inMonth && overdue && 'bg-muted/15', day === selected && 'bg-accent/60')}>
                  <button type="button" onClick={() => setSelected(day)} aria-pressed={day === selected} aria-label={`${longDay(day)}, ${list.length} ${noun[list.length === 1 ? 0 : 1]}`}
                    className={cn('flex size-6 items-center justify-center rounded-full text-xs', !inMonth && 'text-muted-foreground/60', inMonth && overdue && 'text-muted-foreground', day === today && 'bg-primary font-semibold text-primary-foreground')}>
                    {Number(day.slice(8))}
                  </button>
                  <div className={cn('mt-1 hidden gap-0.5 md:grid', overdue && 'opacity-75')}>
                    {list.slice(0, CHIPS).map((entry) => entry.project ? (
                      <Link key={`project-${entry.project.id}`} href={`/projects/${entry.project.id}`} onClick={(event) => event.stopPropagation()} title={`Target date: ${entry.project.name}`}
                        className="flex w-full items-center gap-1 truncate rounded-sm border-l-2 bg-muted px-1.5 py-0.5 text-left text-xs leading-tight hover:bg-accent"
                        style={{ borderLeftColor: clientColor(entry.project) }}>
                        <Flag className="size-3 shrink-0" aria-label="Target date" />{entry.project.name}
                      </Link>
                    ) : entry.event ? (
                      <button key={`event-${entry.event.key}`} type="button" title={entry.event.title} data-event={entry.event.key} aria-haspopup="dialog"
                        onClick={(click) => { click.stopPropagation(); setSelected(day); setOpened({ event: entry.event, day }); }}
                        className="block w-full truncate rounded-sm border-l-2 border-dashed bg-muted/50 px-1.5 py-0.5 text-left text-xs leading-tight text-muted-foreground hover:bg-accent"
                        style={{ borderLeftColor: entry.event.color || undefined }}>
                        {entry.event.title}
                      </button>
                    ) : (
                      <Link key={entry.task.id} href={`/tasks/${entry.task.id}`} onClick={(event) => event.stopPropagation()} title={entry.task.title}
                        className={cn('block truncate rounded-sm border-l-2 bg-muted px-1.5 py-0.5 text-xs leading-tight hover:bg-accent', late && 'text-danger')}
                        style={{ borderLeftColor: clientColor(entry.task) }}>
                        {entry.task.title}
                      </Link>
                    ))}
                    {list.length > CHIPS ? <span className="px-1.5 text-xs text-muted-foreground">+{list.length - CHIPS} more</span> : null}
                  </div>
                  {done ? (
                    <div data-completed={done} title={`${plural(done, 'task')} completed`} className="mt-1 flex items-center gap-1 px-1 text-xs font-medium text-success">
                      <Check className="size-3 shrink-0" aria-hidden="true" />
                      <span className="hidden md:inline">{plural(done, 'task')} completed</span>
                      <span className="md:hidden">{done}</span>
                    </div>
                  ) : null}
                  {list.length ? (
                    <div className="mt-1 flex flex-wrap gap-0.5 px-0.5 md:hidden" aria-hidden="true">
                      {list.slice(0, 4).map((entry) => entry.project
                        ? <span key={`project-${entry.project.id}`} className="size-1.5 rounded-sm border" style={{ borderColor: clientColor(entry.project) }} />
                        : entry.event
                        ? <span key={`event-${entry.event.key}`} className="size-1.5 rounded-full border" style={{ borderColor: entry.event.color || 'currentColor' }} />
                        : <span key={entry.task.id} className="size-1.5 rounded-full" style={{ background: clientColor(entry.task) }} />)}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {empty ? <p className="text-sm text-muted-foreground">{show === 'events' ? 'No events this month on the calendars you use.' : `Nothing this month. Plan a task or set a due date.`}</p> : null}
      <section className="grid gap-3" aria-live="polite">
        <div className="section-heading">
          <h2 className={selected < lateBefore() ? 'text-danger' : undefined}>{longDay(selected)}{selected === today ? ' (today)' : ''}</h2>
          <span className="section-note">{chosenTargets.length + chosenEvents.length + chosenTasks.length}</span>
        </div>
        <ProjectTargets projects={chosenTargets} today={today} />
        <EventList events={chosenEvents} day={selected} />
        {(chosenEvents.length || chosenTargets.length) && !chosenTasks.length ? null : <TaskList tasks={chosenTasks} links={links} empty={`Nothing is scheduled for ${formatDate(selected)}.`} />}
      </section>
      {chosenDone.length ? (
        <section className="grid gap-3">
          <div className="section-heading">
            <h2 className="text-success">Completed</h2>
            <span className="section-note">{chosenDone.length}</span>
          </div>
          <TaskList tasks={chosenDone} links={links} />
        </section>
      ) : null}
      {opened ? <EventDetails event={opened.event} day={opened.day} open onOpenChange={(open) => { if (!open) setOpened(null); }} /> : null}
    </div>
  );
}
