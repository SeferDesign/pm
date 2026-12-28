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
import { useListSelection } from './BulkBar.js';
import { MoveOverdue } from './DaySections.js';
import { cn } from '@seferdesign/ui';
import { Fold, useLeaving } from './useLeaving.js';
import { useClock } from './LocaleProvider.js';
import { Clocked } from './Clocked.js';

// Times, tasks and plan, in the room the page has (not the window's width). Narrower, each block's cell heads its tasks.
const threeColumns = 'grid @2xl:grid-cols-[4.75rem_minmax(0,1fr)_16.25rem] @4xl:grid-cols-[4.75rem_minmax(0,1fr)_21.25rem]';
const twoColumns = 'grid @2xl:grid-cols-[4.75rem_minmax(0,1fr)]';
const planColumn = 'min-w-0 py-[3px] @max-2xl:order-first @2xl:border-l @2xl:border-border @2xl:px-6';
const outlined = 'relative flex min-h-[34px] items-center gap-2.5 rounded-md border border-border px-3 text-[13px] hover:bg-hover';
// The button or link covers its whole cell.
const covering = 'truncate text-left after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50';

/** A block of the plan: whose time it is (linking to the project), when, and, while the clock is in it, how long is left. */
function BlockCell({ block, tasks, now }) {
  const label = blockLabel(block, tasks);
  const projectId = blockProjectId(tasks);
  const href = projectId ? `/projects/${projectId}` : block.task_id ? `/tasks/${block.task_id}` : null;
  const left = now && block.start_local <= now && now < block.end_local ? minutesOfLocal(block.end_local) - minutesOfLocal(now) : null;
  // Beside one task or none there is room for one line.
  const oneLine = tasks.length <= 1 && left === null;
  const times = <Clocked from={block.start_local} to={block.end_local} />;
  return (
    <div className={cn('relative h-full min-h-9 rounded-md px-3.5', oneLine ? 'flex items-center' : 'py-2', left === null ? 'bg-selected' : 'bg-accent-soft')}>
      <div className="flex w-full min-w-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] font-semibold">{href ? <Link href={href} className={covering}>{label}</Link> : label}</span>
        <span className={cn('shrink-0 text-xs tabular-nums', left === null ? 'text-muted-foreground' : 'text-primary')}>
          {left !== null ? `${durationText(left)} left` : oneLine ? times : durationText(block.minutes)}
        </span>
      </div>
      {oneLine ? null : <div className="text-xs text-muted-foreground tabular-nums">{times}</div>}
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

/** The lunch the plan assumed: nothing on your calendar says lunch, so the time is kept clear. It opens the planning settings. */
function LunchCell({ lunch }) {
  return (
    <div className={outlined} title="Kept clear because nothing on your calendar says lunch">
      <Link href="/plan/settings" className={covering}>Lunch</Link>
      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums"><Clocked from={lunch.start_local} to={lunch.end_local} /></span>
    </div>
  );
}

/** A stretch of the day with nothing in it, saying how long. */
function FreeCell({ free }) {
  const clock = useClock();
  return (
    <div className="flex min-h-9 items-center px-3.5 text-xs text-muted-foreground" title={`${clock(free.start_local)} – ${clock(free.end_local)}`}>
      Free {durationText(minutesOfLocal(free.end_local) - minutesOfLocal(free.start_local))}
    </div>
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
 * A day on Today: a column of times, the day's tasks and, with a plan (`planned`, its minutes; null without one), the plan's column (blocks,
 * events, lunch and free time), each task beside its own block (see `combinedRows`). Beside a plan a task shows no client or project: the
 * block says whose it is. Without a plan the events are rows among the tasks. `late` is the first day that is not late; `overdue` are the
 * tasks "Move all" moves. As the Apple app's `CombinedDayView`.
 */
export default function CombinedDay({ rows: all, day, late = day, links, planned = null, booked, overdue = [] }) {
  const clock = useClock();
  // The clock is read in the browser only, so the server's minute never disagrees with it.
  const now = useNowLocal()?.slice(0, 16) ?? null;
  const hasPlan = planned !== null;
  const columns = hasPlan ? threeColumns : twoColumns;
  // Birthdays are a small strip above the rows, not rows among them.
  const birthdays = all.filter((row) => row.kind === 'event' && isBirthday(row.event)).map((row) => row.event);
  // Kept from render to render: useLeaving takes a new list as a change.
  const rows = useMemo(() => all.filter((row) => !(row.kind === 'event' && isBirthday(row.event))), [all]);
  const tasksOf = (row) => (row.kind === 'task' ? [row.task] : row.kind === 'slot' ? row.tasks : []);
  const { selecting, pick, lead } = useListSelection(rows.flatMap(tasksOf));
  // A task on its own (no block beside it) takes its whole row with it when it goes; one in a block leaves its block where it is.
  const shown = useLeaving(rows, { key: rowKey, tasks: (row) => (row.kind === 'task' ? [row.task.id] : []) });
  const isLate = (row) => row.kind === 'task' && scheduledDay(row.task) !== null && scheduledDay(row.task) < late;
  const firstLate = rows.find(isLate);
  // Where the late tasks end, so what follows does not read as late too.
  const firstCurrent = firstLate && rows.find((row) => row.kind === 'task' && !isLate(row));
  const moveAll = overdue.length ? <MoveOverdue tasks={overdue} /> : null;
  return (
    <section aria-label={hasPlan ? 'Tasks and plan' : 'Tasks'} className="@container">
      <BirthdayStrip events={birthdays} />
      <div className={cn(columns, 'border-b border-border text-xs font-semibold text-muted-foreground @max-2xl:hidden')}>
        <span />
        <div className="flex min-h-8 items-center justify-between gap-2 pl-2.5"><span>Tasks</span>{moveAll}</div>
        {hasPlan ? <span className="self-center border-l border-border px-6 py-2">Plan, {durationText(planned)} {booked ? 'booked' : 'proposed'}</span> : null}
      </div>
      {shown.map(({ item: row, leaving }) => {
        const start = startOf(row);
        const headsLate = Boolean(firstLate) && rowKey(row) === rowKey(firstLate);
        const label = headsLate ? 'Late' : firstCurrent && rowKey(row) === rowKey(firstCurrent) ? 'Today' : null;
        const isNow = row.kind === 'slot' && now && row.block.start_local <= now && now < row.block.end_local;
        const tasks = tasksOf(row);
        const cell = row.kind === 'slot' ? <BlockCell block={row.block} tasks={row.tasks} now={now} />
          : row.kind === 'event' ? <EventCell event={row.event} day={day} now={now} />
            : row.kind === 'lunch' ? <LunchCell lunch={row.lunch} />
              : row.kind === 'free' ? <FreeCell free={row.free} /> : null;
        return (
          <Fold key={rowKey(row)} leaving={leaving} className={columns}>
            <div className={cn('pr-4 text-right text-xs tabular-nums @max-2xl:order-first @2xl:pt-3.5', isNow ? 'font-semibold text-primary' : 'text-muted-foreground', label ? '@max-2xl:flex @max-2xl:items-center @max-2xl:justify-between @max-2xl:px-3 @max-2xl:pt-2 @max-2xl:text-left @max-2xl:font-semibold' : '@max-2xl:hidden')}>
              {label ?? (start ? clock(start) : null)}
              {headsLate ? <span className="@2xl:hidden">{moveAll}</span> : null}
            </div>
            <div className="min-w-0 py-[3px] @2xl:pr-3">
              {tasks.length ? <TaskRows tasks={tasks} links={links} highlight compact showClient={false} showProject={!hasPlan} selecting={selecting} onPick={pick} extra={(task) => ({ lead: lead(task) })} /> : null}
              {hasPlan ? null : cell}
            </div>
            {hasPlan ? <div className={cn(planColumn, row.kind === 'task' && '@max-2xl:hidden')}>{cell}</div> : null}
          </Fold>
        );
      })}
    </section>
  );
}
