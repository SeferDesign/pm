'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { blockLabel, blockProjectId } from '../lib/combined.js';
import { minutesOfLocal } from '../lib/plan.js';
import { durationText, linkTarget } from '../lib/format.js';
import { eventEnded, scheduledDay } from '../lib/schedule.js';
import { isBirthday } from '../lib/birthday.js';
import BirthdayStrip from './BirthdayStrip.js';
import EventDetails from './EventDetails.js';
import { useNowLocal } from './EventList.js';
import TaskRows from './TaskRows.js';
import { MoveOverdue } from './DaySections.js';
import { cn } from '@seferdesign/ui';
import { Fold, useLeaving } from './useLeaving.js';
import { useClock } from './LocaleProvider.js';
import { Clocked } from './Clocked.js';

// Times, tasks and each block's card, in the room the page has (not the window's width). Narrower, a block's card heads its tasks.
const threeColumns = 'grid @2xl:grid-cols-[4.75rem_minmax(0,1fr)_17.25rem]';
const twoColumns = 'grid @2xl:grid-cols-[4.75rem_minmax(0,1fr)]';
const outlined = 'relative flex min-h-[34px] items-center gap-2.5 rounded-md border border-border px-3 text-[13px] hover:bg-hover';
// The button or link covers its whole cell.
const covering = 'truncate text-left after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50';

/** A block of the plan: whose time it is (linking to the project), when, and, while the clock is in it, how long is left. */
function BlockCard({ block, tasks, now }) {
  const label = blockLabel(block, tasks);
  const projectId = blockProjectId(tasks);
  const href = projectId ? `/projects/${projectId}` : block.task_id ? `/tasks/${block.task_id}` : null;
  const left = now && block.start_local <= now && now < block.end_local ? minutesOfLocal(block.end_local) - minutesOfLocal(now) : null;
  return (
    <div className={cn('relative h-full min-h-14 rounded-lg px-3.5 py-2.5', left === null ? 'bg-muted' : 'bg-accent-soft')}>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-semibold">{href ? <Link href={href} className={covering}>{label}</Link> : label}</span>
        {left !== null ? <span className="shrink-0 text-xs text-primary tabular-nums">{durationText(left)} left</span> : null}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground tabular-nums"><Clocked from={block.start_local} to={block.end_local} /></div>
    </div>
  );
}

/** An event in the plan's column: its title, Join until it is over, and when. It opens the event's details. */
export function EventCell({ event, day, now, date = null }) {
  const [open, setOpen] = useState(false);
  const ended = eventEnded(event, day, now);
  return (
    <>
      <div className={cn(outlined, ended && 'opacity-55')} data-event={event.key} data-ended={ended || undefined} title={[event.calendar, event.location].filter(Boolean).join(', ') || undefined}>
        <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={cn(covering, 'min-w-0 cursor-pointer')}>
          {ended ? <span className="sr-only">Ended: </span> : null}{event.title}
        </button>
        {event.video_url && !ended ? <a href={event.video_url} {...linkTarget(event.video_url)} className="relative z-10 shrink-0 font-medium text-primary hover:underline">Join</a> : null}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{date ? `${date}, ` : ''}{event.all_day ? 'All day' : <Clocked from={event.start_local} to={event.end_local} />}</span>
      </div>
      {open ? <EventDetails event={event} day={day} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}

const minutesBetween = (start, end) => Math.round((Date.parse(`${end}:00Z`) - Date.parse(`${start}:00Z`)) / 60_000);

/** What a thin line says at its end: an event (its title, Join until it is over), the lunch the plan kept clear, or free time, and how long. */
function LineLabel({ row, day, now }) {
  const [open, setOpen] = useState(false);
  const event = row.kind === 'event' ? row.event : null;
  const span = event || row.lunch || row.free;
  const ended = event ? eventEnded(event, day, now) : false;
  const length = event?.all_day ? 'All day' : durationText(minutesBetween(span.start_local, span.end_local));
  return (
    <>
      <div className={cn('relative flex min-h-9 min-w-0 items-center gap-2.5 rounded-md px-3.5 text-[13px]', row.kind !== 'free' && 'hover:bg-hover', ended && 'opacity-55')} data-event={event?.key} data-ended={ended || undefined}
        title={event ? [event.calendar, event.location].filter(Boolean).join(', ') || undefined : row.kind === 'lunch' ? 'Kept clear because nothing on your calendar says lunch' : undefined}>
        {event ? (
          <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={cn(covering, 'min-w-0 cursor-pointer')}>
            {ended ? <span className="sr-only">Ended: </span> : null}{event.title}
          </button>
        ) : row.kind === 'lunch' ? <Link href="/plan/settings" className={covering}>Lunch</Link> : <span className="text-muted-foreground">Free</span>}
        {event?.video_url && !ended ? <a href={event.video_url} {...linkTarget(event.video_url)} className="relative z-10 shrink-0 font-medium text-primary hover:underline">Join</a> : null}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{length}</span>
      </div>
      {open ? <EventDetails event={event} day={day} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}

/** What identifies a row of the combined view while its tasks come and go. */
function rowKey(row) {
  if (row.kind === 'free') return `free-${row.free.start_local}`;
  if (row.kind === 'lunch') return 'lunch';
  if (row.kind === 'event') return `event-${row.event.key}`;
  return row.kind === 'task' ? `task-${row.task.id}` : `block-${row.block.id}`;
}

/** When a row starts; nothing for a task with no block and for all day. */
function startOf(row) {
  if (row.kind === 'slot') return row.block.start_local;
  if (row.kind === 'event') return row.event.all_day ? null : row.event.start_local;
  return row.kind === 'task' ? null : (row.free || row.lunch).start_local;
}

/**
 * A day on Today. With a plan (`planned`), one band per booked block: the block's tasks, then its card. Late tasks with no block are a band on
 * top, lunch, meetings and free time are thin lines, and in the current block the first task is featured (see `combinedRows` for the order).
 * Without a plan the tasks are rows and the events thin lines among them. `late` is the first day that is not late; `overdue` are the tasks
 * "Move all" moves. As the Apple app's `CombinedDayView`.
 */
export default function CombinedDay({ rows: all, day, late = day, links, planned = false, overdue = [] }) {
  const clock = useClock();
  // The clock is read in the browser only, so the server's minute never disagrees with it.
  const now = useNowLocal()?.slice(0, 16) ?? null;
  const columns = planned ? threeColumns : twoColumns;
  // Birthdays are a small strip above the rows, not rows among them.
  const birthdays = all.filter((row) => row.kind === 'event' && isBirthday(row.event)).map((row) => row.event);
  // Kept from render to render: useLeaving takes a new list as a change.
  const rows = useMemo(() => all.filter((row) => !(row.kind === 'event' && isBirthday(row.event))), [all]);
  const tasksOf = (row) => (row.kind === 'task' ? [row.task] : row.kind === 'slot' ? row.tasks : []);
  // A task on its own (no block beside it) takes its whole row with it when it goes; one in a block leaves its block where it is.
  const shown = useLeaving(rows, { key: rowKey, tasks: (row) => (row.kind === 'task' ? [row.task.id] : []) });
  const isLate = (row) => row.kind === 'task' && scheduledDay(row.task) !== null && scheduledDay(row.task) < late;
  const firstLate = rows.find(isLate);
  // Where the late tasks end, so what follows does not read as late too.
  const firstCurrent = firstLate && rows.find((row) => row.kind === 'task' && !isLate(row));
  const moveAll = overdue.length ? <MoveOverdue tasks={overdue} /> : null;
  return (
    <section aria-label={planned ? 'Tasks and plan' : 'Tasks'} className="@container">
      <BirthdayStrip events={birthdays} />
      {/* Everything late is in a block: "Move all" has no late band to sit in. */}
      {moveAll && !firstLate ? <div className="flex justify-end">{moveAll}</div> : null}
      {shown.map(({ item: row, leaving }) => {
        const start = startOf(row);
        const headsLate = Boolean(firstLate) && rowKey(row) === rowKey(firstLate);
        const label = headsLate ? 'Late' : firstCurrent && rowKey(row) === rowKey(firstCurrent) ? 'Today' : null;
        const isNow = row.kind === 'slot' && now && row.block.start_local <= now && now < row.block.end_local;
        const tasks = tasksOf(row);
        const line = ['event', 'lunch', 'free'].includes(row.kind);
        const time = start ? clock(start) : null;
        return (
          <Fold key={rowKey(row)} leaving={leaving} className={cn(columns, !line && 'py-1')}>
            <div className={cn('pr-4 text-right text-xs tabular-nums @max-2xl:order-first', line ? 'flex items-center justify-end' : '@2xl:pt-3', isNow ? 'font-semibold text-primary' : headsLate ? 'font-medium text-danger' : 'text-muted-foreground',
              label ? '@max-2xl:flex @max-2xl:items-center @max-2xl:justify-between @max-2xl:px-3 @max-2xl:text-left @max-2xl:font-semibold' : '@max-2xl:hidden')}>
              {label ?? time}
              {headsLate ? <span className={planned ? '@2xl:hidden' : undefined}>{moveAll}</span> : null}
            </div>
            {line ? (
              planned ? (
                <>
                  <div aria-hidden="true" className="flex items-center px-3 @max-2xl:hidden"><span className="h-px flex-1 bg-divider" /></div>
                  <div className="flex min-w-0 items-center">
                    <span className="shrink-0 pl-3 text-xs text-muted-foreground tabular-nums @2xl:hidden">{time}</span>
                    <div className="min-w-0 flex-1"><LineLabel row={row} day={day} now={now} /></div>
                  </div>
                </>
              ) : (
                <div className="flex min-w-0 items-center gap-1 px-3">
                  <span className="shrink-0 pr-2 text-xs text-muted-foreground tabular-nums @2xl:hidden">{time}</span>
                  <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-divider" />
                  <div className="min-w-0 max-w-[75%] shrink-0"><LineLabel row={row} day={day} now={now} /></div>
                </div>
              )
            ) : (
              <>
                <div className={cn('min-w-0', isNow && tasks.length && 'rounded-lg bg-accent-soft p-1 @max-2xl:mt-1')}>
                  {tasks.length ? <TaskRows tasks={tasks} links={links} highlight compact showClient={false} showProject={!planned} extra={(task) => (isNow && task.id === tasks[0].id && task.state !== 'done' ? { featured: true } : null)} /> : null}
                </div>
                {planned ? <div className="min-w-0 @max-2xl:order-first @2xl:pl-4">{row.kind === 'slot' ? <BlockCard block={row.block} tasks={row.tasks} now={now} /> : headsLate ? <div className="flex justify-end @max-2xl:hidden">{moveAll}</div> : null}</div> : null}
              </>
            )}
          </Fold>
        );
      })}
    </section>
  );
}
