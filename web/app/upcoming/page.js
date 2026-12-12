import { getApiData, getLinks, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { addDays, bucketLabels, bucketTasks, EVENT_DAYS_AHEAD, EVENT_DAYS_BACK, listedDay, monthOf, monthWeeks, showOf } from '../../lib/schedule.js';
import EventList from '../../components/EventList.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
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
  // Events are read from the calendars you count (Plan → Planning settings): the days the calendar shows, or 45 days back and 90 ahead for the list.
  const weeks = monthWeeks(month);
  const range = view === 'calendar' ? { from: weeks[0][0], to: weeks.at(-1)[6] } : { from: addDays(now, -EVENT_DAYS_BACK), to: addDays(now, EVENT_DAYS_AHEAD) };
  const yesterday = addDays(now, -1);
  const wantsCompleted = view === 'calendar' && show !== 'events' && range.from <= yesterday;
  // The calendar's past days say how many tasks were finished on them (not for Events only).
  const [tasksResult, eventsResult, completedResult, links] = await Promise.all([
    show === 'events' ? { data: [] } : getApiData('/tasks?scheduled=true&limit=500'),
    show === 'tasks' ? { data: { events: [], problems: [] } } : getApiData(`/calendar/events${query(range)}`),
    wantsCompleted ? getApiData(`/calendar/completed${query({ from: range.from, to: yesterday < range.to ? yesterday : range.to })}`) : { data: { days: {} } },
    getLinks()
  ]);
  if (tasksResult.error) return <Notice>{tasksResult.error}</Notice>;
  const tasks = tasksResult.data;
  const events = eventsResult.data?.events || [];
  const completed = completedResult.data?.days || {};
  const problems = [
    ...(eventsResult.error ? [`Events could not be read: ${eventsResult.error}`] : eventsResult.data?.problems || []),
    ...(completedResult.error ? [`Finished tasks could not be read: ${completedResult.error}`] : [])
  ];
  const buckets = bucketTasks(tasks, now);
  // Events that are over are not overdue: they go in their own "Earlier" section, last, the latest first.
  const eventBuckets = bucketTasks(events, now, (event) => listedDay(event, now));
  const earlier = eventBuckets.overdue.reverse();
  eventBuckets.overdue = [];
  const empty = Object.values(buckets).every((list) => !list.length) && Object.values(eventBuckets).every((list) => !list.length) && !earlier.length;
  const nothing = { all: 'Nothing is scheduled. Plan a task from its row, or give it a due date at its source.', tasks: 'No tasks are scheduled. Plan a task from its row, or give it a due date at its source.', events: `No events in the last ${EVENT_DAYS_BACK} or next ${EVENT_DAYS_AHEAD} days on the calendars you use.` }[show];
  return (
    <>
      <PageHeading title="Upcoming" description="Open tasks with a day (the one you planned them for, else their due date) and events on the calendars you use for planning." />
      <UpcomingNav view={view} month={month} today={now} show={show} />
      {problems.map((problem) => <p key={problem} className="text-sm text-danger">{problem}</p>)}
      {view === 'calendar' ? <UpcomingCalendar key={`${month}-${show}`} month={month} today={now} tasks={tasks} events={events} completed={completed} links={links} show={show} /> : null}
      {view === 'list' && empty ? <p className="text-sm text-muted-foreground">{nothing}</p> : null}
      {view === 'list' ? Object.keys(buckets).filter((name) => buckets[name].length || eventBuckets[name].length).map((name) => (
        <section key={name} className="grid gap-3">
          <div className="section-heading">
            <h2 className={name === 'overdue' ? 'text-danger' : undefined}>{bucketLabels[name]}</h2>
            <span className="section-note">{buckets[name].length + eventBuckets[name].length}</span>
          </div>
          <EventList events={eventBuckets[name]} today={now} />
          {buckets[name].length ? <TaskList tasks={buckets[name]} links={links} /> : null}
        </section>
      )) : null}
      {view === 'list' && earlier.length ? (
        <section className="grid gap-3">
          <div className="section-heading">
            <h2>Earlier</h2>
            <span className="section-note">{earlier.length}</span>
          </div>
          <EventList events={earlier} today={now} />
        </section>
      ) : null}
    </>
  );
}
