import { Suspense } from 'react';
import Link from 'next/link';
import { getApiData, getLinks, query } from '../lib/api.js';
import { dayAgenda, plannedTimes } from '../lib/agenda.js';
import { today } from '../lib/format.js';
import { dayLabel } from '../lib/plan.js';
import { addDays, bucketLabels, scheduledDay } from '../lib/schedule.js';
import Agenda from '../components/Agenda.js';
import Notice from '../components/Notice.js';
import NewTaskDialog from '../components/NewTaskDialog.js';
import CapacityBanner from '../components/CapacityBanner.js';
import CollapsibleSection from '../components/CollapsibleSection.js';
import DayNav from '../components/DayNav.js';
import PageHeading from '../components/PageHeading.js';
import TaskList from '../components/TaskList.js';

export const metadata = { title: 'Today' };

/** A day from the address (?day=2026-12-14), or null for anything that is not a real day. Today is the page with no day: it is never remembered. */
const dayOf = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || '') && addDays(value, 0) === value ? value : null);

/** The day's plan, when it has one that is not discarded: where its tasks sit on the clock. */
async function planOf(day) {
  const { data: listing } = await getApiData(`/plans${query({ date: day, kind: 'day' })}`);
  const newest = (listing || []).filter((plan) => plan.status !== 'discarded').sort((left, right) => right.id - left.id)[0];
  return newest ? (await getApiData(`/plans/${newest.id}`)).data : null;
}

export default async function TodayPage({ searchParams }) {
  const params = await searchParams;
  const now = today();
  const day = dayOf(params.day) || now;
  const isToday = day === now;
  const tomorrow = addDays(now, 1);
  // Today also lists tomorrow; any other day is that day alone. Events come from the calendars you count (Plan → Planning settings).
  const range = { from: day, to: isToday ? tomorrow : day };
  const [{ data, error }, waiting, eventsResult, completedResult, plan, links] = await Promise.all([
    getApiData('/tasks?scheduled=true&limit=500'),
    isToday ? getApiData('/tasks?hold=waiting&limit=500') : { data: [] },
    getApiData(`/calendar/events${query(range)}`),
    day < now ? getApiData(`/calendar/completed${query({ from: day, to: day })}`) : { data: { days: {} } },
    planOf(day),
    getLinks()
  ]);
  if (error) return <Notice>{error}</Notice>;
  // Waiting tasks have their own section, with the follow-ups that are due first; they are not also late or due today.
  const held = (waiting.data || []).filter((task) => task.hold === 'waiting').sort((left, right) => Number(!(left.follow_up_on && left.follow_up_on <= now)) - Number(!(right.follow_up_on && right.follow_up_on <= now)) || String(left.follow_up_on || '9').localeCompare(String(right.follow_up_on || '9')));
  // Oldest day first, so what has been late longest comes first.
  const open = data.filter((task) => task.hold !== 'waiting').sort((left, right) => String(scheduledDay(left) || '9').localeCompare(String(scheduledDay(right) || '9')));
  const events = eventsResult.data?.events || [];
  const finished = completedResult.data?.days?.[day] || [];
  const problems = eventsResult.error ? [`Events could not be read: ${eventsResult.error}`] : eventsResult.data?.problems || [];
  const times = plannedTimes(plan);
  const agenda = (forDay, tasks) => dayAgenda({ day: forDay, today: now, tasks, events: events.filter((event) => event.days.includes(forDay)), times });
  const onDay = (forDay) => open.filter((task) => scheduledDay(task) === forDay);

  // Today: what is late, then today and tomorrow with their events among the tasks. Another day: that day alone, and what was finished on it.
  const sections = isToday ? [
    { name: 'overdue', title: bucketLabels.overdue, rows: dayAgenda({ day: now, today: now, tasks: open.filter((task) => scheduledDay(task) && scheduledDay(task) < now) }), danger: true },
    { name: 'today', title: bucketLabels.today, rows: agenda(now, onDay(now)), day: now },
    { name: 'tomorrow', title: bucketLabels.tomorrow, rows: agenda(tomorrow, onDay(tomorrow)), day: tomorrow }
  ] : [{ name: 'day', title: day === addDays(now, -1) ? 'Yesterday' : day === tomorrow ? bucketLabels.tomorrow : dayLabel(day), rows: agenda(day, onDay(day)), day }];
  const empty = sections.every((section) => !section.rows.length) && !held.length && !finished.length;
  return (
    <>
      <PageHeading title="Today" description={isToday ? 'What needs your attention now: overdue tasks and the ones planned for or due today and tomorrow, among your calendar events.' : `Tasks and events for ${dayLabel(day)}. Go back to Today to see what needs you now.`}>
        <NewTaskDialog />
      </PageHeading>
      <DayNav day={day} today={now} />
      <Suspense><CapacityBanner from={day} to={isToday ? tomorrow : day} /></Suspense>
      {problems.map((problem) => <p key={problem} className="text-sm text-danger">{problem}</p>)}
      {empty ? (
        <p className="text-sm text-muted-foreground">
          {isToday ? 'Nothing is overdue, or planned or due today or tomorrow. ' : `Nothing is planned, due or on your calendar for ${dayLabel(day)}. `}
          See <Link href="/upcoming" className="underline underline-offset-4">Upcoming</Link> for what is further out, or <Link href="/plan" className="underline underline-offset-4">plan the day</Link>.
        </p>
      ) : null}
      {sections.filter((section) => section.rows.length).map((section) => (
        <CollapsibleSection key={section.name} id={`today.${section.name}`} title={section.title} titleClassName={section.danger ? 'text-danger' : undefined} note={section.rows.length}>
          <Agenda rows={section.rows} day={section.day || now} links={links} />
        </CollapsibleSection>
      ))}
      {finished.length ? (
        <CollapsibleSection id="today.completed" title="Completed" titleClassName="text-success" note={finished.length}>
          <TaskList tasks={finished} links={links} />
        </CollapsibleSection>
      ) : null}
      {held.length ? (
        <CollapsibleSection id="today.waiting" title="Waiting" note={held.length}>
          <TaskList tasks={held} links={links} />
        </CollapsibleSection>
      ) : null}
    </>
  );
}
