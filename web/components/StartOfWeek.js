'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarClock, TriangleAlert } from 'lucide-react';
import { dayLabel } from '../lib/plan.js';
import { eventsOnDay } from '../lib/week-events.js';
import { plural } from '../lib/format.js';
import { cn } from '../lib/utils.js';
import { useClock } from './LocaleProvider.js';
import CapacityWarning from './CapacityWarning.js';
import NoDueDateList from './NoDueDateList.js';
import TaskList from './TaskList.js';
import { Button, ColorDot, ProgressBar } from '@seferdesign/ui';
import WorkflowSteps from './workflow/WorkflowSteps.js';

const defaultSteps = [{ key: 'ahead', title: 'The week ahead' }, { key: 'decide', title: 'Decisions' }, { key: 'plan', title: 'Plan the week' }];
// The current week also has what has happened in it so far (the look back of Week), after the week ahead.
const stepsWithReview = [defaultSteps[0], { key: 'sofar', title: 'So far' }, defaultSteps[1], defaultSteps[2]];
const weekday = (day) => dayLabel(day).split(',')[0];
const hoursText = (minutes) => `${Math.round(minutes / 6) / 10}h`.replace(/\.0h$/, 'h');

function Heading({ children }) {
  return <h2 className="text-sm font-medium text-muted-foreground">{children}</h2>;
}

/** One day of the week as a column of a calendar: its heading (the day and, from today on, how full it is), then the events of the day. */
function DayColumn({ day, events }) {
  const clock = useClock();
  const share = day.capacity_minutes ? Math.min(100, Math.round((day.planned_minutes / day.capacity_minutes) * 100)) : 0;
  const today = day.day === day.today;
  return (
    <li className="grid min-w-0 content-start gap-2" data-testid="week-day" data-overbooked={day.overbooked || undefined}>
      <div className={cn('grid gap-1 text-sm', !day.working && 'opacity-60')}>
        <div className="flex items-center justify-between gap-2"><h3 className={cn('font-medium', today && 'text-primary')}>{weekday(day.day)}</h3><span className="text-xs text-muted-foreground">{dayLabel(day.day).split(', ')[1]}</span></div>
        {!day.working ? <div className="text-xs text-muted-foreground">Day off</div> : day.day < day.today ? null : (
          <>
            <ProgressBar value={share / 100} tone={day.overbooked ? 'warning' : 'primary'} aria-hidden="true" />
            <div className={cn('text-xs tabular-nums', day.overbooked ? 'text-warning' : 'text-muted-foreground')}>{hoursText(day.planned_minutes)} of {hoursText(day.capacity_minutes)}</div>
          </>
        )}
      </div>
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
export default function StartOfWeek({ kickoff, links, retainers, review = null }) {
  const steps = review ? stepsWithReview : defaultSteps;
  const [step, setStep] = useState('ahead');
  const [reached, setReached] = useState('ahead');
  const go = (key) => { setStep(key); setReached((was) => (steps.findIndex((item) => item.key === key) > steps.findIndex((item) => item.key === was) ? key : was)); };
  const planLink = `/plan?kind=week&date=${kickoff.week.start}`;

  return (
    <WorkflowSteps steps={steps} current={step} reached={reached} onGo={go}
      finish={<Button asChild><Link href={planLink}><CalendarClock aria-hidden="true" /> {kickoff.plan ? 'Open the week\'s plan' : 'Plan the week'}</Link></Button>}>
      {step === 'ahead' ? (
        <>
          {/* A column a day wherever the page has room for seven (SDC-281): measured on the page itself, not the window, which has the sidebar taking some of it. */}
          <div className="@container">
            <ul className="grid gap-4 @3xl:grid-cols-7 @3xl:gap-2" data-testid="week-calendar">
              {kickoff.days.map((day) => <DayColumn key={day.day} day={{ ...day, today: kickoff.today }} events={eventsOnDay(kickoff.events, day.day)} />)}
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
