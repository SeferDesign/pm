import { Suspense } from 'react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { addDays, bucketLabels, bucketTasks, EVENT_DAYS_AHEAD, listedDay, monthOf, monthWeeks, showOf } from '../../lib/schedule.js';
import CapacityBanner from '../../components/CapacityBanner.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import EventList from '../../components/EventList.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import ProjectTargets from '../../components/ProjectTargets.js';
import TaskList from '../../components/TaskList.js';
import UpcomingCalendar from '../../components/UpcomingCalendar.js';
import UpcomingNav from '../../components/UpcomingNav.js';

export const metadata = { title: 'Upcoming' };

export default async function UpcomingPage({ searchParams }) {
  const params = await searchParams;
  const now = today();
  const view = params.view === 'calendar' ? 'calendar' : 'list';
  const show = showOf(params.show);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month || '') ? params.month : monthOf(now);
  // Events are read from the calendars you count (Plan → Planning Settings): the days the calendar shows, or today and the 90 days ahead for the list.
  const weeks = monthWeeks(month);
  const range = view === 'calendar' ? { from: weeks[0][0], to: weeks.at(-1)[6] } : { from: now, to: addDays(now, EVENT_DAYS_AHEAD) };
  const yesterday = addDays(now, -1);
  const wantsCompleted = view === 'calendar' && show !== 'events' && range.from <= yesterday;
  // The calendar's past days say how many tasks were finished on them (not for Events only).
  // Active projects with a target date go with the tasks and events (under All): the day a project is due is part of what is coming up.
  const [tasksResult, eventsResult, completedResult, links, projectsResult] = await Promise.all([
    show === 'events' ? { data: [] } : getApiData('/tasks?scheduled=true&limit=500'),
    show === 'tasks' ? { data: { events: [], problems: [] } } : getApiData(`/calendar/events${query(range)}`),
    wantsCompleted ? getApiData(`/calendar/completed${query({ from: range.from, to: yesterday < range.to ? yesterday : range.to })}`) : { data: { days: {} } },
    getLinks(),
    show === 'all' ? getApiData('/projects?status=active') : { data: [] }
  ]);
  if (tasksResult.error) return <Notice>{tasksResult.error}</Notice>;
  const tasks = tasksResult.data;
  const events = eventsResult.data?.events || [];
  const completed = completedResult.data?.days || {};
  const problems = [
    ...(eventsResult.error ? [`Events could not be read: ${eventsResult.error}`] : eventsResult.data?.problems || []),
    ...(completedResult.error ? [`Finished tasks could not be read: ${completedResult.error}`] : [])
  ];
  const targets = (projectsResult.data || []).filter((project) => project.target_date);
  const buckets = bucketTasks(tasks, now);
  const targetBuckets = bucketTasks(targets, now, (project) => project.target_date);
  // An event that is over is not overdue: it is not listed at all.
  const eventBuckets = bucketTasks(events, now, (event) => listedDay(event, now));
  eventBuckets.overdue = [];
  const empty = [buckets, eventBuckets, targetBuckets].every((group) => Object.values(group).every((list) => !list.length));
  const nothing = { all: 'Nothing is scheduled. Plan a task from its row, or give it a due date at its source.', tasks: 'No tasks are scheduled. Plan a task from its row, or give it a due date at its source.', events: `No events in the next ${EVENT_DAYS_AHEAD} days on the calendars you use.` }[show];
  return (
    <>
      <PageHeading title="Upcoming" description="Open tasks with a day (the one you planned them for, else their due date), the target dates of your projects, and events on the calendars you use for planning." />
      <UpcomingNav view={view} month={month} today={now} show={show} />
      {show === 'events' ? null : <Suspense><CapacityBanner from={now} to={addDays(now, 27)} /></Suspense>}
      {problems.map((problem) => <p key={problem} className="text-sm text-danger">{problem}</p>)}
      {view === 'calendar' ? <UpcomingCalendar key={`${month}-${show}`} month={month} today={now} tasks={tasks} events={events} targets={targets} completed={completed} links={links} show={show} /> : null}
      {view === 'list' && empty ? <p className="text-sm text-muted-foreground">{nothing}</p> : null}
      {view === 'list' ? Object.keys(buckets).filter((name) => buckets[name].length || eventBuckets[name].length || targetBuckets[name].length).map((name) => (
        <CollapsibleSection key={name} id={`upcoming.${name}`} title={bucketLabels[name]} titleClassName={name === 'overdue' ? 'text-danger' : undefined} note={buckets[name].length + eventBuckets[name].length + targetBuckets[name].length}>
          <ProjectTargets projects={targetBuckets[name]} today={now} />
          <EventList events={eventBuckets[name]} today={now} />
          {buckets[name].length ? <TaskList tasks={buckets[name]} links={links} /> : null}
        </CollapsibleSection>
      )) : null}
    </>
  );
}
