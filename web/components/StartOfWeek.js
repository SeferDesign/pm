'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, TriangleAlert } from 'lucide-react';
import { dayLabel } from '../lib/plan.js';
import { eventsOnDay } from '../lib/week-events.js';
import { plural } from '../lib/format.js';
import { apiFetch } from '../lib/client-api.js';
import { planTask, useTaskDrop } from '../lib/drag.js';
import { scheduledDay } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import { useClock } from './LocaleProvider.js';
import CapacityWarning from './CapacityWarning.js';
import NoDueDateList from './NoDueDateList.js';
import TaskList from './TaskList.js';
import { Button, ColorDot, Dialog, DialogContent, DialogDescription, DialogTitle, ProgressBar } from '@seferdesign/ui';
import WorkflowSteps from './workflow/WorkflowSteps.js';

const defaultSteps = [{ key: 'ahead', title: 'The week ahead' }, { key: 'decide', title: 'Decisions' }, { key: 'plan', title: 'Plan the week' }];
// The current week also has what has happened in it so far (the look back of Week), after the week ahead.
const stepsWithReview = [defaultSteps[0], { key: 'sofar', title: 'So far' }, defaultSteps[1], defaultSteps[2]];
const weekday = (day) => dayLabel(day).split(',')[0];
const hoursText = (minutes) => `${Math.round(minutes / 6) / 10}h`.replace(/\.0h$/, 'h');

function Heading({ children }) {
  return <h2 className="text-sm font-medium text-muted-foreground">{children}</h2>;
}

/** What is on a day: its events and its tasks (what got done, for a day that is over), and the way to its plan. */
function DayDialog({ day, events, done, links, onClose }) {
  const clock = useClock();
  const past = day.day < day.today;
  const [tasks, setTasks] = useState(past ? done : null);
  useEffect(() => {
    if (past) return;
    apiFetch('/tasks?scheduled=true&limit=500').then((found) => setTasks(found.filter((task) => scheduledDay(task) === day.day)), () => setTasks([]));
  }, [past, day.day]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogTitle>{dayLabel(day.day)}</DialogTitle>
        <DialogDescription className="sr-only">Events and tasks on this day</DialogDescription>
        {events.length ? (
          <ul className="grid gap-1 text-sm">
            {events.map((event) => (
              <li key={event.key} className="flex items-center gap-2"><ColorDot color={event.color || 'var(--border)'} /><span className="text-muted-foreground tabular-nums">{event.time === 'All day' || event.time === 'Continues' ? event.time : clock(event.time)}</span><span className="min-w-0 truncate">{event.title}</span></li>
            ))}
          </ul>
        ) : null}
        {tasks ? <TaskList tasks={tasks} links={links} selectable={false} empty={past ? 'Nothing was finished.' : 'No tasks.'} /> : <p className="text-sm text-muted-foreground" role="status">Loading…</p>}
        {past ? null : <Button asChild size="sm" className="justify-self-start"><Link href={`/plan?kind=day&date=${day.day}`}><CalendarClock aria-hidden="true" /> Open plan</Link></Button>}
      </DialogContent>
    </Dialog>
  );
}

/**
 * One day of the week as a column of a calendar: its heading (the day and, from today on, how full it is), then the events of the day,
 * or what got done on a day that is over. A click on the heading shows the day; a task dropped on it is planned for it.
 */
function DayColumn({ day, events, done, links }) {
  const clock = useClock();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const share = day.capacity_minutes ? Math.min(100, Math.round((day.planned_minutes / day.capacity_minutes) * 100)) : 0;
  const today = day.day === day.today;
  const past = day.day < day.today;
  const drop = useTaskDrop(past ? null : (task) => planTask(task, day.day, () => router.refresh()));
  return (
    <li {...drop} className="drop-target grid min-w-0 content-start gap-2" data-testid="week-day" data-overbooked={day.overbooked || undefined}>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={cn('grid gap-1 rounded-md text-left text-sm hover:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring', !day.working && 'opacity-60')}>
        <span className="flex items-center justify-between gap-2"><span className={cn('font-medium', today && 'text-primary')}>{weekday(day.day)}</span><span className="text-xs text-muted-foreground">{dayLabel(day.day).split(', ')[1]}</span></span>
        {day.holiday || !day.working ? <span className="text-xs text-muted-foreground">{day.holiday || 'Day off'}</span> : past ? null : (
          <>
            <ProgressBar value={share / 100} tone={day.overbooked ? 'warning' : 'primary'} aria-hidden="true" />
            <span className={cn('text-xs tabular-nums', day.overbooked ? 'text-warning' : 'text-muted-foreground')}>{hoursText(day.planned_minutes)} of {hoursText(day.capacity_minutes)}</span>
          </>
        )}
      </button>
      {past && done.length ? (
        <ul className="grid gap-1.5" aria-label="Done">
          {done.map((task) => (
            <li key={task.id} className="rounded-md bg-muted/50 px-2 py-1.5 text-sm leading-snug"><Link href={`/tasks/${task.id}`} className="line-clamp-3 break-words hover:underline">{task.title}</Link></li>
          ))}
        </ul>
      ) : null}
      {open ? <DayDialog day={day} events={events} done={done} links={links} onClose={() => setOpen(false)} /> : null}
      {events.length ? (
        <ul className="grid gap-1.5" data-testid="week-events">
          {events.map((event) => (
            <li key={event.key} className={cn('rounded-md bg-muted/50 px-2 py-1.5 text-xs leading-snug', event.free && 'opacity-60')} title={event.free ? `${event.title} (marked free)` : event.title}>
              <div className="flex items-center gap-1.5 text-muted-foreground tabular-nums"><ColorDot color={event.color || 'var(--border)'} />{event.time === 'All day' || event.time === 'Continues' ? event.time : clock(event.time)}</div>
              <div className="line-clamp-3 break-words text-sm">{event.title}</div>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Start of Week: three steps. The week ahead (a seven day calendar: each day's heading with what it holds, and the events of the day under it), the decisions
 * (what is behind, the follow-ups waiting for you, tasks that need a due date and the retainers that need a look) and the planner, which
 * the last step opens for the week. Everything on the way is done where it is (a task's own menu, the due date button, the overbooking one).
 */
export default function StartOfWeek({ kickoff, links, retainers, review = null, completed = {} }) {
  const steps = review ? stepsWithReview : defaultSteps;
  const [step, setStep] = useState('ahead');
  const [reached, setReached] = useState('ahead');
  const go = (key) => { setStep(key); setReached((was) => (steps.findIndex((item) => item.key === key) > steps.findIndex((item) => item.key === was) ? key : was)); };
  const planLink = `/plan?kind=week&date=${kickoff.week.start}`;

  return (
    <WorkflowSteps free steps={steps} current={step} reached={reached} onGo={go}
      finish={<Button asChild><Link href={planLink}><CalendarClock aria-hidden="true" /> {kickoff.plan ? 'Open the week\'s plan' : 'Plan the week'}</Link></Button>}>
      {step === 'ahead' ? (
        <>
          {/* A column a day wherever the page has room for seven (SDC-281): measured on the page itself, not the window, which has the sidebar taking some of it. */}
          <div className="@container">
            <ul className="grid gap-4 @3xl:grid-cols-7 @3xl:gap-2" data-testid="week-calendar">
              {kickoff.days.map((day) => <DayColumn key={day.day} day={{ ...day, today: kickoff.today }} events={eventsOnDay(kickoff.events, day.day)} done={completed[day.day] || []} links={links} />)}
            </ul>
          </div>
          {!kickoff.events.length && kickoff.problems.length ? <p className="text-sm text-muted-foreground">Nothing on your calendars this week: {kickoff.problems[0]}</p> : null}
          <CapacityWarning warnings={kickoff.capacity.warnings} />
          <section className="grid gap-2">
            <Heading>Due this week</Heading>
            <TaskList tasks={kickoff.due} links={links} empty="Nothing is due this week." />
          </section>
        </>
      ) : null}
      {step === 'sofar' ? review : null}
      {step === 'decide' ? (
        <>
          <section className="grid gap-2">
            <Heading>Overdue</Heading>
            <TaskList tasks={kickoff.overdue} links={links} highlight empty="Nothing is overdue." />
          </section>
          <section className="grid gap-2">
            <Heading>Follow up and replies</Heading>
            <TaskList tasks={kickoff.follow_ups} links={links} empty="No follow-up is due this week." />
            {kickoff.waiting.length ? <p className="text-xs text-muted-foreground">{plural(kickoff.waiting.length, 'more task')} waiting on someone, with no follow-up this week.</p> : null}
          </section>
          <section className="grid gap-2">
            <Heading>Planned with no due date</Heading>
            <NoDueDateList tasks={kickoff.no_due_date} week={kickoff.week} />
          </section>
          <section className="grid gap-2">
            <Heading>Retainers that need a look</Heading>
            {retainers}
          </section>
        </>
      ) : null}
      {step === 'plan' ? (
        <section className="grid max-w-2xl gap-3 text-sm">
          <p title={kickoff.plan ? undefined : 'Nothing is booked until you approve'}>
            {kickoff.plan
              ? `This week is planned (${kickoff.plan.status === 'locked' ? 'booked on your calendar' : 'a draft, not booked yet'}).`
              : 'Plans around these meetings.'}
          </p>
          {kickoff.capacity.warnings.length ? <p className="flex items-center gap-2 text-warning"><TriangleAlert className="size-4" aria-hidden="true" /> {plural(kickoff.capacity.warnings.length, 'day')} still overbooked. Plan around it, or push work out.</p> : null}
        </section>
      ) : null}
    </WorkflowSteps>
  );
}
